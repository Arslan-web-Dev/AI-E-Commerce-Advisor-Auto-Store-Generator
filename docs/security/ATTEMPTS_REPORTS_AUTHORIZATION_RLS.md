# Authorization and RLS — Feasibility Attempts, Reports, Dashboard (Stages B/C)

**Status:** Implemented in source and prepared migrations; **not applied** to production. RLS policies below are verified by static migration assertions and route-level tests; live PostgreSQL RLS integration tests have **not** been executed (no local/isolated database available in this session).

---

## 1. Security model overview

Defence in depth:

1. **Session authentication** — every protected route calls `supabase.auth.getUser()` and returns `401` when unauthenticated.
2. **Route authorization** — reads use `requireProjectAccess` (owner or admin); mutations are owner-only; admin-only routes verify `profiles.role === 'admin'` server-side.
3. **Row Level Security (RLS)** — every new table has `ENABLE` **and** `FORCE ROW LEVEL SECURITY`. Policies use `auth.uid()`, `public.is_admin()` and `public.can_access_project(project_id)`.
4. **Database gates/triggers** — confirmation gate RPCs, storefront uniqueness index/trigger, attempt immutability trigger, snapshot single-active index.
5. **Least privilege** — report export and dashboard/admin routes use the user-scoped server client; **no service-role client** is used for these features.
6. **Rate limiting** — guest order creation and guest order lookup (Module 8) are rate limited.

---

## 2. Route authorization matrix

| Route | Method | Auth | Owner of project | Other authenticated user | Admin |
| --- | --- | --- | --- | --- | --- |
| `/api/projects/[id]/preliminary` | GET | Required | Allow | Deny (403/404 via access gate) | Allow |
| `/api/projects/[id]/confirm` | POST | Required | Allow | Deny `403 Access denied: You do not own this project` | Deny 403 (owner check `project.owner_id !== user.id`) |
| `/api/projects/[id]/attempts` | GET | Required | Allow | Deny | Allow |
| `/api/projects/[id]/attempts` | POST | Required | Allow | Deny `403 Access denied: only the project owner can create feasibility attempts.` | Deny 403 |
| `/api/projects/[id]/attempts/[attemptId]` | GET | Required | Allow | Deny | Allow |
| `/api/projects/[id]/attempts/[attemptId]/preliminary` | POST | Required | Allow | Deny `403 Access denied: only the project owner can generate attempt assessments.` | Deny 403 |
| `/api/projects/[id]/attempts/[attemptId]/confirm` | POST | Required | Allow | Deny `403 Access denied: only the project owner can confirm feasibility attempts.` | Deny 403 |
| `/api/projects/[id]/attempts/compare` | GET | Required | Allow | Deny | Allow |
| `/api/projects/[id]/reports/export` | GET | Required | Allow | Deny | Allow |
| `/api/dashboard/metrics` | GET | Required | Owner-scoped query (`owner_id = user.id`) | Same owner scope | All projects/attempts (`scope: 'admin'`) |
| `/api/admin/feasibility` | GET | Required + admin | n/a | Deny `403 Forbidden` | Allow |
| `/api/projects/[id]/store` | GET | Required | Allow (subject to BR-03 eligibility) | Deny 403 | Allow (`isAdmin`) |

**Additional route controls**
- Explicit confirmation: `confirmed === true` and `confirmed_category` must match the project/attempt category (`isCategoryConfirmationMatch`). Not merely authentication.
- Report export: validates `kind ∈ {preliminary, detailed}`, `format ∈ {json, csv, print}`, optional `attempt_id` pattern; `attempt_id` and all linked artefact lookups are scoped with `.eq('project_id', id)` to prevent cross-project reads.
- Attempt detail loads linked resources with `.eq('id', rowId).eq('project_id', projectId)`.
- Dashboard metrics: `Cache-Control: no-store`; non-admin filters both `projects` and `feasibility_attempts` by `owner_id = user.id`; admin role read from `profiles` via user-scoped client.
- Admin feasibility: `profile?.role !== 'admin'` → `403`; no service role; `Cache-Control: no-store`; max 500 rows per query with `sampled` disclosure.
- Product description route (`/api/stores/[id]/products/[productId]/description`): anonymous `401`; non-owner non-admin `403`; missing store `404`; foreign product `404`; owner check before AI gateway call; product lookup scoped by `store_id`; output carries `requiresReview: true`.
- Guest order rate limits: `GUEST_ORDER_RATE_LIMIT = { limit: 10, windowMs: 60_000 }` per IP + store slug; `429` + `Retry-After`; DB RPC rate-limit codes map to `429`. Guest lookup: 30/min per IP.

---

## 3. RLS policies — new tables

### 3.1 `public.preliminary_assessments` (B1)
`ENABLE` + `FORCE ROW LEVEL SECURITY`.

| Policy | Command | Using / With check |
| --- | --- | --- |
| `preliminary_assessments_owner_select` | SELECT | `owner_id = (select auth.uid()) or public.is_admin()` |
| `preliminary_assessments_owner_insert` | INSERT | `owner_id = (select auth.uid()) and exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid()))` |

- **No UPDATE or DELETE policies** — preliminary assessments are append-only history; admins are read-only.
- Indexes: `(project_id, created_at desc)`, `(owner_id, created_at desc)`.
- `projects` additions: `preliminary_assessment_id`, `preliminary_confirmed_at`, `preliminary_confirmed_by`, `preliminary_confirmed_category`.
- `projects_owner_update` replaced: owner may update only while `status::text in ('draft','preliminary_ready')` (or admin), with check `owner_id = auth.uid() or is_admin()`. This prevents direct tampering with a submitted/analyzing/completed project and forces changes through the gate.

### 3.2 `public.aggregation_snapshots` (B3)
`ENABLE` + `FORCE ROW LEVEL SECURITY`.

| Policy | Command | Using / With check |
| --- | --- | --- |
| `aggregation_snapshots_select` | SELECT | `public.can_access_project(project_id)` |
| `aggregation_snapshots_insert` | INSERT | `public.can_access_project(project_id)` |
| `aggregation_snapshots_update` | UPDATE | `public.can_access_project(project_id)` (using and with check) |

- **No DELETE policy** — snapshot history is append-only from the client perspective; old snapshots become `superseded`.
- Uniqueness: `uq_aggregation_snapshots_run (collection_run_id) WHERE collection_run_id IS NOT NULL`; `uq_aggregation_snapshots_active_project (project_id) WHERE status = 'active'`.
- Activation is performed through `public.activate_aggregation_snapshot`.

### 3.3 `public.feasibility_attempts` (B4)
`ENABLE` + `FORCE ROW LEVEL SECURITY`.

| Policy | Command | Using / With check |
| --- | --- | --- |
| `feasibility_attempts_select` | SELECT | `public.can_access_project(project_id)` — owner or admin |
| `feasibility_attempts_insert` | INSERT | `owner_id = (select auth.uid()) and exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid()))` |
| `feasibility_attempts_update` | UPDATE | `owner_id = (select auth.uid()) and public.can_access_project(project_id)` (using and with check) |

- **No DELETE policy** — attempt history is append-only; retries create new attempts.
- Unique constraint `uq_feasibility_attempts_project_number (project_id, attempt_number)`.
- Indexes: project+number, owner+created, project+status, snapshot, feasibility report.
- Non-destructive backfill runs before RLS is forced.

### 3.4 Artifact linkage columns (B3/B4)
- B3 adds `aggregation_snapshot_id` / `aggregation_run_id` / `report_version` / `report_metadata` to feasibility and processing runs and `failure_reason` to collection runs.
- B4 adds nullable `attempt_id uuid references public.feasibility_attempts(id) on delete set null` (with indexes) to:
  `preliminary_assessments`, `aggregation_snapshots`, `project_collection_runs`, `project_processing_runs`, `project_feasibility_runs`, `project_advisory_reports`, `feasibility_reports`.
- Existing RLS on these pre-existing tables remains in force; access continues to be governed by project ownership/admin policies.

---

## 4. Database triggers and RPC gates

### 4.1 Confirmation gate (B1)
- `public.submit_project_for_feasibility(p_project_id)` (replaced):
  - Requires `auth.uid()` (else `28000`).
  - Locks the owner's project row (`FOR UPDATE`).
  - Requires a persisted preliminary assessment and explicit confirmation; without confirmation a direct RPC call fails.
- `public.confirm_project_for_feasibility(p_project_id, p_confirmed_category)`:
  - Records `preliminary_confirmed_at/by/category` and delegates to the guarded submit RPC so the gate lives in one database place.
  - `security definer`, `set search_path = public, pg_temp`.

### 4.2 Snapshot activation (B3)
- `public.activate_aggregation_snapshot(...)`: atomically supersedes the previous active snapshot (marking it `superseded`, preserved) and activates the staged snapshot, respecting the single-active-per-project index.

### 4.3 Attempts (B4)
- `public.create_feasibility_attempt(p_project_id uuid, p_inputs jsonb default '{}')`:
  - Identity derived from `auth.uid()`; `attempt_number` assigned under project row lock (concurrent creations cannot collide); rejects non-owners.
- `public.confirm_feasibility_attempt(p_attempt_id uuid, p_confirmed_category text)`:
  - Enforces the BR-04 gate for a specific attempt: owner only, preliminary assessment must exist, confirmed category must match, sets submitted fields atomically.
- `public.enforce_feasibility_attempt_immutability()` trigger:
  - Identity/input snapshot/creation timestamp never change (`P0001`).
  - Links and results are write-once (cannot be replaced by a different value).
  - `failed` attempts are immutable; retries require a new attempt.
  - `completed` attempts may only append advisory metadata/version refs.

### 4.4 Storefront enforcement (B2)
- Unique index `uq_stores_owner_id_one_storefront on public.stores (owner_id)` — atomic DB-level one-storefront-per-owner.
- Fail-closed preflight raises an exception if duplicate owners already exist; no row is deleted/merged/reassigned.
- `trg_stores_provisioning_eligibility` (`BEFORE INSERT`): rejects new stores for projects in `draft`/`preliminary_ready` with `P0001`. Insert-only so existing stores remain editable.

---

## 5. Reports and dashboard data-access guarantees

- **Export route:** uses the user-scoped Supabase client only; performs `SELECT`s only; no `.insert/.update/.delete/.rpc` writes; no service-role key; `Cache-Control: no-store`; `X-Content-Type-Options: nosniff`; `Content-Disposition` set with sanitized filename. Detailed exports restrict `project_feasibility_runs.scoring_mode` to `provisional_mcda` or `unavailable`; supervised model rows are refused (`409`).
- **Dashboard metrics:** authenticated; admin vs owner scope computed from `profiles.role` server-side; non-admin queries are filtered by `owner_id = user.id` in SQL (not only in memory); missing B4 table → explicit `attempts_unavailable` disclosure.
- **Admin inspection:** role verified from `profiles` server-side; no service role; explicit sampled disclosure at 500-row limit.
- **Attempt comparison:** read-only; IDs are validated to belong to the same project via `compareAttempts`; no state mutation.

---

## 6. Guest and storefront hardening (B6 / D-08)

| Control | Implementation | Test evidence |
| --- | --- | --- |
| Guest order rate limit | `GUEST_ORDER_RATE_LIMIT = { limit: 10, windowMs: 60_000 }` per IP + slug; `429` + `Retry-After`; error `/too many orders/i`. | `tests/phase-b6-hardening.test.mjs`, `tests/module8-guest-checkout.test.mjs` |
| Guest lookup rate limit | `checkRateLimit('order-lookup:<ip>', limit 30)` → `429` + `Retry-After`. | `tests/phase-b6-hardening.test.mjs` |
| DB RPC rate-limit mapping | `RATE_LIMITED` / `RATEL...` symbolic codes mapped to `429` (`symbolicRpcCode`). | `tests/phase-b6-hardening.test.mjs` |
| DB-backed rate-limit table | `store_order_rate_limits` with forced RLS and RPC checks in existing migration `20261127020000_module8_secure_order_rpcs.sql`. | `tests/phase-b6-hardening.test.mjs` |
| Product-description auth | Anonymous `401`; non-owner non-admin `403`; missing store/foreign product `404`; owner/admin `200` with `requiresReview: true`; lookup scoped `.eq('store_id', storeId)`; auth check before AI gateway. | `tests/phase-b6-hardening.test.mjs` |

---

## 7. Verification status and limitations

| Item | Status |
| --- | --- |
| Route-level authorization/validation tests (owner vs admin vs foreign owner, explicit confirmation, rate limits, export blocking) | **Tested and passed** via `tests/phase-b1..b6-*.test.mjs` and existing security/module tests |
| Static assertion checks that migration SQL contains forced RLS, policies, triggers, indexes and RPC gates | **Tested and passed** |
| Live PostgreSQL policy execution (actual `auth.uid()`/role simulation against Supabase) | **NOT TESTED** — requires an isolated dev/test Supabase environment |
| Live RLS test for admin/owner/foreign-owner on new tables | **NOT TESTED** — same reason |
| Production migration application | **NOT AUTHORIZED / NOT APPLIED** |

**Known limitation:** route-level authorization is the primary enforcement tested today; database RLS/gates are prepared and statically validated but must be verified in an isolated dev/test database before production migration approval.

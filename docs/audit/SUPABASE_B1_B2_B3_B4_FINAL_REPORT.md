# Supabase B1–B4 Final Completion Report

**Project:** AI-Powered Business Feasibility Advisor — Punjab, Pakistan
**Supabase Project Ref:** `rspoyvqyzynqhiyjajbu`
**Supabase URL:** `https://rspoyvqyzynqhiyjajbu.supabase.co`
**Repository:** `d:\AI-E-Commerce-Advisor-Auto-Store-Generator`
**Report status:** **NOT COMPLETE — stopped at the mandatory human authorization gate**
**Report date:** 2026-12-23 (Asia/Karachi). Read-only production probes executed at `2026-12-22T20:32Z–20:35Z`.
**Execution mode:** Read-only production inspection only (HTTP GET against PostgREST). **No production row was inserted, updated, deleted, merged or reassigned. No DDL/migration was executed. No secret was printed. No commit/push/deploy was performed. The experimental ML model was not activated (`ml-service/data/active_model.json` SHA256 `E18D914B99299A922347529354A31A12282C7C3C69F8DAF50A776B71A6C40FE8`, unchanged).**

---

## 1. Executive Summary

| Phase | Migration file | Required final status | Observed status | Verdict |
|---|---|---|---|---|
| B1 | `20261222000000_phase_b1_preliminary_assessment.sql` | Applied and verified | Schema objects visible via production PostgREST OpenAPI (table, columns, 2 RPCs) | **APPLIED (REST-verified)**; SQL catalog + `schema_migrations` history row not yet readable (no DB access) |
| B2 | `20261222000100_phase_b2_one_storefront_per_owner.sql` | Applied and verified | **Not applied.** 1 duplicate owner exists in production (`427bf0c7-…` owns 2 draft storefronts), so the migration's fail-closed preflight would block it | **NOT APPLIED** |
| B3 | `20261222000200_phase_b3_snapshots_versioned_reports.sql` | Applied and verified | **Not applied.** `aggregation_snapshots` absent (HTTP 404 `PGRST205`), `activate_aggregation_snapshot` absent, versioned report/collection columns absent | **NOT APPLIED** |
| B4 | `20261222000300_phase_b4_feasibility_attempts.sql` | Applied and verified | **Not applied.** `feasibility_attempts` absent (HTTP 404 `PGRST205`), `create_feasibility_attempt`/`confirm_feasibility_attempt` absent, `attempt_id` columns absent on all 7 tables | **NOT APPLIED** |

**Final database status: NOT COMPLETE.** B2, B3 and B4 have not been applied to production. Application to production requires:

1. **Explicit human authorization** of the duplicate-storefront resolution (Section 4) — and of the production migration execution.
2. **A production SQL execution route** — this environment currently has no Supabase access token, no database password/URL, no `psql`, and no Supabase MCP server (Section 2.1).
3. **Authorized test account(s)** for Phase 5 integration testing (Section 7).

No production data was changed while preparing this report. The proposed resolution SQL and the full execution/verification runbook are provided below for review and approval.

---

## 2. Project Identity and Access Boundary

### 2.1 Verified project identity

- `NEXT_PUBLIC_SUPABASE_URL` in root `.env.local` points to `https://rspoyvqyzynqhiyjajbu.supabase.co` (keys were read by scripts and never printed).
- PostgREST OpenAPI at `/rest/v1/` returned HTTP 200 with 37 exposed tables + root path and 10 RPCs.
- Service-role and anon probes hit the same project URL; service-role responses contained the 2 production storefronts and 2 production projects described in Section 4.

### 2.2 Migration files under version control (hashes recorded for execution integrity)

| Phase | File | Size | SHA256 |
|---|---|---|---|
| B1 | `supabase/migrations/20261222000000_phase_b1_preliminary_assessment.sql` | 14,371 bytes | `71668c2872202d87464c64fa1ce7ee75debb4ccebb2218530910bf40b3991b8e` |
| B2 | `supabase/migrations/20261222000100_phase_b2_one_storefront_per_owner.sql` | 4,280 bytes | `afec2ece376e4dce169b0de656c51cbb8cefb1cfb1f6bc0bab233006beeb3ad9` |
| B3 | `supabase/migrations/20261222000200_phase_b3_snapshots_versioned_reports.sql` | 10,364 bytes | `a489524daa5b392847361302fa5d84249a4beb2637087947e2f546994b8dc398` |
| B4 | `supabase/migrations/20261222000300_phase_b4_feasibility_attempts.sql` | 40,438 bytes | `fd8948585eeb394f52483cae34919341b67e4f75deaea1686f464d73746aa14f` |

> Note: B2 wraps its statements in an explicit `begin; … commit;`. B1, B3 and B4 do **not** contain explicit transaction delimiters (B3/B4 end with `notify pgrst, 'reload schema';`). If executed manually through the Supabase SQL Editor, B3 and B4 must be wrapped in a single transaction (Section 5.2) so a mid-file error rolls back cleanly instead of leaving partial objects.

### 2.3 Access boundary discovered (hard blocker for Phase 1 SQL / Phase 3)

| Check | Result |
|---|---|
| Env vars `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `DATABASE_URL`, `SUPABASE_DB_URL`, `PGPASSWORD`, `POSTGRES_PASSWORD` | **All unset** |
| Supabase CLI | v3.3.0 installed; `supabase projects list` fails with `Access token not provided. Supply an access token by running supabase login or setting the SUPABASE_ACCESS_TOKEN environment variable.` |
| `supabase/config.toml` / linked project | Not present (`supabase/.temp/cli-latest` only; not linked) |
| `psql` | Not installed |
| MCP servers available | `browser-use`, `extension-market`, `genui`, `ide-diagnostics` — **no Supabase MCP** |
| PostgREST RPCs available for arbitrary SQL | None (`can_access_project`, `can_manage_store`, `claim_collection_run`, `confirm_project_for_feasibility`, `is_admin`, `is_ai_gateway_provider_open`, `record_ai_gateway_provider_attempt`, `reserve_ai_gateway_request`, `rls_auto_enable`, `submit_project_for_feasibility`) |
| `supabase_migrations.schema_migrations` via REST | HTTP 404 `PGRST205` (schema not exposed) |

**Consequence:** the service-role key permits data access on exposed tables/RPCs only; it cannot execute DDL or read `supabase_migrations`. Applying B2/B3/B4 (and reading the real migration history) requires a SQL-capable route: CLI link (`SUPABASE_ACCESS_TOKEN` + DB password / DB URL) or SQL execution in the Supabase Dashboard SQL Editor.

---

## 3. Phase 1 — Production State Verification (Read-Only)

### 3.1 Method and evidence files

Read-only Node scripts were created under `tmp/supabase_audit/` and executed against the production project using keys loaded from `.env.local` (never printed):

| Tool | Purpose | Evidence |
|---|---|---|
| `tmp/supabase_audit/final_readonly_audit.mjs` | OpenAPI snapshot, phase object checks, row counts, anon RLS probes, storefront/project association scan | `final_readonly_audit_result.json`, `final_openapi.json`, `final_readonly_audit.out.txt` |
| `tmp/supabase_audit/final_duplicate_detail.mjs` | Full rows for duplicate storefronts, projects, draft versions, wizard sessions, reports | `final_duplicate_detail.out.txt` |
| `tmp/supabase_audit/final_extra_checks.mjs` | Owner profile, table relationship scan, summary | `final_extra_checks.out.txt` |

### 3.2 Applied migration history

- **Not directly readable** in this environment (`supabase_migrations.schema_migrations` is not exposed via PostgREST; no SQL access).
- **Schema-derived inference:**

| Phase | Evidence from production PostgREST OpenAPI | Inference |
|---|---|---|
| B1 | `preliminary_assessments` table exposed; `submit_project_for_feasibility` + `confirm_project_for_feasibility` RPCs exposed; `projects` has `preliminary_assessment_id`, `preliminary_confirmed_at`, `preliminary_confirmed_by`, `preliminary_confirmed_category` | **B1 applied** |
| B2 | Not REST-observable (unique index/trigger/function are catalog-internal). However, production has 1 owner with 2 stores, which the migration's fail-closed preflight explicitly rejects → B2 could not have completed successfully | **B2 not applied** |
| B3 | `aggregation_snapshots` → 404 `PGRST205`; `activate_aggregation_snapshot` absent from OpenAPI; `report_version`, `aggregation_run_id`, `aggregation_snapshot_id`, `report_metadata`, `attempt_id` absent on `feasibility_reports`; `failure_reason`/`aggregation_snapshot_id`/`attempt_id` absent on `project_collection_runs`; `attempt_id` absent on `project_processing_runs` and `project_feasibility_runs` | **B3 not applied** |
| B4 | `feasibility_attempts` → 404 `PGRST205`; `create_feasibility_attempt`/`confirm_feasibility_attempt` absent; `attempt_id` absent on all 7 tables | **B4 not applied** |

> Once a SQL route is authorized, the first action will be to read the real history (`supabase migration list --linked` or `select version from supabase_migrations.schema_migrations order by version desc;`). If the B1 history row is missing even though its objects exist, B1 must **not** be blindly re-run; reconcile with `supabase migration repair --status applied 20261222000000` (after catalog verification) before running `db push`.

### 3.3 Production schema inventory (OpenAPI)

- OpenAPI: 38 paths = 37 tables + root; 10 RPCs (listed in Section 2.3).
- `GET /rest/v1/schema_migrations` → 404 `PGRST205` (expected; not exposed).

### 3.4 Production row counts (service-role, `count=exact`)

| Table | Count | Table | Count |
|---|---|---|---|
| `profiles` | 2 | `project_market_observations` | 6 |
| `projects` | 2 | `store_draft_versions` | 1 |
| `stores` | 2 | `store_wizard_sessions` | 1 |
| `preliminary_assessments` | 0 | `store_payment_settings` | 0 |
| `feasibility_attempts` | **404 (absent)** | `store_analytics_events` | 0 |
| `aggregation_snapshots` | **404 (absent)** | `products` | 0 |
| `feasibility_reports` | 1 | `orders` | 0 |
| `project_advisory_reports` | 0 | `order_items` | 0 |
| `project_feasibility_runs` | 0 | `customers` | 0 |
| `project_collection_runs` | 3 | `inventory_logs` | 0 |
| `project_processing_runs` | 2 | `rent_cache` | 0 |
| `project_features` | 2 | `competitor_query_cache` | 0 |
| `project_cost_estimates` | 8 | | |
| `project_competitors` | 20 | | |
| `project_demand_trends` | 2 | | |

### 3.5 RLS observation via anon role (read-only)

| Table | Anon HTTP status | Body preview |
|---|---|---|
| `projects` | 200 | `[]` |
| `stores` | 200 | `[]` |
| `preliminary_assessments` | 200 | `[]` |
| `feasibility_reports` | 200 | `[]` |
| `project_advisory_reports` | 200 | `[]` |
| `feasibility_attempts` | 404 | `PGRST205` (table absent) |
| `aggregation_snapshots` | 404 | `PGRST205` (table absent) |

This confirms existing tables are not leaking rows to `anon`. Full `pg_class.relrowsecurity`/`relforcerowsecurity`, policy and grant verification requires SQL and is prepared in `supabase/manual/b1_b4_production_verification.sql`.

### 3.6 Service health snapshot (unchanged, non-production-proof context)

| Service | Result |
|---|---|
| Frontend `http://127.0.0.1:3000/login` | HTTP 200 |
| Backend `http://127.0.0.1:3001/api/health` | `{"ok":true,"service":"backend-api","version":"v1",...}` |
| ML `http://127.0.0.1:8000/health` | `status: healthy`, `version: 2.0.0-fr4`, `active_model_id: null`, `datasets_count: 56`, `artifact_count: 54`, `label_approval_status: BLOCKED` |
| `ml-service/data/active_model.json` SHA256 | `E18D914B99299A922347529354A31A12282C7C3C69F8DAF50A776B71A6C40FE8` (unchanged) |

---

## 4. Phase 2 — Duplicate Storefront Audit (Read-Only) and Proposed Resolution

### 4.1 Duplicate owner and records

**Exactly one duplicate owner exists:**

- Owner: `427bf0c7-6f58-4f22-ab35-a04652f4be75`
- Profile: `role: owner`, `must_change_password: false`, `created_at: 2026-11-20T14:56:12.19704+00:00`

| Attribute | Store A (legacy / orphan) | Store B (project-linked / current) |
|---|---|---|
| `id` | `f2dfca9f-b4b6-459e-8cb3-f9e643feeea7` | `8fe623ea-ef3d-4d81-bdd9-406a81723140` |
| `owner_id` | `427bf0c7-6f58-4f22-ab35-a04652f4be75` | `427bf0c7-6f58-4f22-ab35-a04652f4be75` |
| `project_id` | **`null`** | `dd043a57-0aae-4e99-8f7c-4f4dbcd36acf` |
| `report_id` | `null` | `null` |
| `slug` | `grocery--gourmet-foo-gmve3` | `grocery-gourmet-fo-dd043a570` |
| `name` | `Grocery & Gourmet Food Store` | `Grocery & Gourmet Food` |
| `status` | `draft` | `draft` |
| `custom_domain` | `null` | `null` |
| `is_banned` | `false` | `false` |
| `currency` | `PKR` | `PKR` |
| `theme_config_version` | `0` | `1` |
| `theme_updated_at` | `null` | `2026-11-27T05:38:21.798+00:00` |
| `created_at` | `2026-11-20T15:04:48.330338+00:00` | `2026-11-27T05:38:21.308488+00:00` |
| `updated_at` | `2026-11-20T15:04:48.330338+00:00` | `2026-11-27T05:38:22.454114+00:00` |
| `theme_config` shape | Old compiler manifest: `pages`, `variants`, `template_id`, `generated_at` (2026-11-20T15:04:45.459Z), `theme_tokens`, `content_slots`, `manifest_version`, `optional_sections`, `missing_requirements`, `compatibility_violations`, `disabled_integration_sections` | Current schema: `colors`, `answers`, `storeName`, `generation`, `schemaVersion`, `storeCategory` |
| `seo_config` | `{}` | `{}` |

### 4.2 Projects owned by the same owner

| Project | Status | Title | Category | Created | Associated rows |
|---|---|---|---|---|---|
| `378827f2-e101-42a7-988e-d3b83131db10` | `draft` | `Grocery & Gourmet Food - Lahore Venture` | Grocery & Gourmet Food | 2026-11-20T14:59:34.799405+00:00 | **None** (all scanned project-scoped tables = 0) |
| `dd043a57-0aae-4e99-8f7c-4f4dbcd36acf` | `submitted` | `""` | Grocery & Gourmet Food | 2026-11-20T14:59:51.309157+00:00 | `project_collection_runs` 3, `project_competitors` 20, `project_cost_estimates` 8, `project_demand_trends` 2, `project_features` 2, `project_market_observations` 6, `project_processing_runs` 2, `store_wizard_sessions` 1, `store_draft_versions` 1, `stores` 1 (Store B) |

### 4.3 Associated data for each storefront

Every table exposing a `store_id` column was scanned (`customers`, `inventory_logs`, `orders`, `products`, `store_analytics_events`, `store_draft_versions`, `store_payment_settings`), plus `order_items` indirectly through `orders` and any `store_slug` columns (none exist).

| Table | Store A | Store B |
|---|---|---|
| `products` | 0 | 0 |
| `orders` / `order_items` | 0 / 0 | 0 / 0 |
| `customers` | 0 | 0 |
| `inventory_logs` | 0 | 0 |
| `store_payment_settings` | 0 | 0 |
| `store_analytics_events` | 0 | 0 |
| `store_draft_versions` | **1** (`13d54560-5537-4679-938a-b7ab08566dce`) | 0 |

**Draft version `13d54560-5537-4679-938a-b7ab08566dce`:**
- `store_id` = Store A (`f2dfca9f-…`)
- `wizard_session_id` = `c5c087d1-c700-4104-9f0d-e3d54783f134`
- `project_id` = `dd043a57-0aae-4e99-8f7c-4f4dbcd36acf`
- `compile_status` = `compiled`, `version_label` = `v1795187088476`, `approval_ref` = `null`
- `created_at` = `2026-11-20T15:04:49.144404+00:00`
- Manifest template: `high-density-catalog` (v1), generated `2026-11-20T15:04:45.459Z`

**Wizard session `c5c087d1-c700-4104-9f0d-e3d54783f134`:** owner `427bf0c7-…`, `project_id` = `dd043a57-…`, `status` = `in_progress`, `current_step` = 1, created `2026-11-20T15:03:28.999702+00:00`, updated `2026-11-27T11:48:00.074399+00:00` (not tied to a store row).

**Legacy feasibility report `db97a87d-2fe6-439a-9c1f-e4a6c50436fe`:** owner `427bf0c7-…`, category `Grocery & Gourmet Food`, city Faisalabad, area `Clock Tower / D-Ground, Faisalabad, Pakistan`, budget `18,010,000 PKR`, status `pending`, created `2026-11-20T15:01:47.584902+00:00`. The table has no `project_id` column and no store references it (`stores.report_id` is `null` on both stores).

### 4.4 Referential-integrity facts relevant to resolution

- `stores.status` is enum `public.store_status` (`draft` / `published`); there is no archive/soft-delete status. **Changing status cannot satisfy B2**: the preflight counts all rows per `owner_id` regardless of status.
- `store_draft_versions.store_id` is `NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE`. Deleting Store A **cascade-deletes** draft version `13d54560-…` unless it is reassigned first.
- `store_draft_versions.project_id` → `projects(id) ON DELETE SET NULL`; `store_draft_versions.wizard_session_id` → `store_wizard_sessions(id) ON DELETE SET NULL`.
- Store B is linked to project `dd043a57-…` (`submitted`), satisfying the B2 provisioning-eligibility rule (the rule only blocks inserts for `draft`/`preliminary_ready` projects; the existing Store B row is preserved).
- No storefront exists for the second project `378827f2-…` (`draft`), and B2 would block creating one for it until submitted — expected behavior.

### 4.5 Resolution options

| Option | Operation | Effect | Recommendation |
|---|---|---|---|
| **1a** | Reassign `store_draft_versions.id = 13d54560-…` from Store A to Store B, then delete Store A | Keeps Store B (project-linked, current theme schema v1); preserves the single historical draft version on the kept storefront; removes orphan Store A; one owner = one storefront | **RECOMMENDED** |
| 1b | Delete Store A directly (cascade) | Keeps Store B; draft version `13d54560-…` is **lost** via FK cascade; no other data affected | Acceptable only if explicitly chosen |
| 2 | Delete Store B, keep Store A | Loses the newer project-linked storefront and its current-schema theme; leaves `submitted` project `dd043a57-…` without a storefront; Store A is an orphan with old manifest theme | **Not recommended** |
| 3 | Change Store A status / rename only | Does **not** satisfy B2 preflight (counts rows regardless of status); no archive status exists | Not viable |

### 4.6 Proposed SQL — **PROPOSED, NOT EXECUTED** (requires written authorization)

#### Option 1a (recommended) — reassign draft version, then delete orphan Store A

```sql
-- PROPOSED — DO NOT EXECUTE WITHOUT EXPLICIT WRITTEN AUTHORIZATION
begin;

-- Guard: abort unless production state matches the audited state exactly.
do $$
declare
  v_store_a uuid := 'f2dfca9f-b4b6-459e-8cb3-f9e643feeea7';
  v_store_b uuid := '8fe623ea-ef3d-4d81-bdd9-406a81723140';
  v_owner   uuid := '427bf0c7-6f58-4f22-ab35-a04652f4be75';
  v_project uuid := 'dd043a57-0aae-4e99-8f7c-4f4dbcd36acf';
  v_dv      uuid := '13d54560-5537-4679-938a-b7ab08566dce';
  v_count   integer;
begin
  select count(*) into v_count from public.stores where owner_id = v_owner;
  if v_count <> 2 then
    raise exception 'Guard failed: expected exactly 2 stores for owner %, found %', v_owner, v_count;
  end if;

  if not exists (
    select 1 from public.stores
    where id = v_store_a and owner_id = v_owner and project_id is null and status = 'draft'
  ) then
    raise exception 'Guard failed: Store A is not in the audited state';
  end if;

  if not exists (
    select 1 from public.stores
    where id = v_store_b and owner_id = v_owner and project_id = v_project and status = 'draft'
  ) then
    raise exception 'Guard failed: Store B is not in the audited state';
  end if;

  if not exists (
    select 1 from public.store_draft_versions
    where id = v_dv and store_id = v_store_a and project_id = v_project
  ) then
    raise exception 'Guard failed: draft version % is not attached as audited', v_dv;
  end if;
end $$;

-- Step 1: preserve the historical draft version by moving it to the kept storefront.
update public.store_draft_versions
   set store_id = '8fe623ea-ef3d-4d81-bdd9-406a81723140'
 where id = '13d54560-5537-4679-938a-b7ab08566dce'
   and store_id = 'f2dfca9f-b4b6-459e-8cb3-f9e643feeea7';

-- Step 2: delete ONLY the orphan legacy storefront.
delete from public.stores
 where id = 'f2dfca9f-b4b6-459e-8cb3-f9e643feeea7'
   and owner_id = '427bf0c7-6f58-4f22-ab35-a04652f4be75'
   and project_id is null;

-- Post-checks: fail the transaction if the result is not exact.
do $$
declare
  v_owner uuid := '427bf0c7-6f58-4f22-ab35-a04652f4be75';
  v_count integer;
begin
  select count(*) into v_count from public.stores where owner_id = v_owner;
  if v_count <> 1 then
    raise exception 'Post-check failed: expected exactly 1 store for owner, found %', v_count;
  end if;

  if not exists (
    select 1 from public.stores
    where id = '8fe623ea-ef3d-4d81-bdd9-406a81723140'
      and owner_id = v_owner
      and project_id = 'dd043a57-0aae-4e99-8f7c-4f4dbcd36acf'
  ) then
    raise exception 'Post-check failed: kept Store B missing or altered';
  end if;

  if not exists (
    select 1 from public.store_draft_versions
    where id = '13d54560-5537-4679-938a-b7ab08566dce'
      and store_id = '8fe623ea-ef3d-4d81-bdd9-406a81723140'
  ) then
    raise exception 'Post-check failed: draft version was not preserved on Store B';
  end if;

  if exists (
    select 1 from public.stores where id = 'f2dfca9f-b4b6-459e-8cb3-f9e643feeea7'
  ) then
    raise exception 'Post-check failed: Store A still present';
  end if;
end $$;

commit;
```

#### Option 1b — delete Store A with cascade (accepts loss of draft version `13d54560-…`)

```sql
-- PROPOSED — DO NOT EXECUTE WITHOUT EXPLICIT WRITTEN AUTHORIZATION
begin;
-- (same guard do $$ block as Option 1a)
delete from public.stores
 where id = 'f2dfca9f-b4b6-459e-8cb3-f9e643feeea7'
   and owner_id = '427bf0c7-6f58-4f22-ab35-a04652f4be75'
   and project_id is null;
-- Post-check: exactly 1 store remains for owner; Store B still linked to project dd043a57-…
-- (store_draft_versions 13d54560-… is expected to be removed by ON DELETE CASCADE)
commit;
```

After either option (once authorized and executed):
1. Re-run the read-only duplicate audit (`supabase/manual/b2_storefront_duplicate_audit.sql` or `node tmp\supabase_audit\final_readonly_audit.mjs`): duplicate owners must be **0**, total stores must be **1**, Store B + project links intact, and all unrelated rows unchanged (counts in Section 3.4 must match except the resolved store/draft-version rows).
2. Apply B2 only after this audit passes.

### 4.7 Authorization and resolution evidence

| Item | Status |
|---|---|
| Read-only duplicate audit executed | **Yes** (Section 4.1–4.4; scripts/artifacts listed in Section 3.1) |
| Resolution recommendation prepared | **Yes** (Option 1a) |
| Human authorization for resolution | **NOT YET PROVIDED** |
| Human authorization for production data operation | **NOT YET PROVIDED** |
| Production data mutated | **NO** |
| B2 applied | **NO** |

---

## 5. Phase 3 — Execution Plan (Blocked on Authorization + Access)

### 5.1 Preconditions

1. Written approval selecting Option 1a / 1b (or another explicit instruction).
2. Written approval to execute the production resolution and apply **B2 → B3 → B4 in this order**.
3. A SQL-capable production route: either (a) `SUPABASE_ACCESS_TOKEN` + `SUPABASE_DB_PASSWORD` (or `DATABASE_URL`) configured locally so the Supabase CLI can `link` and execute, or (b) the owner executes the provided SQL in the Supabase SQL Editor and supplies the verification outputs, or (c) another explicitly approved route.

### 5.2 Planned execution sequence (after authorization)

1. **Snapshot current history and record pre-state** (read-only): `select version from supabase_migrations.schema_migrations order by version desc;` and re-run `supabase/manual/b2_storefront_duplicate_audit.sql` + B1/B2 object checks.
2. **Execute approved duplicate resolution** (exact Option chosen, transaction-wrapped, with guard/post-check).
3. **Re-run duplicate audit + B2 preflight check** (duplicate owners must be 0, one store per owner).
4. **Apply B2** (`20261222000100_phase_b2_one_storefront_per_owner.sql`, already transaction-wrapped). Verify:
   - unique index `uq_stores_owner_id_one_storefront` exists on `public.stores(owner_id)`;
   - trigger `trg_stores_provisioning_eligibility` exists on `public.stores` and function `public.enforce_store_provisioning_eligibility()` exists;
   - `pg_indexes`/`pg_trigger`/`pg_proc` checks from `supabase/manual/b1_b4_production_verification.sql`;
   - behavioral check (inside rolled-back test or authorized test data): inserting a second store for the same owner fails with `23505`; inserting a store for a `draft` project fails with `P0001`.
5. **Apply B3** (`20261222000200_phase_b3_snapshots_versioned_reports.sql`; wrap in `begin; … commit;` if executed via SQL Editor). Verify:
   - `aggregation_snapshots` exists with RLS enabled + forced, policies select/insert/update and **no DELETE policy**;
   - indexes `idx_aggregation_snapshots_*`, `uq_aggregation_snapshots_run`, `uq_aggregation_snapshots_active_project` exist;
   - `project_collection_runs.failure_reason`, `project_processing_runs.aggregation_snapshot_id`, `project_feasibility_runs.{report_version, aggregation_run_id, aggregation_snapshot_id, report_metadata}` exist with their indexes;
   - RPC `activate_aggregation_snapshot(uuid, integer)` exists, is `security definer`, execute granted to `authenticated`/`service_role` only;
   - runtime (authorized test data): staged→active activation, supersede preserves previous snapshot, invalid/unauthorized activation fails without altering the active snapshot.
6. **Apply B4** (`20261222000300_phase_b4_feasibility_attempts.sql`; wrap in `begin; … commit;` if executed via SQL Editor). Verify:
   - `feasibility_attempts` exists with PK/FKs/checks/unique `(project_id, attempt_number)`, 5 indexes, RLS enabled + forced, select/insert/update policies and **no DELETE policy**, trigger `trg_feasibility_attempts_immutable`;
   - `attempt_id` columns exist on `preliminary_assessments`, `aggregation_snapshots`, `project_collection_runs`, `project_processing_runs`, `project_feasibility_runs`, `project_advisory_reports`, `feasibility_reports`;
   - RPCs `create_feasibility_attempt(uuid, jsonb)` and `confirm_feasibility_attempt(uuid, text)` exist and grants are restricted;
   - backfill: every pre-existing project (`378827f2-…`, `dd043a57-…`) has an attempt; ownership matches project owner; attempt_number unique;
   - PostgREST schema cache refreshed (both new tables reachable via REST).
7. **Reconcile migration history** so `supabase_migrations.schema_migrations` contains all four versions in order (via CLI `db push` / `migration repair` if executed through SQL Editor).
8. **Stop-on-failure protocol** (mandatory): if any migration errors, stop immediately; capture the exact error; inspect partial state via catalog queries; do not rerun blindly; recover only with explicit approval (B2 rolls back automatically; B3/B4 should be transaction-wrapped so they roll back automatically; if executed without a transaction, verify which objects exist before any recovery).

### 5.3 Execution results

| Migration | Executed? | Result |
|---|---|---|
| Duplicate resolution | **No** | Awaiting authorization |
| B2 | **No** | Awaiting authorization + resolution |
| B3 | **No** | Awaiting authorization |
| B4 | **No** | Awaiting authorization |

---

## 6. SQL Errors and Resolutions

No production migration SQL was executed, so there are no migration execution errors. Read-only inspection errors encountered and handled:

| Error | Context | Resolution |
|---|---|---|
| `404 PGRST205 — Could not find the table 'public.feasibility_attempts' / 'public.aggregation_snapshots' in the schema cache` | Read-only counts/probes | Expected: B3/B4 not applied; recorded as evidence |
| `404 PGRST205 — Could not find the table 'public.schema_migrations' in the schema cache` | Read-only probe of `/rest/v1/schema_migrations` | Expected: migrations schema not exposed via PostgREST; requires SQL route |
| `42703 — column profiles.updated_at does not exist` | Duplicate-detail profiling script | Fixed by selecting `id, role, must_change_password, created_at` |
| `Access token not provided. Supply an access token by running supabase login or setting the SUPABASE_ACCESS_TOKEN environment variable.` | `supabase projects list` | Confirms no CLI/DB credentials; blocker recorded in Section 2.3 |
| Anticipated B2 preflight failure (not triggered): `Cannot create unique index uq_stores_owner_id_one_storefront: 1 owner(s) have multiple storefronts…` | Would occur if B2 were run before resolution | Not run; resolve duplicate first (Section 4) |

---

## 7. Phase 5 — Application Integration Results

**Status: NOT STARTED against production for B1–B4 flows.** Prerequisites are not met:

- B2, B3, B4 are not applied in production, so attempt creation/retrieval, snapshot persistence, versioned reports, and one-storefront-per-owner flows cannot be exercised against production.
- No authorized production test accounts were provided for this task. No account was fabricated, and no credentials from `.env.local` were used to sign in or mutate production data. The existing production owner `427bf0c7-…` was inspected read-only only.
- Services are running and healthy (Section 3.6), but health checks are not proof of production database integration for these phases.

Prior local/isolated test results from the earlier audit (typecheck/lint/tests/build/pytest, embedded PostgreSQL 17.12 running all 35 migrations with 124/124 checks and B2 preflight 11/11, mocked Playwright E2E, live read-only browser smoke) remain **local/isolated evidence only** and are explicitly **not** accepted as production integration proof for this task.

**Planned Phase 5 verification once B2–B4 are applied and test accounts are authorized** (non-destructive, cleaned up only with explicit approval):

1. Sign in with the authorized test account; confirm profile/session works against production.
2. Create/select a test project; confirm preliminary assessment flow, attempt creation/retrieval (`create_feasibility_attempt`, `confirm_feasibility_attempt`), ownership checks (`can_access_project`, `can_manage_store`), and versioned report/snapshot persistence.
3. Confirm storefront provisioning rules: draft project blocked (`P0001`), submitted project allowed, second store for same owner blocked (`23505`).
4. Confirm anon/other-user isolation on `aggregation_snapshots` and `feasibility_attempts`.
5. Clean up only explicitly authorized test records; verify production baseline counts/projects/stores remain intact.

---

## 8. Verification Assets Added (Read-Only / Non-Destructive)

| Asset | Purpose | Executed? |
|---|---|---|
| `supabase/manual/b2_storefront_duplicate_audit.sql` | Existing read-only duplicate/integrity audit | Existing |
| `supabase/manual/b1_b4_production_verification.sql` | **New** read-only post-migration verification (history, B1–B4 catalogs, RLS, policies, indexes, constraints, triggers, backfill, ownership integrity, invariants) | Not yet (requires SQL route after migrations) |
| `tmp/supabase_audit/final_readonly_audit.mjs` (+ result JSON, OpenAPI JSON, out txt) | Read-only Phase 1 production audit | Yes |
| `tmp/supabase_audit/final_duplicate_detail.mjs` (+ out txt) | Read-only duplicate detail rows | Yes |
| `tmp/supabase_audit/final_extra_checks.mjs` (+ out txt) | Read-only associations/profile summary | Yes |

---

## 9. Final Database Status and Required Decision

### 9.1 Final status

| Phase | Status |
|---|---|
| B1 | **APPLIED** (REST-schema verified; SQL catalog + migration-history row confirmation pending DB access) |
| B2 | **NOT APPLIED** — awaiting duplicate resolution authorization + execution authorization |
| B3 | **NOT APPLIED** — awaiting execution authorization |
| B4 | **NOT APPLIED** — awaiting execution authorization |
| Migration history consistency | **NOT VERIFIED / NOT UPDATED** — cannot be read or written without a SQL route |
| Production integration (Phase 5) | **NOT STARTED** — awaiting applied migrations + authorized test accounts |
| **Overall Supabase completion** | **NOT COMPLETE** |

### 9.2 Specific decision required from the project owner (approval gate)

1. **Duplicate resolution choice** (Section 4.5/4.6):
   - **Option 1a (recommended):** keep Store B `8fe623ea-ef3d-4d81-bdd9-406a81723140`, reassign `store_draft_versions.id = 13d54560-5537-4679-938a-b7ab08566dce` from Store A to Store B, delete Store A `f2dfca9f-b4b6-459e-8cb3-f9e643feeea7`.
   - **Option 1b:** keep Store B, delete Store A directly (accepts cascade deletion of draft version `13d54560-…`).
   - Option 2 (delete Store B) is not recommended.
2. **Production execution authorization:** explicit written approval to perform that exact data operation and then apply production migrations **B2 → B3 → B4** in order, with verification after each and stop-on-failure protocol.
3. **SQL execution route:** either
   - provide local environment variables (not in chat) — e.g. `SUPABASE_ACCESS_TOKEN` and `SUPABASE_DB_PASSWORD` (or a DB connection URL) — and authorize `supabase link --project-ref rspoyvqyzynqhiyjajbu` + `supabase db push`; or
   - authorize and run the provided SQL in the Supabase Dashboard SQL Editor yourself (resolution SQL from Section 4.6, then B2, then B3/B4 wrapped in `begin; … commit;` from the migration files), then return the output of `supabase/manual/b1_b4_production_verification.sql` for verification.
4. **Authorized test account(s)** for Phase 5 production integration (configure locally; do not paste passwords into chat).

Until these are provided, no production mutation or migration execution will be performed, and Supabase completion will not be declared.

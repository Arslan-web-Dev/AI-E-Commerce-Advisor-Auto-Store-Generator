# Supabase Database Implementation Guide (B1–B4 + Storefront Draft Rules)

- Guide date: 2026-12-23
- Repository: `AI-E-Commerce-Advisor-Auto-Store-Generator`
- Production Supabase project: `rspoyvqyzynqhiyjajbu` (`https://rspoyvqyzynqhiyjajbu.supabase.co`)
- Scope: database/SQL only. No application code, ML model/governance file, frontend, API route or deployment configuration was modified by this task.
- **Status of production execution: NONE.** No production-changing SQL has been executed. Every production-changing section below is executed manually by the user in **Supabase Dashboard → SQL Editor** after explicit approval.
- Companion documents:
  - `docs/audit/SUPABASE_COMPLETE_DATABASE_AUDIT.md` — existing schema, applied/pending migrations, conflicts, dependency graph, BR traceability.
  - `supabase/manual/SUPABASE_COMPLETE_MASTER_IMPLEMENTATION.sql` — consolidated numbered sections 0–7.
  - `supabase/manual/SUPABASE_PRODUCTION_PREFLIGHT.sql` — read-only production checks.
  - `supabase/manual/SUPABASE_POST_MIGRATION_VERIFICATION.sql` — read-only post-migration verification (plus a commented staging-only behavior self-test).
  - Migration source files: `supabase/migrations/20261222000000_phase_b1_preliminary_assessment.sql`, `20261222000100_phase_b2_one_storefront_per_owner.sql`, `20261222000200_phase_b3_snapshots_versioned_reports.sql`, `20261222000300_phase_b4_feasibility_attempts.sql`, `20261223000000_module7_storefront_draft_retention.sql`.

---

## 1. Current production baseline (read-only re-verification, 2026-12-23)

Re-verified through read-only PostgREST/OpenAPI GET requests only (no DB credentials exist in this environment; no write route was attempted).

| Phase | Re-verified status | Notes |
| --- | --- | --- |
| Base 31 migrations | Present on production (31 files, 2026-10-04 → 2026-11-27) | Exact migration-history rows must be confirmed via preflight query 2.2 in SQL Editor (migration history is not exposed via PostgREST). |
| **B1** Preliminary assessment + confirmation gate | **APPLIED** | `preliminary_assessments` table, project preliminary columns and RPCs `submit_project_for_feasibility` / `confirm_project_for_feasibility` are present. |
| **B2** One storefront per entrepreneur | **NOT APPLIED — blocked** | Unique index/trigger not confirmed; one duplicate owner exists in production (section 3 of this guide). |
| **B3** Aggregation snapshots + versioned reports | **NOT APPLIED** | `aggregation_snapshots`, `activate_aggregation_snapshot` and pipeline snapshot/version columns absent. |
| **B4** Feasibility attempts + report history | **NOT APPLIED** | `feasibility_attempts`, `create_feasibility_attempt` / `confirm_feasibility_attempt` and `attempt_id` links absent. |
| **Storefront draft management** (new, `20261223000000_module7_storefront_draft_retention.sql`) | **NOT APPLIED** | `save_store_draft_version`, retention trigger/function, dialect validator absent. |

OpenAPI baseline: HTTP 200, 38 paths (37 tables + root), 10 RPCs. Production data snapshot (read-only): 2 `projects`, 2 `stores` (both owned by the same duplicate owner), 1 `store_draft_versions` row, 1 `feasibility_reports`.

**Do not mark B1–B4 or the draft phase complete until production verification (`SUPABASE_POST_MIGRATION_VERIFICATION.sql` + REST probes) returns PASS.** B1 is observed as applied via REST/OpenAPI; the remaining phases are pending.

---

## 2. Preconditions and approval checklist

Before running any production-changing section:

1. **Explicit written approval** for this production migration window (the user executes the SQL manually in Supabase Dashboard → SQL Editor).
2. **Backup**: take a Supabase backup or export at minimum `stores`, `store_draft_versions`, `store_wizard_sessions`, `projects`, `feasibility_reports`, `project_collection_runs`, `project_processing_runs`, `project_feasibility_runs`, `project_features`, `project_advisory_reports`, `preliminary_assessments` (snapshot row counts via preflight section 5, and export the two duplicate stores and the single draft row from preflight section 3.2 / 4.2).
3. **Read-only preflight** executed and reviewed (section 3 below).
4. **Duplicate storefront decision recorded** before B2 (section 4 below).
5. **No section is skipped ahead**: execute Section 0 → (Section 1 only on fresh/staging) → Section 2 → Section 3 → Section 4 → Section 5 → Section 6 verification, stopping immediately on any error.
6. All statements run as the database owner / `postgres` role in the SQL Editor (the Dashboard runs as `postgres`; helper functions are revoked from `anon`/`authenticated` as intended).
7. Wait a few seconds after each migration before probing REST/OpenAPI: each migration issues `NOTIFY pgrst, 'reload schema'`.

Do **not** run the whole master file as a single script. Run one numbered section per editor execution.

---

## 3. Step 0 — Run the read-only production preflight

File: `supabase/manual/SUPABASE_PRODUCTION_PREFLIGHT.sql` (all statements are read-only `SELECT`s; no temp tables, no DDL/DML/RLS changes).

Run that file first (or master Section 0, which is a subset of it). Expected results:

| Preflight section | What it checks | Expected on current production |
| --- | --- | --- |
| 1.1–1.3 | Required base tables/columns exist (including `projects.budget_currency`, `projects.exchange_rate`, `projects.exchange_rate_source`, `projects.exchange_rate_timestamp`); forced RLS/policies on core tables | All `true` |
| 1.4 | Existing guards (`prevent_store_draft_version_mutation`, `enforce_store_project_owner`, B2 objects) | Existing guards present; B2 objects absent |
| 2.1 | Object inventory for B1/B2/B3/B4/draft phase (including review-correction objects: `fail_aggregation_snapshot`, report counter table, report-version index, lifecycle trigger, attempt linkage trigger) | B1 objects present; B2/B3/B4/draft objects absent |
| 2.1.1 | Read-only FX provenance readiness: USD projects with missing/invalid exchange rate, source or timestamp | Must be reviewed before B4; USD projects lacking valid provenance are rejected explicitly by `create_feasibility_attempt` (no hard-coded rate) |
| 2.2 | Optional `schema_migrations` history query (SQL Editor only) | Confirm which of the 36 migration versions are recorded |
| 3.1 | Owners with more than one storefront | **1 row** today — `427bf0c7-6f58-4f22-ab35-a04652f4be75` (must become 0 rows before Section 2) |
| 3.2 | Duplicate storefront detail with dependent counts and theme dialect | Store A `f2dfca9f-b4b6-459e-8cb3-f9e643feeea7` (orphan, compiler v1.0 `theme_config`, 1 draft row) and Store B `8fe623ea-ef3d-4d81-bdd9-406a81723140` (project `dd043a57-0aae-4e99-8f7c-4f4dbcd36acf`, `theme.v1`, version 1, 0 draft rows) |
| 3.3 | Orphan storefronts without linked project | Diagnostic: Store A appears (project_id null) |
| 3.4–3.7 | Draft/preliminary-project stores, cross-owner project links, multiple stores per project, provisioning gap | Expected 0 rows for violations; both current stores are `draft` |
| 4.1–4.2 | Draft-version dialect inventory and per-row detail | 1 compiler v1.0 row (`13d54560-5537-4679-938a-b7ab08566dce`) on Store A, `version_number` null |
| 4.3 | Current `theme_config` dialect differs from newest draft dialect | Store A flagged (expected; legacy compiler data) |
| 4.4 | Rows beyond the 3-version retention target | Expected 0 rows today (only 1 draft row exists; migration never deletes existing rows) |
| 4.5 | `approval_ref` safety check | Expected 0 rows (no end-user approval refs) |
| 4.6 | Wizard session ownership/project alignment | Informational; one session `c5c087d1-c700-4104-9f0d-e3d54783f134` |
| 5 | Row-count snapshot before migration | Record counts for later comparison |

**STOP conditions (do not run any migration section):**
- Any `false` in 1.1–1.3 (missing base schema) — stop and diagnose instead of applying B1–B4 on an unexpected schema.
- Any duplicate owner in 3.1 — B2 will intentionally fail closed; resolve via the approval gate (section 4).
- Unexpected cross-owner project links, multiple stores per project, or RLS not enabled (3.4–3.7) — stop and diagnose.
- Any row in 4.5 (`approval_ref` already used) — stop and diagnose before relying on the draft RPC.

---

## 4. Step 1 — Production conflict and approval gate (before B2)

### 4.1 Duplicate storefront owner (blocks B2)

Owner `427bf0c7-6f58-4f22-ab35-a04652f4be75` owns two storefronts:

| Field | Store A (older, orphan) | Store B (newer, project-linked) |
| --- | --- | --- |
| Store ID | `f2dfca9f-b4b6-459e-8cb3-f9e643feeea7` | `8fe623ea-ef3d-4d81-bdd9-406a81723140` |
| Slug | `grocery--gourmet-foo-gmve3` | `grocery-gourmet-fo-dd043a570` |
| Status | `draft` | `draft` |
| `project_id` | `null` | `dd043a57-0aae-4e99-8f7c-4f4dbcd36acf` (submitted) |
| `theme_config_version` | 0 | 1 (`theme_updated_at` 2026-11-27T05:38:21Z) |
| `theme_config` dialect | **compiler StoreManifest v1.0** (`manifest_version: "v1.0"`, `template_id: "high-density-catalog"`, keys pages/variants/theme_tokens/content_slots/...; no `schemaVersion`/`colors`/`answers`/`generation`) | **ThemeConfiguration `theme.v1`** (`schemaVersion: "theme.v1"`, keys colors/answers/storeName/generation/storeCategory) |
| Draft version rows | 1: `13d54560-5537-4679-938a-b7ab08566dce` (`version_number` null, `version_label` `v1795187088476`, `manifest_version` `v1.0`, `compile_status` compiled, created 2026-11-20T15:04:49Z, project_id `dd043a57…`, wizard session `c5c087d1…`, compiler v1.0 manifest) | 0 |

**Dialect compatibility warning (critical):** Store A's `theme_config` and its draft row are valid **compiler** manifests, not `theme.v1` ThemeConfigurations. Do **not** transfer/reassign Store A's draft row to Store B assuming compatibility: it would be schema-incompatible with Store B's `theme.v1` configuration and would appear as an invalid entry in ThemeConfigurator history. Do not copy it over Store B's `theme_config`.

**Decision required from the owner (no automatic action was taken):**
- **Option A (recommended):** keep **Store B** (linked to project `dd043a57…`, current `theme.v1` config v1); retire/remove **Store A** (orphan draft, legacy compiler config, 1 compiler draft row) after the backup and after re-checking dependent counts from preflight query 3.2. Deleting Store A cascades only its own draft row; Store B, both projects, reports and pipeline rows are untouched. This is destructive and requires explicit written approval.
- **Option B:** keep Store B and explicitly preserve Store A's legacy compiler draft row by reassigning it to Store B, documented as legacy/incompatible compiler history, then remove Store A. Only if the human explicitly accepts that history row is non-`theme.v1`. Do not alter Store B's current `theme_config`.
- **Option C:** keep Store A and remove/relink Store B. Not recommended: Store B is the only project-linked storefront and holds the current ThemeConfigurator state.

Example cleanup for **Option A only** — **DO NOT RUN WITHOUT EXPLICIT WRITTEN APPROVAL AND A VERIFIED BACKUP**:

```sql
-- PREREQUISITE (read-only): re-check duplicates and dependents first
--   run supabase/manual/SUPABASE_PRODUCTION_PREFLIGHT.sql section 3
-- BACKUP FIRST (example export into your own backup store / CSV from Dashboard):
--   select * from public.stores where owner_id = '427bf0c7-6f58-4f22-ab35-a04652f4be75';
--   select * from public.store_draft_versions where store_id = 'f2dfca9f-b4b6-459e-8cb3-f9e643feeea7';
--
-- Example Option A resolution (ONLY after approval and backup):
--   begin;
--   delete from public.stores
--    where id = 'f2dfca9f-b4b6-459e-8cb3-f9e643feeea7'
--      and owner_id = '427bf0c7-6f58-4f22-ab35-a04652f4be75'
--      and project_id is null;
--   -- verify exactly 1 store remains for that owner before committing:
--   select count(*) from public.stores
--    where owner_id = '427bf0c7-6f58-4f22-ab35-a04652f4be75';
--   -- must return 1; commit only then
--   commit;
```

Notes:
- Deleting Store A cascades to its dependent rows per existing FKs (its single compiler draft row). Always inspect the dependent counts from preflight 3.2 before deleting.
- Never delete Store B, projects, reports, snapshots or runs as part of duplicate resolution.
- After the cleanup, preflight query 3.1 must return 0 rows before Section 2 is run.
- If the owner chooses Option B, that is a manual data decision outside the migration files; do not perform it automatically.

### 4.2 Other findings (do not block execution)

- **Store B has no draft history row.** Informational; handled gracefully (the next `save_store_draft_version` with `p_expected_version = 1` creates version 2 while keeping current `theme_config` as the previous version; existing app persistence also handles missing history).
- **Legacy unversioned row** `13d54560…` (`version_number` null). Retention ordering is `created_at desc, version_number desc nulls last, id desc`, so legacy/compiler null-version rows are kept as newest and the oldest row is pruned first once a store exceeds the retention limit. Migration itself deletes nothing.
- **Migration history** is not exposed by PostgREST; confirm exact applied versions with preflight query 2.2.
- **Storefront publication state**: both production stores are `draft`. B2's provisioning-eligibility trigger only affects new provisioning attempts for draft/preliminary projects (`submitted`/`analyzing`/`completed`/`failed` remain eligible); existing rows are not modified.

---

## 5. Step 2 — Exact execution order

Execute in Supabase Dashboard → SQL Editor, **one section at a time**, waiting for each to succeed before moving on. Line ranges below refer to `supabase/manual/SUPABASE_COMPLETE_MASTER_IMPLEMENTATION.sql`.

| Order | Section | Master lines | On current production | Transaction | Purpose |
| --- | --- | --- | --- | --- | --- |
| 1 | **Section 0** — read-only preflight | 39–97 | **Run first** | read-only | Confirm base schema, duplicates, pending objects, dialect inventory, FX readiness |
| 2 | *(approval gate)* duplicate resolution | guide section 4 | **Only if approved** | user-run | Resolve duplicate owner so preflight 3.1 returns 0 rows |
| 3 | **Section 1** — B1 preliminary assessment | 98–481 | **SKIP on production (already applied)**; run on fresh/staging | no explicit tx (adds enum value) | `preliminary_assessments`, project preliminary columns, `submit_project_for_feasibility` / `confirm_project_for_feasibility` |
| 4 | **Section 2** — B2 one storefront per owner | 482–592 | **Run** after duplicate resolution | own `begin; ... commit;` | fail-closed duplicate check, unique index `uq_stores_owner_id_one_storefront`, `enforce_store_provisioning_eligibility()` + trigger |
| 5 | **Section 3** — B3 snapshots/versioned reports | 593–1339 | **Run** | wrapped `begin; ... commit;` | `aggregation_snapshots`, one-active/one-per-run unique indexes, insert guard + lifecycle trigger, `activate_aggregation_snapshot` / `fail_aggregation_snapshot` RPCs, versioned report columns with server-assigned per-project `report_version`, provenance links |
| 6 | **Section 4** — B4 feasibility attempts | 1340–2555 | **Run** | wrapped `begin; ... commit;` | `feasibility_attempts`, immutable input snapshot trigger, non-destructive backfill, provenance-backed FX conversion, `attempt_id` links + reverse linkage triggers, `create_feasibility_attempt` / `confirm_feasibility_attempt` |
| 7 | **Section 5** — storefront draft management | 2556–3226 | **Run** | own `begin; ... commit;` | manifest dialect validator, retention limit/trigger, guarded append-only extension, `save_store_draft_version` RPC, retention index |
| 8 | **Section 6** — verification queries | 3227–3289 | **Run** after Section 5 | read-only | Object presence, uniqueness, triggers, privileges, inventory |
| 9 | Post-migration verification | separate file | **Run** | read-only | Section 10 PASS/FAIL summary (31 checks) |
| 10 | Optional behavior self-test | end of post-verification file (commented) | **STAGING ONLY** | staging | Seeded lifecycle checks; NEVER run on production |

The same order applies if the individual migration files are applied instead of the master file: B1 (already applied) → B2 → B3 → B4 → `20261223000000_module7_storefront_draft_retention.sql`.

Why this order: B4 references B1 (`preliminary_assessments.attempt_id`, attempt links to preliminary assessment/report) and B3 (`aggregation_snapshots.attempt_id`, attempts reference snapshot/run); B2 enforces the one-storefront invariant and fails closed on duplicates, so it must be resolved/run before later phases; the draft-retention phase depends only on pre-existing base tables but is logically last and defensively fails closed on duplicate owners even if B2 were absent.

---

## 6. Section-by-section details (production-changing sections)

### 6.1 Section 1 — B1 (skip on production; already applied)

- **Purpose:** preliminary deterministic feasibility assessment + explicit confirmation gate (BR-04). Adds enum value `preliminary_ready`, table `preliminary_assessments` (append-only, forced RLS, select+insert policies only), project columns (`preliminary_assessment_id`, `preliminary_confirmed_at`, `preliminary_confirmed_by`, `preliminary_confirmed_category`), replaces `projects_owner_update`, adds RPCs `submit_project_for_feasibility(uuid)` and `confirm_project_for_feasibility(uuid, text)`.
- **Affected tables:** `projects`, `preliminary_assessments`.
- **Data risks:** `ALTER TYPE project_status ADD VALUE IF NOT EXISTS 'preliminary_ready'`; no data deletion; new columns nullable.
- **Preflight query:** master 0.1 (base columns), 0.4 (B1 object presence); preflight 1.1–1.3, 2.1.
- **Expected result on production:** skipped. Confirm all B1 objects are `true` in preflight 2.1 / post verification section 2.

### 6.2 Section 2 — B2 (PRODUCTION-CHANGING)

- **Purpose:** enforce one independent storefront per entrepreneur (BR-03) and block provisioning from draft/preliminary projects.
- **Affected tables:** `stores` (unique index `uq_stores_owner_id_one_storefront` on `(owner_id)`; trigger `trg_stores_provisioning_eligibility` on insert/update; trigger function `enforce_store_provisioning_eligibility()`).
- **Data risks:** none if there are no duplicates; the preflight inside the section fails closed if any owner has multiple storefronts (raises `Cannot create unique index uq_stores_owner_id_one_storefront: % owner(s) have multiple storefronts...`). No store is deleted, merged or reassigned. Creating the unique index takes a brief lock on `stores` (currently 2 rows).
- **Preflight query:** preflight 3.1 (must return 0 rows), 3.4 (no stores linked to draft/preliminary projects), 3.5 (no cross-owner links); master 0.2.
- **Expected result:** `BEGIN`, preflight passes, index created, trigger created, `COMMIT`; re-running is idempotent (`create unique index if not exists`, `create or replace function`, `drop trigger if exists`).
- **Idempotency note:** the section checks duplicates before creating the index and raises if any remain.

### 6.3 Section 3 — B3 (PRODUCTION-CHANGING)

- **Purpose:** aggregation snapshots ledger with scope/provenance/freshness/validation, one active snapshot per project, one snapshot per aggregation run, safe reuse (BR-05/BR-06), versioned report provenance links.
- **Affected tables/objects:** new `aggregation_snapshots` (forced RLS, no DELETE **and no UPDATE** policy); partial unique indexes for one active snapshot per project and one per run; insert guard trigger `trg_aggregation_snapshots_insert_guard` (rejects direct `active` inserts; normalizes staged rows carrying failure evidence to `failed`); lifecycle trigger `trg_aggregation_snapshots_lifecycle` (allows only `staged→active`, `staged→failed`, `active→superseded`; payload/identity columns immutable); RPCs `activate_aggregation_snapshot(uuid, int)` and `fail_aggregation_snapshot(uuid, text)` (both project-lock serialized, SECURITY DEFINER, owner-checked, granted to `authenticated`/`service_role` only); new columns on `project_processing_runs` and `project_feasibility_runs` (version/report/snapshot links) and `project_collection_runs.failure_reason`; internal `project_feasibility_report_counters` table (RLS enabled, no API policies, API privileges revoked); BEFORE INSERT trigger `trg_project_feasibility_runs_version` assigning per-project `report_version` atomically with `insert ... on conflict do update ... returning`; unique index `uq_project_feasibility_runs_project_version`; default on `report_version` dropped; `project_feasibility_runs` policies reduced to SELECT+INSERT only; existing duplicate report versions (if any) renumbered non-destructively.
- **Data risks:** no existing rows are deleted or merged; new nullable columns; unique indexes only on new table/columns; legacy duplicate `report_version` values per project are deterministically renumbered (non-destructive UPDATE, lowest `created_at, id` keeps lowest version) only when conflicting duplicates exist. Direct owner UPDATE on `aggregation_snapshots` affects 0 rows; lifecycle changes only through the guarded RPCs and the lifecycle trigger rejects invalid transitions even for elevated roles.
- **Preflight query:** preflight 2.1 (B3 objects absent before), 5 (row counts snapshot); master 0.1, 0.4.
- **Expected result:** transaction `BEGIN ... COMMIT` succeeds; `aggregation_snapshots` exists with forced RLS, SELECT+INSERT policies only, constraints/indexes, triggers and both RPCs granted to `authenticated`/`service_role` only; `project_feasibility_runs.report_version` has no default and is server-assigned; counter table has no policies and is not accessible to `anon`/`authenticated`.
- **Note:** the master wraps B3 in `begin; ... commit;`; the migration file itself ends with `notify pgrst, 'reload schema';`.

### 6.4 Section 4 — B4 (PRODUCTION-CHANGING)

- **Purpose:** separate feasibility attempts entity with report history and attempt linkage (BR-02, BR-07); non-destructive backfill of attempt references.
- **Affected tables/objects:** new `feasibility_attempts` (forced RLS, no DELETE policy, unique `(project_id, attempt_number)`, immutable input snapshot trigger, linkage trigger `trg_feasibility_attempts_linkage`, direct INSERT policy draft-only); `attempt_id` columns added to 7 existing tables (`preliminary_assessments`, `aggregation_snapshots`, `project_collection_runs`, `project_processing_runs`, `project_feasibility_runs`, `project_advisory_reports`, `feasibility_reports`) with reverse linkage trigger on all 7 artefact tables (`enforce_attempt_project_linkage`); backfill creates attempt records for existing pipeline/report data without deleting/altering existing valid reports or snapshots; RPCs `create_feasibility_attempt(uuid, jsonb)` and `confirm_feasibility_attempt(uuid, text)`. FX conversion in `create_feasibility_attempt` uses validated provenance-backed `projects.exchange_rate` + `exchange_rate_source` + `exchange_rate_timestamp` (no hard-coded rate; client `budget_pkr` ignored; `budget_pkr_basis` stored in `inputs` and `provenance`; missing/null/non-positive rate, placeholder `Canonical PKR` source, missing source or timestamp raise `22023`).
- **Data risks:** the non-destructive backfill inserts into new `feasibility_attempts` and links existing rows via new nullable `attempt_id` columns; existing rows are preserved. Immutability trigger prevents later changes to identity/input snapshot. No unique constraint limits projects per owner or attempts per project (BR-02 preserved). USD budgets on projects with missing/invalid FX provenance cannot create attempts until provenance is populated (explicit rejection, never an implicit rate).
- **Preflight query:** preflight 1.1 (base tables/columns), 5 (row counts before/after); master 0.1, 0.4; preflight 2.1.1 FX readiness; post-verification section 5.5 confirms unlimited projects/attempts.
- **Expected result:** transaction succeeds; `feasibility_attempts` exists with constraints/triggers/RPC privileges; post-verification 5.1–5.7 pass; row counts for existing reports/snapshots unchanged (except added attempt links).

### 6.5 Section 5 — Storefront draft management (PRODUCTION-CHANGING)

Source: `supabase/migrations/20261223000000_module7_storefront_draft_retention.sql` (verbatim in master Section 5, with its own `begin; ... commit;`).

- **Purpose (BR-03, BR-03A):**
  - Validate both approved manifest dialects (`theme.v1` ThemeConfiguration and compiler StoreManifest `manifest_version = 'v1.0'`) and reject invalid/empty manifests without touching the previous valid draft.
  - Retention: keep the latest saved draft as current plus up to 2 previous versions (default limit 3; override via transaction-local/global GUC `app.store_draft_retention_limit`, clamped 1..10), automatically pruning older versions via `AFTER INSERT` trigger `trg_store_draft_versions_retention`.
  - Extend the append-only guard `prevent_store_draft_version_mutation()` so direct UPDATE/DELETE stays blocked, while the retention trigger may DELETE only with transaction-local `app.draft_retention_prune='on'` at `pg_trigger_depth() >= 2`; `service_role` behavior unchanged.
  - New atomic RPC `save_store_draft_version(p_project_id uuid, p_manifest jsonb, p_manifest_version text default null, p_version_label text default null, p_wizard_session_id uuid default null, p_expected_version integer default null) returns jsonb`: authenticated user ownership checks, per-owner transactional advisory lock (`pg_advisory_xact_lock`), project/store row locks, fail-closed on multiple storefronts, reuses the owner's single storefront (never creates a second one for a new session/project), provisions the first storefront only for eligible project statuses, optimistic concurrency via `p_expected_version` (`DRAFT_VERSION_CONFLICT`), monotonic `version_number = greatest(theme_config_version, max(version_number)) + 1`, `created_at = clock_timestamp()` captured after locks, `approval_ref` always null, updates `stores.theme_config` / `theme_config_version` / `theme_updated_at` atomically, returns metadata including `retained_versions`, `retention_limit`, `saved_at`.
  - Retention index `idx_store_draft_versions_retention (store_id, created_at desc, version_number desc nulls last)`.
  - Grants: helper/trigger functions revoked from `public`/`anon`/`authenticated`; `save_store_draft_version` revoked from `public`/`anon`, granted to `authenticated` and `service_role`.
- **Affected tables/objects:** `stores` (updated by RPC), `store_draft_versions` (inserted/pruned via trigger/RPC), functions `store_draft_retention_limit`, `store_theme_colors_valid`, `store_theme_contrast_valid`, `store_draft_manifest_dialect`, `prevent_store_draft_version_mutation` (replaced), `prune_store_draft_versions`, `save_store_draft_version`; trigger `trg_store_draft_versions_retention`; index `idx_store_draft_versions_retention`.
- **Data risks:** migration itself deletes nothing. RPC only prunes rows older than the retention limit **on stores that receive a new save** (newest kept). The existing production draft row (`13d54560…`, compiler v1.0, on Store A) is untouched by migration; if Store A is removed under the approved duplicate resolution, its draft row cascades with it. `stores.theme_config` is only changed for the authenticated owner when they explicitly call the RPC. Existing app write paths (`saveThemeConfiguration`, storefront-wizard compile route) are unchanged and keep working; they bypass the RPC's validation/optimistic concurrency but still trigger retention pruning on insert.
- **Preflight query:** preflight 2.1 (draft objects absent before), 3.1 (duplicates must be 0), 4.1–4.6 (draft compatibility, retention excess, `approval_ref`, wizard alignment); master 0.2, 0.3, 0.4, 0.5.
- **Expected result:** transaction succeeds; helper functions revoked; `save_store_draft_version` executable by `authenticated` only; trigger enabled; default retention limit `store_draft_retention_limit()` returns 3; post-verification section 6 and 7 pass.

---

## 7. How to verify successful execution

1. **Master Section 6** (read-only) returns:
   - Object presence: B1–B4 and draft objects present (`true`), including review-correction objects (`project_feasibility_report_counters`, `uq_project_feasibility_runs_project_version`, `fail_aggregation_snapshot`, snapshot lifecycle trigger, report version trigger, attempt linkage trigger); base objects unchanged.
   - One-storefront uniqueness: `stores` owners with count > 1 → 0 rows.
   - Draft retention trigger enabled (`tgenabled = 'O'`), `store_draft_retention_limit() = 3`.
   - RPC privileges: `anon = false`, `authenticated = true` for `save_store_draft_version`, `submit_project_for_feasibility`, `confirm_project_for_feasibility`, `activate_aggregation_snapshot`, `fail_aggregation_snapshot`, `create_feasibility_attempt`, `confirm_feasibility_attempt`; helper functions (`enforce_aggregation_snapshot_lifecycle`, `assign_project_feasibility_report_version`, `enforce_attempt_project_linkage`) not executable by `authenticated`.
2. **Run `supabase/manual/SUPABASE_POST_MIGRATION_VERIFICATION.sql`** in SQL Editor. It is read-only and finishes with section 10 **FINAL PASS/FAIL SUMMARY**. Expected: **all rows PASS** (31 checks):
   - `b1_preliminary_table`, `b1_rpcs`
   - `b2_unique_index`, `b2_no_duplicate_owners`, `b2_guard_trigger`
   - `b3_snapshot_table`, `b3_activate_rpc`, `b3_fail_rpc`, `b3_no_snapshot_update_policy`, `b3_snapshot_lifecycle_triggers`, `b3_report_version_index`, `b3_report_version_default_removed`, `b3_report_version_trigger`, `b3_report_counter_table`, `b3_no_duplicate_report_versions`, `b3_report_counters_not_behind`, `b3_single_active_snapshot`
   - `b4_attempts_table`, `b4_rpcs`, `b4_unique_project_attempt_number`, `b4_immutable_trigger`, `b4_attempt_linkage_trigger`, `b4_artefact_linkage_triggers`, `b4_fx_provenance_validation`
   - `draft_save_rpc`, `draft_retention_trigger`, `draft_default_retention_3`, `draft_save_rpc_anon_denied`, `draft_save_rpc_authenticated_allowed`, `draft_validator_rejects_invalid_and_empty`
   - `all_required_fks_present` (section 8 required foreign keys, including corrected `feasibility_attempts.feasibility_report_id → project_feasibility_runs`)
   - Also review the BR-01 RLS/authorization summary in section 9 (forced RLS + policy/privilege rows) and the expected-empty sections: 3.2 duplicates (0 rows), 3.3 stores linked to draft/preliminary projects (0 rows), 3.5 cross-owner/multi-store-per-project (0 rows), 4.4 expired/active overview (informational), 4.6 orphan snapshot/attempt links (0 rows), 7.1 uniqueness (0 rows), 7.2 latest-draft alignment (0 rows; each store's newest valid draft `manifest` equals its `theme_config` where applicable), 7.4 retention excess (0 rows; no rows beyond limit before pruning), 7.5 duplicate version numbers (0 rows), 8 missing FKs (0 rows).
   - Informational sections: 7.3 stores with no draft row (Store B currently expected until first RPC/app save), 7.6 dialect inventory (both dialects preserved; never merge/transfer).
3. **REST/OpenAPI probe** (read-only, after `NOTIFY pgrst` reload; a few seconds):
   - `GET {SUPABASE_URL}/rest/v1/` with service-role key → HTTP 200; new paths `aggregation_snapshots`, `feasibility_attempts`; new RPC paths `activate_aggregation_snapshot`, `fail_aggregation_snapshot`, `create_feasibility_attempt`, `confirm_feasibility_attempt`, `save_store_draft_version`.
   - Re-run the read-only status script used earlier (`tmp/supabase_audit/reverify_status.mjs`) or equivalent REST checks; expect B1/B2/B3/B4/draft objects observed.
4. **Optional behavior self-test — STAGING ONLY.** The commented block at the end of `SUPABASE_POST_MIGRATION_VERIFICATION.sql` exercises RLS, the one-storefront rule, latest-draft behavior, retention pruning, invalid manifest preservation, optimistic concurrency, and the dialect validator by inserting/rolling back test rows. **Never run it on production.** Local isolated PostgreSQL validation already passed: 36/36 migrations, 199/199 B1–B4/RLS/review-correction/concurrency checks, 53/53 static contract tests, 46/46 draft-retention checks, master sections 0–6 + idempotent rerun, manual preflight/verification SQL 3/3.
5. **Record evidence**: save the preflight outputs (before) and post-verification summary (after) with timestamps and the approved duplicate-resolution decision.

---

## 8. Recovery instructions

**General rule:** every production-changing section is idempotent or wrapped in a transaction. If a section raises an error, PostgreSQL rolls back that section's transaction (or leaves the pre-transaction state for the enum statement); **fix the cause first** (usually duplicate data, missing base schema, or failed preflight) and re-run only that section. **Never proceed to the next section after a failure.** Never drop existing tables, delete reports/snapshots, or disable RLS to make a migration pass.

| Situation | What happens | Recovery |
| --- | --- | --- |
| Section 1 (B1) re-run on production | Should be skipped; if re-run, statements are `if not exists` / `create or replace` and enum addition is `IF NOT EXISTS` | Safe to re-run; no destructive statements. Verify objects via post-verification section 2. |
| Section 2 (B2) fails with `Cannot create unique index uq_stores_owner_id_one_storefront: N owner(s) have multiple storefronts...` | Whole transaction rolled back; no index, no trigger, nothing deleted | Stop. Run preflight 3.2, get explicit approval for duplicate resolution (guide section 4), resolve, confirm preflight 3.1 returns 0 rows, re-run Section 2. |
| Section 2 fails due to a store linked to draft/preliminary project or another constraint | Transaction rolled back | Inspect preflight 3.4; do not modify data without approval. |
| Section 3 (B3) fails | Transaction rolled back; no partial objects | Read error; fix (e.g., unexpected pre-existing object/column or missing base table); re-run Section 3. |
| Section 4 (B4) fails mid-way (backfill/constraint) | Transaction rolled back; `feasibility_attempts` and `attempt_id` changes not applied | Identify the offending existing row from error detail; do not delete existing reports/snapshots; fix or report; re-run Section 4. |
| Section 5 (draft phase) fails | Transaction rolled back; no functions/trigger/index replaced | Read error; confirm base tables/columns from preflight 1.2; re-run Section 5. |
| Need to revert Section 5 only | No data was deleted by the migration | Use the commented manual rollback in the migration file / master Section 7 (drops the new RPC, trigger, retention function, helper functions, index; restores the original `prevent_store_draft_version_mutation()` body from `20261126160000_module7_theme_configurator.sql`). Only with explicit approval. |
| Need to revert B2/B3/B4 | No existing reports/snapshots deleted by these migrations; B4 backfill inserted attempt rows | Manual rollback statements are provided in commented form in master Section 7 / migration files; never drop tables or delete backfilled/audit rows without explicit approval and backup. |
| Any unexpected production data damage | — | Restore from the pre-migration Supabase backup; do not attempt compensating deletes. |

**Rollback notes:**
- Master Section 7 (lines 3290–3313) contains commented recovery guidance only; do not run without approval.
- B2 rollback (if ever approved): drop trigger `trg_stores_provisioning_eligibility`, function `enforce_store_provisioning_eligibility()`, index `uq_stores_owner_id_one_storefront`.
- B3/B4 rollback is non-trivial because of backfilled `attempt_id` references and added columns; prefer fixing forward. Dropping `aggregation_snapshots`/`feasibility_attempts` would lose audit history and requires explicit approval.
- Draft phase rollback: see comments at the end of `20261223000000_module7_storefront_draft_retention.sql`.

---

## 9. Troubleshooting (expected error messages)

| Error message (SQLSTATE) | Source | Meaning / action |
| --- | --- | --- |
| `Cannot create unique index uq_stores_owner_id_one_storefront: N owner(s) have multiple storefronts...` | B2 preflight (`P0001`) | Duplicate owner exists. Stop; resolve via approved duplicate resolution; re-run Section 2. |
| `theme history snapshots are append-only` | `prevent_store_draft_version_mutation` | Direct UPDATE/DELETE on `store_draft_versions` (or spoofed retention GUC at top level). Use `save_store_draft_version`; retention pruning only works via the trigger. |
| `Authentication required: no authenticated session` (`28000`) | `save_store_draft_version`, B4 RPCs | Call with an authenticated JWT (`auth.uid()` present). |
| `Project id is required` / `Expected version must be zero or greater` (`22023`) | `save_store_draft_version` | Pass a valid project UUID and `p_expected_version >= 0` or null. |
| `Invalid storefront draft manifest: the previous valid draft was preserved` (`23514`) | `save_store_draft_version` | Manifest doesn't match either approved dialect (`theme.v1` or compiler `v1.0`) or fails structural checks; previous draft untouched. |
| `manifest_version "..." does not match manifest dialect "..."` (`22023`) | `save_store_draft_version` | Pass `p_manifest_version` consistent with dialect (expected `theme.v1` or `v1.0` for compiler manifest) or null to infer. |
| `DRAFT_VERSION_CONFLICT: ...` (`P0001`) | `save_store_draft_version` optimistic check | `p_expected_version` differs from current `theme_config_version`; reload latest store and retry. Earlier valid draft preserved. |
| `Forbidden: you do not own this project` (`42501`) / `Project not found` (`P0002`) | `save_store_draft_version` | Project ownership/RLS violation. |
| `Wizard session not found for this owner and project` (`P0002`) | `save_store_draft_version` | `p_wizard_session_id` must belong to same owner and project (or be null). |
| `Multiple storefronts exist for this owner; manual resolution is required before saving a draft` (`P0001`) | `save_store_draft_version` fail-closed | Duplicate owner still present; resolve before RPC use. |
| `This owner already has a storefront for another project; one storefront per entrepreneur (BR-03) - edit the existing storefront instead` (`P0001`) | `save_store_draft_version` | Editing/creating for a second project would create a second storefront; reuse the existing storefront. |
| `Storefront cannot be provisioned for a draft or preliminary project` (`P0001`) | `save_store_draft_version` / B2 trigger | Project must be `submitted`, `analyzing`, `completed` or `failed` before first storefront provisioning (BR-04 gate). |
| `This owner already has a storefront; one storefront per entrepreneur (BR-03)` (`P0001`), `Unable to allocate a unique storefront slug` (`P0001`), `Unable to provision the storefront` (`P0001`) | `save_store_draft_version` provisioning loop | Concurrent provisioning race or slug collision; re-run with refreshed state; fail-closed, no partial second storefront. |
| `Feasibility attempt identity and input snapshot are immutable` / `Failed feasibility attempts are immutable; create a new attempt to retry` (`P0001`) | B4 attempts immutability trigger | Create a new attempt instead of mutating identity/input of an existing one. |
| `A preliminary feasibility assessment must be generated before confirmation` / `No valid preliminary assessment is linked to this attempt` (`P0001`) | `confirm_feasibility_attempt` | Complete a valid preliminary assessment first (BR-04). |
| `Only staged snapshots can be activated (current status: ...)` (`P0001`) / `Only staged snapshots can be marked failed (current status: ...)` (`P0001`) / `Snapshot failed validation and cannot be activated` (`P0001`) | `activate_aggregation_snapshot`, `fail_aggregation_snapshot` | Activate/fail only staged snapshots; snapshots with failure evidence are inserted as `failed` and cannot be activated. Direct UPDATE on `aggregation_snapshots` affects 0 rows (no UPDATE policy). |
| `Aggregation snapshots must be inserted as staged or failed (received status: ...)` (`23514`) / `Invalid aggregation snapshot lifecycle transition: ...` (`P0001`) / `Aggregation snapshot identity, scope and payload are immutable` (`P0001`) | snapshot insert guard / lifecycle trigger | Insert snapshots as `staged` (or `failed`) and use the RPCs for lifecycle transitions; payload/scope fields cannot be edited after insert. |
| `Validated exchange-rate data is required to convert USD budgets to PKR ...` / `Validated exchange-rate provenance is required ...` / `Validated exchange-rate timestamp is required ...` (`22023`) | `create_feasibility_attempt` | Project carries USD budget but `projects.exchange_rate` is null/non-positive, `exchange_rate_source` is missing/placeholder `Canonical PKR`, or `exchange_rate_timestamp` is null. Populate validated provenance first; no hard-coded conversion rate is used. Client `budget_pkr` is ignored. |
| `A positive budget amount is required to create a feasibility attempt` (`22023`) | `create_feasibility_attempt` | Provide a positive budget amount. |
| `Feasibility attempt owner must own the linked project` (`42501`) / `attempt_id must reference an existing feasibility attempt` (`23503`) / `... must belong to the same project as ...` (`23514`) | attempt linkage triggers | Link only artefacts/attempts with matching owner and project; attempts and artefacts cannot cross projects. |
| `permission denied for table project_feasibility_report_counters` (`42501`) | internal report counter table | Expected for API roles; counters are maintained only by the SECURITY DEFINER version trigger. |
| `Feasibility report identity, version and provenance links are immutable` (`P0001`) | report immutability trigger | `report_version` is server-assigned and immutable; insert a new report version instead of updating provenance/version fields. |
| `permission denied for function ...` | Helper/trigger functions | Helpers (`store_draft_retention_limit`, dialect/theme validators, `prune_store_draft_versions`, `enforce_aggregation_snapshot_*`, `assign_project_feasibility_report_version`, `enforce_attempt_project_linkage`, `enforce_feasibility_attempt_linkage`) are intentionally not executable by `anon`/`authenticated`; call only the granted RPCs. |
| REST returns `PGRST202` / missing function/table after migration | PostgREST schema cache | Wait a few seconds for `NOTIFY pgrst, 'reload schema'`; retry. |

---

## 10. What this task did and did not do

- **Did:** produced the audit, migration files, consolidated master SQL, read-only production preflight, post-migration verification SQL, and this guide; corrected the SQL review findings (B3 snapshot direct-update removal with controlled lifecycle RPCs/triggers; B4 removal of hard-coded 278 USD/PKR conversion in favour of validated provenance-backed exchange-rate data; B4 concurrency-safe per-project report versioning replacing default-1; FK/RLS/privilege/transaction/idempotency review fixes); validated everything against an isolated local PostgreSQL cluster built from all migrations (never connected to production for writes).
- **Did not:** execute any production-changing SQL; apply migrations; delete/merge/reassign/overwrite production records or either duplicate storefront; modify application code (frontend/React, Next.js pages/API routes, Python ML/service/model files, auth logic, UI/business logic); modify `ml-service/data/active_model.json` or ML governance/eligibility; register/activate the experimental ML model; change Git branches/commits/deployment configuration; push, merge or deploy.
- **Production phase status preserved:** B1 remains marked **already applied on production**; B2 remains **blocked** pending explicit human resolution of the duplicate storefront; B3, B4 and storefront draft management remain pending until approved and applied manually.
- **Still requires human action on production:** (1) explicit approval + backup; (2) preflight review (including 2.1.1 FX provenance readiness); (3) duplicate storefront resolution decision (Option A recommended) with approval; (4) manual execution of Sections 2, 3, 4, 5 in order (Section 1 already applied); (5) post-migration verification returning all 31 PASS; (6) record evidence and update phase status only after verified PASS.

# Supabase Master SQL Review Corrections — Change Report

- Date: 2026-12-23
- Repository: `AI-E-Commerce-Advisor-Auto-Store-Generator`
- Target SQL under review: `supabase/manual/SUPABASE_COMPLETE_MASTER_IMPLEMENTATION.sql` (generated deterministically from `supabase/migrations/*` by `tmp/supabase_audit/build_master_sql.mjs`)
- Scope: database/SQL only (migrations, master SQL, preflight/post-verification SQL, local isolated test harness, audit docs).
- Authorization honored: **no migration was applied to production, no production SQL was executed, no production row was created/updated/deleted/merged/reassigned, no application code or ML governance file was modified, no Git commit/push/merge or deployment was performed.**

---

## 1. Review findings corrected

### 1.1 B3 — remove unrestricted direct owner UPDATE on `aggregation_snapshots`

**Finding:** the B3 migration granted owners a direct `FOR UPDATE`/`FOR ALL` RLS policy on `aggregation_snapshots`, allowing arbitrary status/failure field edits outside the controlled lifecycle RPC.

**Correction (in `supabase/migrations/20261222000200_phase_b3_snapshots_versioned_reports.sql`, embedded verbatim in master Section 3):**

- Removed the owner UPDATE policy (`drop policy if exists aggregation_snapshots_update`); the table now has **only SELECT and INSERT policies** (no UPDATE, no DELETE) with forced RLS.
- Direct owner `UPDATE` now affects **0 rows** (verified on isolated PostgreSQL).
- Added a **BEFORE INSERT guard trigger** `trg_aggregation_snapshots_insert_guard` (`enforce_aggregation_snapshot_insert()`):
  - rejects inserting directly as `active` (must be `staged` or `failed`);
  - normalizes a `staged` row that carries failure evidence (`failure_reason` / `failed_at`) into `failed` with a default failure reason and timestamp, so legacy direct-failure paths cannot leave an activatable broken staged row.
- Added a **BEFORE UPDATE lifecycle trigger** `trg_aggregation_snapshots_lifecycle` (`enforce_aggregation_snapshot_lifecycle()`):
  - identity/scope/payload columns immutable;
  - only controlled transitions allowed: `staged → active`, `staged → failed`, `active → superseded`;
  - same-status updates and any other transition are rejected, including for elevated/`service_role` contexts (backstop even if RLS is bypassed).
- `activate_aggregation_snapshot(uuid, integer)` retains validation (`staged` only, `validation_status in ('valid','partial')`, rejects `failure_reason`/`failed_at` present) and now locks the project row `FOR UPDATE` to serialize concurrent transitions.
- Added `fail_aggregation_snapshot(p_snapshot_id uuid, p_failure_reason text default null)` (SECURITY DEFINER, `search_path = public, pg_temp`, owner check via `can_access_project`, project `FOR UPDATE` lock, idempotent for already-`failed` snapshots, `staged`-only transition, default reason `'Aggregation snapshot failed validation'`, preserves normalized reason when called with null).
- Granted execute on both RPCs to `authenticated` and `service_role` only; revoked execute on trigger/helper functions from `public`, `anon`, `authenticated`.

### 1.2 B4 — remove hard-coded USD/PKR conversion rate 278

**Finding:** `create_feasibility_attempt` multiplied USD budgets by a hard-coded `278`, with no provenance validation.

**Correction (in `supabase/migrations/20261222000300_phase_b4_feasibility_attempts.sql`, embedded verbatim in master Section 4):**

- Removed both `* 278` occurrences; **no `278` literal remains** in the B4 migration, master SQL or `create_feasibility_attempt` function definition (only the pre-existing base migration `20261127040000_batch1_project_currency_provenance_sync.sql` retains its documented legacy backfill constant, untouched).
- `create_feasibility_attempt` now reads project FX provenance from `projects.exchange_rate`, `projects.exchange_rate_source`, `projects.exchange_rate_timestamp`:
  - `USD`: requires `exchange_rate > 0`, non-empty `exchange_rate_source` that is not the placeholder `Canonical PKR` (case-insensitive), and non-null `exchange_rate_timestamp`; otherwise raises SQLSTATE `22023` with an explicit message (`Validated exchange-rate data/provenance/timestamp is required to convert USD budgets to PKR ...`).
  - `PKR`: identity conversion (`{conversion:'identity', exchange_rate:1}`).
  - Valid conversion: `budget_pkr = round(budget_amount * exchange_rate)::bigint`.
  - Client-supplied `budget_pkr` is ignored; basis is recorded as `budget_pkr_basis` in both `inputs` and `provenance` (source/target currency, rate, source, timestamp, converted_at).
  - Rejects non-positive budget amounts and unsupported currencies (`22023`).
- Preflight script `supabase/manual/SUPABASE_PRODUCTION_PREFLIGHT.sql`:
  - fixed required `projects` columns (`budget_currency` instead of non-existent `currency`; added `exchange_rate`, `exchange_rate_source`, `exchange_rate_timestamp`);
  - added read-only section **2.1.1** reporting USD projects with missing/invalid FX provenance before B4.

### 1.3 B4 — concurrency-safe per-project report version assignment (no default 1)

**Finding:** `project_feasibility_runs.report_version` defaulted to `1`; concurrent or repeated reports collided on version 1.

**Correction (in B3 migration, embedded in master Section 3):**

- `report_version` column: `integer not null default 1 check (report_version >= 1)` is added for backward-safe migration, then **`alter column report_version drop default`** removes the default so clients cannot rely on/insert version 1 implicitly.
- Internal counter table `public.project_feasibility_report_counters (project_id uuid primary key references projects on delete cascade, last_version integer not null ...)`:
  - RLS enabled, **zero policies**, privileges revoked from `public`/`anon`/`authenticated`; SELECT granted to `service_role`;
  - idempotently backfilled from existing `max(report_version)` using `greatest`.
- **BEFORE INSERT trigger** `trg_project_feasibility_runs_version` (`assign_project_feasibility_report_version()`, SECURITY DEFINER, pinned search path):
  - validates cross-project links (`aggregation_snapshot_id` must belong to the report's project) before any version is consumed;
  - overrides any client-supplied `report_version` (tested with 99 → 1);
  - atomically assigns and increments per project with `insert ... on conflict (project_id) do update set last_version = c.last_version + 1 returning c.last_version` — concurrency-safe under parallel inserts (tested on two connections: versions 1 and 2, counter 2);
  - legacy duplicate `(project_id, report_version)` rows are renumbered **non-destructively** (deterministic `created_at, id` order; no rows deleted, merged or reassigned to another project) before the unique index is created.
- Unique index `uq_project_feasibility_runs_project_version (project_id, report_version)` as a safety net.
- `project_feasibility_runs` RLS replaced with **SELECT + INSERT only** (`feasibility_runs_select`, `feasibility_runs_insert`); `feasibility_runs_access` `FOR ALL` policy dropped.
- Immutability trigger `trg_project_feasibility_runs_immutable` (`enforce_project_feasibility_run_immutability()`) prevents later changes to identity, version and provenance-link columns.
- Helper functions (`enforce_aggregation_snapshot_insert`, `enforce_aggregation_snapshot_lifecycle`, `assign_project_feasibility_report_version`, `enforce_project_feasibility_run_immutability`) revoked from `public`/`anon`/`authenticated`.

### 1.4 B4 — remaining linkage/RLS hardening

- Added attempt linkage trigger `trg_feasibility_attempts_linkage` (`enforce_feasibility_attempt_linkage()`, SECURITY DEFINER): attempt owner must own the linked project; linked artefacts must belong to the same project; legacy report must share the same owner.
- Added **reverse artefact linkage** trigger function `enforce_attempt_project_linkage()` (generic `to_jsonb(new)` check) and idempotently created triggers on all 7 artefact tables (`preliminary_assessments`, `aggregation_snapshots`, `project_collection_runs`, `project_processing_runs`, `project_feasibility_runs`, `project_advisory_reports`, `feasibility_reports`): an artefact's `attempt_id` must exist and belong to the same project (and owner, where the row carries `owner_id`).
- Direct `feasibility_attempts` INSERT policy tightened to **draft-only** (`status = 'draft'`, `attempt_number >= 1`, owner owns project); UPDATE policy retained only for controlled lifecycle/link transitions constrained by immutability and linkage triggers; no DELETE policy.
- Revoked execute on both linkage trigger functions from `public`/`anon`/`authenticated`.

### 1.5 General SQL review — FKs, RLS, privileges, transactions, dependencies, idempotency

- **Foreign keys:** verified the full required FK set in `SUPABASE_POST_MIGRATION_VERIFICATION.sql` section 8 and section 10 (`all_required_fks_present`, 27 required FK tuples). Fixed a verification-script defect where `feasibility_attempts.feasibility_report_id` was checked against `feasibility_reports`; it correctly references `project_feasibility_runs` (the B4 migration itself already had the correct FK).
- **RLS:** confirmed forced RLS on all new business tables; verified policy sets per table (snapshots SELECT+INSERT, feasibility runs SELECT+INSERT, attempts SELECT+INSERT+UPDATE, draft retention tables unchanged, internal counter table zero policies); confirmed append-only history and no DELETE policies on new/history tables.
- **Function privileges:** verified `anon` denied / `authenticated` granted on `activate_aggregation_snapshot`, `fail_aggregation_snapshot`, `create_feasibility_attempt`, `confirm_feasibility_attempt`, `submit_project_for_feasibility`, `confirm_project_for_feasibility`; verified all trigger/helper functions are not executable by `anon`/`authenticated`; `service_role` as configured.
- **Transaction boundaries:** master Section 3 (B3) and Section 4 (B4) remain wrapped in `begin; ... commit;`; Section 2 (B2) and Section 5 (draft phase) keep their own transactions; Section 1 (B1) unchanged (already applied on production); sections 0/6/7 are read-only/commented.
- **Migration dependencies:** B4 depends on B1 (`preliminary_assessments.attempt_id` etc.) and B3 (`aggregation_snapshots.attempt_id` etc.) and base `20261127040000` (`projects.exchange_rate*`); preflight now explicitly requires those base columns. B2 is schema-independent of B1 but remains a hard gate. Storefront draft migration depends only on base tables and defensively fails closed if duplicates exist. Ordering in the master is unchanged: B1 → B2 → B3 → B4 → draft.
- **Idempotency:** master sections 1–5 were re-executed on the same isolated database without error (re-run PASS); trigger creation uses `drop trigger if exists` / idempotent DO blocks; policy replacement uses `drop policy if exists`; backfill skips projects that already have attempts; counter backfill uses `greatest`; report duplicate renumbering is a no-op when no duplicates exist; grants/revokes are repeatable.

---

## 2. Files changed

| File | Change |
| --- | --- |
| `supabase/migrations/20261222000200_phase_b3_snapshots_versioned_reports.sql` | Removed snapshot UPDATE policy; added insert guard and lifecycle triggers and `fail_aggregation_snapshot`; added report counter table, version trigger, unique index, default removal, non-destructive legacy renumbering, report immutability trigger, SELECT+INSERT report policies, helper revokes, rollback notes. |
| `supabase/migrations/20261222000300_phase_b4_feasibility_attempts.sql` | Replaced hard-coded 278 FX conversion with validated provenance-backed project FX metadata and `budget_pkr_basis`; added attempt linkage trigger, reverse artefact linkage function + 7 triggers, draft-only insert policy, helper revokes, header/rollback notes. |
| `tmp/supabase_audit/build_master_sql.mjs` | Updated section banners, preflight/verification/rollback text and object/privilege checks; regenerated the master SQL. |
| `supabase/manual/SUPABASE_COMPLETE_MASTER_IMPLEMENTATION.sql` | Regenerated deterministically from the corrected migrations: **3313 lines, 143,412 bytes**; contains no `278` literal. |
| `supabase/manual/SUPABASE_POST_MIGRATION_VERIFICATION.sql` | Added checks for new objects/policies/triggers/privileges/versioning/FX provenance/linkage; fixed `feasibility_report_id` FK target and expanded FK checks; added snapshot UPDATE-policy absence check. |
| `supabase/manual/SUPABASE_PRODUCTION_PREFLIGHT.sql` | Fixed required `projects` columns (`budget_currency`, FX columns); added review-correction object flags and read-only FX provenance readiness query 2.1.1. |
| `tmp/supabase_audit/verify_migrations.mjs` | Extended schema and behavioral tests for all review corrections (199 checks). |
| `tmp/supabase_audit/test_master_sql.mjs` | Expanded final object check to include new correction objects/triggers. |
| `docs/audit/SUPABASE_COMPLETE_DATABASE_AUDIT.md` | Updated architecture descriptions, FK/constraint details, evidence counts and review-correction note. |
| `docs/audit/SUPABASE_DATABASE_IMPLEMENTATION_GUIDE.md` | Updated master line ranges, B3/B4 section details, verification checklist (31 checks), troubleshooting entries and execution restrictions. |
| `docs/audit/SUPABASE_SQL_REVIEW_CORRECTIONS.md` | This change report. |

Not modified: application code (Next.js/frontend, Python ML service), `ml-service/data/active_model.json`, Git branches/commits/remote, deployment configuration, existing production data.

---

## 3. Production data preservation

- No production database connection was made for writes; no production SQL was executed.
- Neither duplicate storefront (Store A `f2dfca9f-b4b6-459e-8cb3-f9e643feeea7`, Store B `8fe623ea-ef3d-4d81-bdd9-406a81723140`) nor the duplicate owner `427bf0c7-6f58-4f22-ab35-a04652f4be75` was deleted, merged, reassigned or overwritten.
- The B3 legacy duplicate report-version renumbering only touches rows that conflict on `(project_id, report_version)`; production currently has 0 `project_feasibility_runs` rows, so nothing is renumbered there. No rows are deleted or merged anywhere in the migrations.
- B4 backfill is additive (inserts attempts only for projects lacking one, links via new nullable columns); existing rows are preserved.

---

## 4. Isolated PostgreSQL test results

Environment: embedded PostgreSQL 17.12 on `127.0.0.1:55432` via `tmp/supabase_audit/local-pg.mjs` with Supabase-compatible roles (`anon`, `authenticated`, `service_role`) and `auth`/`storage` shims. Never connected to production.

| Test | Command | Result |
| --- | --- | --- |
| Static B3/B4 migration and contract tests | `node --test tests/phase-b3-snapshots-versioned-reports.test.mjs tests/phase-b4-feasibility-attempts.test.mjs` | **53/53 passed** |
| Apply all 36 migrations to fresh isolated DB | `node tmp/supabase_audit/run_migrations.mjs` | **36/36 OK** |
| Schema/RLS/RPC/review-correction/concurrency suite | `node tmp/supabase_audit/verify_migrations.mjs` | **199/199 passed, 0 failed** |
| Master SQL sections 0–6 on fresh base-only DB + idempotent re-run of sections 1–5 + final object check | `node tmp/supabase_audit/test_master_sql.mjs` | **All sections PASS; re-run PASS; 14/14 final object checks true** |
| Preflight (base+B1 and fully migrated) + post-migration verification SQL | `node tmp/supabase_audit/test_manual_sql.mjs` | **3/3 PASS** |
| Storefront draft-retention behavior suite (unchanged migration) | `node tmp/supabase_audit/verify_draft_retention.mjs` | **46/46 passed, 0 failed** |

Key behaviors proven on isolated PostgreSQL:

- B3: owner direct UPDATE on `aggregation_snapshots` affects 0 rows and does not change status; superuser payload tamper and `active → failed` transition rejected by trigger; direct `active` insert rejected; staged row with failure evidence normalized to `failed` and not activatable; `fail_aggregation_snapshot` staged→failed, idempotent, rejects active, preserves normalized reason.
- B3: `report_version` assigned 1 then 2 (client-supplied 99 overridden), unique per project, counter = 2, immutable once assigned; cross-project snapshot link rejected before counter increment; concurrent inserts on two connections produce versions `1, 2` with counter 2; `authenticated` cannot read counter table.
- B4: USD 100 × project rate 281.75 = 28175 PKR; client `budget_pkr` 999999 ignored; `budget_pkr_basis` stored in inputs/provenance; explicit `22023` rejection for null rate, zero rate, placeholder `Canonical PKR` source, null source, null timestamp; PKR identity conversion 1234.4 → 1234; non-positive budget rejected; direct attempt INSERT non-draft rejected by RLS while draft allowed; attempt↔artefact linkage rejected across projects/owners in both directions; no `278` literal in `create_feasibility_attempt` definition.
- Master SQL: Section 0–6 apply cleanly in order on a fresh base-only database; Sections 1–5 re-run idempotently; all 14 final object checks `true`.

---

## 5. Production phase status (unchanged)

| Phase | Status |
| --- | --- |
| **B1** Preliminary assessment + confirmation gate | **Already applied on production** (unchanged; still skipped on production) |
| **B2** One storefront per entrepreneur | **Blocked** pending explicit human resolution of duplicate owner `427bf0c7-6f58-4f22-ab35-a04652f4be75` (Store A / Store B); not applied |
| **B3** Aggregation snapshots / versioned reports | Pending; corrected SQL ready for manual execution after B2 approval |
| **B4** Feasibility attempts / report history | Pending; corrected SQL ready for manual execution after B2 approval |
| **Storefront draft management** | Pending; unchanged |

No production execution, migration application, Git push, merge or deployment was performed as part of these corrections.

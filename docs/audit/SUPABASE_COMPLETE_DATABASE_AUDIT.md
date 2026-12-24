# Supabase Complete Database Audit (B1–B4 + Storefront Draft Rules)

- Audit date: 2026-12-23
- Repository: `AI-E-Commerce-Advisor-Auto-Store-Generator`
- Production Supabase project (read-only inspection only): `rspoyvqyzynqhiyjajbu` (`https://rspoyvqyzynqhiyjajbu.supabase.co`)
- Scope: database/SQL architecture, migrations, RLS, RPCs, indexes, triggers, phase alignment with BR-01 to BR-07 and phases B1, B2, B3, B4 plus storefront draft management (BR-03 / BR-03A).
- Authorization honored: **no production-changing SQL was executed, no production row was created/updated/deleted, no application code was modified, no ML model/governance file was changed, no commit/push/merge/deploy was performed.**
- Evidence files (local, not production):
  - `tmp/supabase_audit/reverify_status.out.txt` — read-only REST/OpenAPI re-verification (2026-12-23T03:16:58Z)
  - `tmp/supabase_audit/migration_run_supabase_local.json` — isolated local apply of all 36 migration files
  - `tmp/supabase_audit/verify_draft_retention.out.txt` — 46/46 draft-retention checks on isolated PostgreSQL
  - `tmp/supabase_audit/verify_migrations.out.txt` — 199/199 B1–B4 / RLS / review-correction / concurrency checks
  - `tmp/supabase_audit/master_sql_validation.json` — master SQL sections 0–6 + idempotent re-run validation + expanded final object check
  - `tmp/supabase_audit/manual_sql_validation.json` and `post_verification_results.json` — manual preflight/post-verification SQL validation
  - `tests/phase-b3-snapshots-versioned-reports.test.mjs`, `tests/phase-b4-feasibility-attempts.test.mjs` — 53/53 static migration/application-contract tests
  - `docs/audit/SUPABASE_SQL_REVIEW_CORRECTIONS.md` — change report for the SQL review corrections (B3 update policy, B4 FX provenance, B4 report versioning, FK/RLS/privilege review)

---

## 1. Existing Database Architecture (from repository migrations)

### 1.1 Migration inventory (36 files)

`supabase/migrations/` contains **31 pre-existing base migrations** (2026-10-04 → 2026-11-27) plus **4 phase migrations** (B1–B4, 2026-12-22) and **1 new storefront draft migration** added by this task (2026-12-23).

| Group | Files | Core objects |
| --- | --- | --- |
| Module 1 — Auth/RBAC | `20261004000000_module1_auth_rbac_schema.sql` + hardening `20261123010000`, `20261123020000` | `profiles`, `stores` (base), `feasibility_reports`, `rent_cache`, `ai_call_log`; `is_admin()`, `can_access_project()`, `set_updated_at()`, auth user trigger, forced RLS |
| Module 2 — Projects/Wizard | `20261006000000_module2_projects_wizard_schema.sql` + `20261119010000` (PKR default), `20261124020000` (district), `20261127040000` (currency/provenance) | `projects` (status enum: `draft`, `preliminary_ready`, `submitted`, `analyzing`, `completed`, `failed`), project owner policies |
| Module 3 — Data collection | `20261006010000`, `20261125010000`, `20261125120000`, `20261125010000` smart aggregation | `project_collection_runs`, `project_competitors`, `project_market_observations`, `regional_market_statistics`, `claim_collection_run` RPC, provenance hardening |
| Module 4 — Feature processing | `20261006020000`, `20261125130000` | `project_features`, `project_processing_runs`, `project_cost_estimates`, `project_demand_trends` |
| Module 5 — Feasibility | `20261006030000`, `20261119000000` | `project_feasibility_runs`, `feasibility_reports` linkage, `model_registry` admin policy |
| Module 6 — Strategic advisory | `20261006040000`, `20261126150000` | `project_advisory_reports` |
| Module 7 — Storefront configurator / theme | `20261006050000_module7_storefront_configurator_schema.sql`, `20261126160000_module7_theme_configurator.sql` | `store_wizard_sessions`, `store_draft_versions`; `stores.project_id`, `theme_config_version`, `theme_updated_at`, `store_draft_versions.version_number`; `uq_store_draft_versions_store_version`; `enforce_store_project_owner()`; append-only guard `prevent_store_draft_version_mutation()` + `trg_store_draft_versions_immutable` |
| Module 8 — Store management / publication | `20261006060000`, `20261127000000` (publication/domain lifecycle), `20261127010000`, `20261127020000` (order RPCs), `20261127030000` | `products`, `orders`, `order_items`, `customers`, `inventory_logs`, `store_payment_settings`, `uq_stores_project_id_task9`, publication/domain lifecycle |
| Module 9 — Analytics | `20261006070000` | `store_analytics_events` |
| Hardening / ML / governance | `20261119030000`, `20261123000000`, `20261124000000` (secure submit RPC), `20261124010000`, `20261126140000`, `20261127050000` (batch2 pipeline invariants) | AI gateway tables/RPCs, `ml_datasets`, `ml_training_jobs`, `ml_scoring_config_versions`, `config_sync_audit_log`, `system_config`, storage/RBAC hardening, pipeline invariants |
| **B1** | `20261222000000_phase_b1_preliminary_assessment.sql` | `preliminary_assessments` table (append-only, forced RLS), project preliminary columns, replaced `projects_owner_update`, `submit_project_for_feasibility` + `confirm_project_for_feasibility` confirmation gate |
| **B2** | `20261222000100_phase_b2_one_storefront_per_owner.sql` | Fail-closed duplicate preflight, unique index `uq_stores_owner_id_one_storefront`, `enforce_store_provisioning_eligibility()` + `trg_stores_provisioning_eligibility` |
| **B3** | `20261222000200_phase_b3_snapshots_versioned_reports.sql` | `aggregation_snapshots` ledger (scope/freshness/provenance/validation), one-active/one-per-run unique indexes, insert guard trigger + lifecycle trigger + `activate_aggregation_snapshot` / `fail_aggregation_snapshot` RPCs with **no direct owner UPDATE policy**; versioned report metadata + snapshot links on `project_processing_runs` / `project_feasibility_runs`; server-assigned concurrency-safe per-project report version (counter table + BEFORE INSERT trigger + unique `(project_id, report_version)`, default removed); `project_feasibility_runs` select+insert policies only; `project_collection_runs.failure_reason` |
| **B4** | `20261222000300_phase_b4_feasibility_attempts.sql` | `feasibility_attempts` entity, immutable input snapshot + immutability trigger, `uq_feasibility_attempts_project_number`, non-destructive backfill, `attempt_id` linkage on 7 pipeline/report tables + **reverse linkage trigger on all 7 artefact tables**, `create_feasibility_attempt` + `confirm_feasibility_attempt` RPCs; **provenance-backed FX conversion** (validated `projects.exchange_rate` / `exchange_rate_source` / `exchange_rate_timestamp`, no hard-coded rate, client `budget_pkr` ignored, `budget_pkr_basis` stored in inputs/provenance); direct attempt INSERT is draft-only |
| **Storefront draft management (new)** | `20261223000000_module7_storefront_draft_retention.sql` | Manifest dialect validator (`theme.v1` + compiler `v1.0`), retention limit function (default 3 = current + 2 previous), retention prune trigger, guarded append-only extension, concurrency-safe `save_store_draft_version` RPC, retention index |

`supabase/combined_schema.sql` is a snapshot, not authoritative. `supabase/manual/` holds Dashboard-executed SQL helpers; new files added by this task are listed in section 5.

### 1.2 RLS and authorization model

- RLS is **enabled and forced** on business tables (`projects`, `stores`, `store_draft_versions`, `store_wizard_sessions`, `preliminary_assessments`, `aggregation_snapshots`, `feasibility_attempts`, pipeline/report tables, store commerce tables).
- Owner isolation uses `owner_id = (select auth.uid())` / `public.can_access_project(project_id)` / `public.can_manage_store(store_id)`; admin access uses `public.is_admin()` (admin role stored in `profiles` and guarded by trigger).
- Append-only history tables (`preliminary_assessments`, `aggregation_snapshots`, `feasibility_attempts`, draft versions) have no DELETE policy and/or DB triggers that reject mutation. `aggregation_snapshots` additionally has **no UPDATE policy at all** (only SELECT + INSERT); any lifecycle change must go through the guarded RPCs (`activate_aggregation_snapshot`, `fail_aggregation_snapshot`) and is backstopped by the lifecycle trigger. `project_feasibility_runs` is SELECT + INSERT only (report version and key provenance fields are immutable). `feasibility_attempts` keeps an UPDATE policy for controlled lifecycle/link transitions, constrained by the immutability and linkage triggers, and direct INSERT is draft-only. `store_draft_versions` has an owner `FOR ALL` policy for legacy reason, but direct UPDATE/DELETE is rejected by `prevent_store_draft_version_mutation()` unless `service_role` (or, after this task, the retention trigger holds a transaction-local guard + nested trigger depth).
- Guarded mutations go through `SECURITY DEFINER` RPCs with pinned `search_path`, explicit `auth.uid()` checks and `REVOKE ... FROM public, anon; GRANT EXECUTE ... TO authenticated` (+ `service_role` where needed).

### 1.3 Entity separation (BR-07)

| Business entity | Table |
| --- | --- |
| User account | `auth.users` (+ `profiles`) |
| Entrepreneur profile | `profiles` |
| Feasibility project | `projects` |
| Feasibility attempt | `feasibility_attempts` |
| Preliminary assessment | `preliminary_assessments` |
| Aggregation run | `project_collection_runs` |
| Aggregated data snapshot | `aggregation_snapshots` |
| Feature engineering result | `project_features`, `project_processing_runs` |
| Feasibility report (versioned) | `project_feasibility_runs`, `feasibility_reports` |
| AI advisory report | `project_advisory_reports` |
| Storefront project | `stores` (+ `store_wizard_sessions`, `store_draft_versions`, commerce tables) |

The B2 unique index is on `stores(owner_id)` only; no unique restriction is placed on `projects(owner_id)` or `feasibility_attempts` count, so BR-02 (unlimited projects/attempts) is preserved.

### 1.4 Manifest dialects already present in production data model

Two distinct JSON dialects are written to `store_draft_versions.manifest` and `stores.theme_config` by existing application code (application code was NOT modified; inspected only):

1. **ThemeConfiguration (`theme.v1`)** — `apps/backend/src/lib/theme/persistence.ts` + `packages/shared/src/lib/theme/schema.ts`
   - Exact keys: `schemaVersion = 'theme.v1'`, `storeName`, `storeCategory`, `answers {paletteId, navbarStyle, heroStyle, productGrid}`, `colors {primary, secondary, surface, onPrimary, onSurface}` (hex `#RRGGBB`), `generation {provider 'groq'|'rule_fallback', model, fallback, promptVersion 'theme-prompt-v1', generatedAt, attempts 0..10, adjustedColors, contrast {primaryOnSurface, secondaryOnSurface, onPrimaryOnPrimary, onSurfaceOnSurface}, originalColors}`.
2. **Compiler StoreManifest (`manifest_version: 'v1.0'`)** — `apps/backend/src/lib/storefront/compiler.ts` + storefront-wizard compile route
   - Keys: `manifest_version, template_id, variants, pages, theme_tokens {primary, secondary, surface, font_display, font_body, border_radius}, optional_sections, disabled_integration_sections, content_slots, missing_requirements, compatibility_violations, generated_at`.
   - Inserted into `store_draft_versions` with `version_number = null` and `version_label = 'v' + Date.now()`.

Existing write paths (not modified by this task):
- `saveThemeConfiguration` validates answers/config, reuses the project's store (creates first store only for eligible project statuses), inserts previous config as a history row (`version_number = nextVersion`), then updates `stores.theme_config/theme_config_version/theme_updated_at` in separate PostgREST calls, with no retention pruning.
- `storefront-wizard` compile route updates `stores` then inserts `store_draft_versions` row (null version number) non-transactionally, with no pruning.
- New DB phase adds atomic RPC `save_store_draft_version` and retention trigger; existing direct write paths continue to work (retention trigger fires for them too), but they do not use optimistic concurrency or manifest validation unless later migrated to the RPC (application changes are out of scope for this task).

---

## 2. Production Status Re-Verification (Read-Only, 2026-12-23)

### 2.1 Access and method

- Hosted SQL access is still unavailable from this environment (no `SUPABASE_ACCESS_TOKEN`, no DB password/`DATABASE_URL`, Supabase CLI not logged in, no psql, no Supabase MCP).
- Production was inspected **read-only** via PostgREST/OpenAPI GET requests using keys from local `.env.local` (values never printed or recorded). No DDL/DML route exists; no production write was attempted.
- OpenAPI response: HTTP 200, 38 paths (37 tables + root), 10 RPCs.

### 2.2 Re-verified phase state (not assumed from prior audit)

| Phase | Re-verified production status | Evidence |
| --- | --- | --- |
| **B1** Preliminary assessment + confirmation gate | **APPLIED** | `preliminary_assessments` present; RPCs `submit_project_for_feasibility` and `confirm_project_for_feasibility` present; project columns `preliminary_assessment_id/preliminary_confirmed_at/preliminary_confirmed_by/preliminary_confirmed_category` present |
| **B2** One storefront per entrepreneur | **NOT APPLIED** and blocked | REST cannot observe indexes/triggers; no migration history via REST; repository file is pending. Known duplicate owner still present (section 3). Applying B2 now fails closed. |
| **B3** Aggregation snapshots / versioned reports | **NOT APPLIED** | `aggregation_snapshots` absent; `activate_aggregation_snapshot` absent; report/snapshot columns absent in `project_feasibility_runs` and `project_collection_runs` |
| **B4** Feasibility attempts | **NOT APPLIED** | `feasibility_attempts` absent; `create_feasibility_attempt` / `confirm_feasibility_attempt` absent |
| **Storefront draft management (new)** | **NOT APPLIED** | `save_store_draft_version` and retention objects absent (not yet deployed) |

### 2.3 Applied vs pending migration files

| Migration | Status |
| --- | --- |
| 31 base migrations (2026-10-04 → 2026-11-27) | Present on production per REST schema observations (tables/columns/RPCs match base set plus B1). Migration history table is not exposed through PostgREST; confirm exact versions with preflight query 2.2 in the Supabase SQL Editor. |
| `20261222000000_phase_b1_preliminary_assessment.sql` | Applied (verified via REST objects). |
| `20261222000100_phase_b2_one_storefront_per_owner.sql` | Pending; blocked by duplicate owner. |
| `20261222000200_phase_b3_snapshots_versioned_reports.sql` | Pending. |
| `20261222000300_phase_b4_feasibility_attempts.sql` | Pending. |
| `20261223000000_module7_storefront_draft_retention.sql` | Pending (new in this task). |

Note: a file existing in `supabase/migrations/` does not prove application; B1–B4 and the new phase are **not** marked complete until executed and verified on production with `supabase/manual/SUPABASE_POST_MIGRATION_VERIFICATION.sql` plus REST/OpenAPI probes.

### 2.4 Production data snapshot (read-only)

From re-verification output (2026-12-23T03:16:58Z) and prior read-only audit:
- `projects`: 2 — `378827f2-e101-42a7-988e-d3b83131db10` (draft, title "Grocery & Gourmet Food - Lahore Venture") and `dd043a57-0aae-4e99-8f7c-4f4dbcd36acf` (submitted, title empty), both owned by duplicate owner.
- `stores`: 2 — detailed in section 3.
- `store_draft_versions`: 1 row — `13d54560-5537-4679-938a-b7ab08566dce`.
- Prior read-only counts: `preliminary_assessments` 0, `feasibility_reports` 1, `project_collection_runs` 3, `project_processing_runs` 2, `project_features` 2, `project_cost_estimates` 8, `project_advisory_reports` 0, `project_feasibility_runs` 0.
- No production mutation recorded.

---

## 3. Detected Production Conflicts Requiring Human Approval

### 3.1 Duplicate storefront owner (blocks B2)

Owner `427bf0c7-6f58-4f22-ab35-a04652f4be75` owns **two** storefronts:

| Store | Store ID | Slug | Status | Project | theme_config_version | theme_config dialect | Draft version rows |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Store A** (older, orphan) | `f2dfca9f-b4b6-459e-8cb3-f9e643feeea7` | `grocery--gourmet-foo-gmve3` | draft | `null` | 0 | **compiler StoreManifest v1.0** (`manifest_version: "v1.0"`, `template_id: "high-density-catalog"`, keys: pages/variants/theme_tokens/content_slots/...; no `schemaVersion`, `colors`, `answers`, `generation`) | 1: `13d54560-5537-4679-938a-b7ab08566dce`, `version_number: null`, `version_label: "v1795187088476"`, `manifest_version: "v1.0"`, `compile_status: "compiled"`, created 2026-11-20T15:04:49Z, project_id `dd043a57…`, wizard session `c5c087d1…`, manifest = compiler StoreManifest v1.0 |
| **Store B** (newer, project-linked) | `8fe623ea-ef3d-4d81-bdd9-406a81723140` | `grocery-gourmet-fo-dd043a570` | draft | `dd043a57-0aae-4e99-8f7c-4f4dbcd36acf` (submitted) | 1 (theme_updated_at 2026-11-27T05:38:21Z) | **ThemeConfiguration `theme.v1`** (`schemaVersion: "theme.v1"`; keys: colors/answers/storeName/generation/storeCategory) | 0 |

**Dialect compatibility warning (critical):**
- Store A's `theme_config` is a valid **compiler** manifest, not a `theme.v1` ThemeConfiguration. It is not garbage, but ThemeConfigurator's `isValidThemeConfiguration()` returns false for it (UI renders it as non-theme/legacy configuration).
- Store A's draft version `13d54560…` is also compiler v1.0. The prior audit report (`docs/audit/SUPABASE_B1_B2_B3_B4_FINAL_REPORT.md`) listed an option to reassign this draft row to Store B. **That transfer is not schema-compatible with Store B's `theme.v1` current configuration**: it would appear as an invalid version in ThemeConfigurator history and belongs to a different write path (compiler vs theme configurator). It must not be assumed compatible; do not copy it over Store B's `theme.v1` config or treat it as a valid theme history entry unless a human explicitly accepts it as legacy/incompatible history.
- Store B has no `store_draft_versions` rows at all (only current theme_config v1). This is not unsafe; after migration, the next save through the new RPC with `p_expected_version = 1` produces version 2 while preserving Store B's current config as previous version. Existing app persistence also handles missing history.

**Required human decision before B2 (no automatic action was taken):**
- **Option A (recommended):** keep **Store B** (it is linked to the submitted project and holds the current `theme.v1` configuration, version 1). Remove/retire **Store A** (orphan draft, legacy compiler v1.0 config, single compiler v1.0 draft row) after exporting/backup and confirming dependent row counts from preflight query 3.2. Deleting Store A cascades only its own legacy draft row; it does not touch Store B, projects or reports. This is a **destructive operation requiring explicit written approval and a verified backup**.
- **Option B:** keep Store B and preserve Store A's legacy compiler draft row by explicitly reassigning it to Store B (and documenting it as legacy/incompatible compiler history) before deleting Store A. Only if a human explicitly accepts that history row is non-theme.v1 legacy. No change to Store B's current `theme_config` may be made by the migration.
- **Option C:** keep Store A instead and remove/relink Store B. Not recommended: Store B is the only one linked to the project and has the current ThemeConfigurator state; removing Store B would also affect project/storefront linkage.
- Regardless of option: do **not** merge/overwrite current configurations automatically; do not delete any other records; do not let any tool choose automatically.

Until this conflict is resolved with explicit approval, Section 2 (B2) intentionally fails closed and **no later section should be run** (per the master file's stop-on-failure rule).

### 3.2 Other observations / secondary conflicts

- **Store B missing draft history row:** informational only; post-migration verification section 7.3 will list it; not a blocker. No backfill is performed because a version row must reflect a real saved version.
- **Legacy unversioned draft row:** `store_draft_versions.version_number is null` on `13d54560…`. New retention ordering uses `created_at desc, version_number desc nulls last, id desc` so newly inserted legacy/compiler rows are kept as newest; old unversioned row is pruned first once >3 rows exist on that store. Migration itself deletes nothing.
- **Migration history not visible via REST:** pending/applied confirmation for exact versions must be done via preflight query 2.2 in SQL Editor (or object inventory in 2.1).
- **Storefront publication state:** both production stores are `draft`; B2 trigger blocks new provisioning for draft/preliminary projects but existing rows are untouched.
- **No schema conflicts with new objects:** production lacks all B2/B3/B4/draft-phase objects; new function names/signatures do not collide with existing 10 RPCs. New migration is named `module7_storefront_draft_retention` (not `phase_b5`) because `Phase B5` is already used by `tests/phase-b5-reports-dashboard.test.mjs` (Module 8 reports/dashboard, D-05) and `Phase B6` exists too.

---

## 4. Database Dependency Analysis

### 4.1 Execution dependency order

```
base 31 migrations (already applied / pre-existing)
   ├─ B1: preliminary_assessments + projects preliminary columns + submit/confirm RPCs   [APPLIED on prod]
   │     │
   │     ├─ B3: aggregation_snapshots + versioned report columns + activate RPC
   │     │        │
   │     │        └─ B4: feasibility_attempts + attempt_id links (also adds attempt_id to preliminary_assessments)
   │     │
   │     └─ (B2 independent of B1 schema, but must precede/operate with storefront rules)
   │
   ├─ B2: unique index stores(owner_id) + provisioning eligibility trigger   [BLOCKED by duplicate owner]
   │
   └─ Storefront draft management (depends on base stores/store_draft_versions/store_wizard_sessions;
        logically after B2; RPC defensively fails closed on duplicate owners even if B2 absent)
```

Ordering constraints:
- **B4 requires B1** (`attempt_id` added to `preliminary_assessments`, attempt links to preliminary assessment/report) and **B3** (`attempt_id` added to `aggregation_snapshots`, attempts reference snapshots/runs). Therefore master order is B1 → B2 → B3 → B4 → storefront draft.
- **B2 is independent schema-wise** but is a prerequisite for the BR-03 guarantee and blocks any later work if duplicates exist per stop-on-failure rule.
- **Storefront draft migration** references only pre-existing base tables and objects (`stores`, `store_draft_versions`, `store_wizard_sessions`, `projects`, `auth.uid()`, `set_config`, `pg_trigger_depth`), so it is technically applicable even while B2 is pending; however master execution must stop at B2 failure until the duplicate is approved/resolved.
- **B1** contains `ALTER TYPE ... ADD VALUE IF NOT EXISTS 'preliminary_ready'`; it is already applied on production and must be skipped there. It is safe inside one transaction on PG 12+ because the new enum value is only compared through `::text` inside the file.

### 4.2 Entity / FK graph for B1–B4 + storefront drafts

| Child → Parent relationships (new/enforced) | Phase |
| --- | --- |
| `preliminary_assessments.project_id → projects.id`, `owner_id → auth.users.id`; `projects.preliminary_assessment_id → preliminary_assessments.id`; `projects.preliminary_confirmed_by → auth.users.id` | B1 |
| `aggregation_snapshots.project_id → projects.id`, `owner_id → auth.users.id`, `collection_run_id → project_collection_runs.id`; `project_processing_runs.aggregation_snapshot_id → aggregation_snapshots.id`; `project_feasibility_runs.aggregation_run_id → project_collection_runs.id`, `aggregation_snapshot_id → aggregation_snapshots.id` | B3 |
| `feasibility_attempts.project_id → projects.id`, `owner_id → auth.users.id`, `preliminary_assessment_id → preliminary_assessments.id`, `aggregation_run_id → project_collection_runs.id`, `aggregation_snapshot_id → aggregation_snapshots.id`, `processing_run_id → project_processing_runs.id`, `feasibility_report_id → project_feasibility_runs.id`, `legacy_report_id → feasibility_reports.id`, `advisory_report_id → project_advisory_reports.id` | B4 |
| `attempt_id → feasibility_attempts.id` (ON DELETE SET NULL) on `preliminary_assessments`, `aggregation_snapshots`, `project_collection_runs`, `project_processing_runs`, `project_feasibility_runs`, `project_advisory_reports`, `feasibility_reports` | B4 |
| `stores.project_id → projects.id` (existing), `store_draft_versions.store_id → stores.id` (CASCADE), `wizard_session_id → store_wizard_sessions.id`, `project_id → projects.id`, `feasibility_run_id → project_feasibility_runs.id` | base Module 7 |
| `store_draft_versions` retention trigger prunes only rows with `store_id = new.store_id`; guard trigger permits DELETE only via transaction-local `app.draft_retention_prune='on'` at trigger depth ≥ 2 | new |

Unique/single-row constraints:
- `stores(owner_id)` unique (B2) — one independent storefront per owner; unlimited edits reuse row.
- `stores(project_id)` partial unique `uq_stores_project_id_task9` (base Module 8) — one store per project.
- `aggregation_snapshots`: one active per project (`uq_aggregation_snapshots_active_project` partial where `status='active'`), one per collection run (`uq_aggregation_snapshots_run`).
- `project_feasibility_runs(project_id, report_version)` unique `uq_project_feasibility_runs_project_version`; version numbers are assigned atomically per project by a BEFORE INSERT trigger backed by internal `project_feasibility_report_counters` (no client-supplied/default version 1 collision; legacy duplicates renumbered non-destructively on first apply).
- `feasibility_attempts(project_id, attempt_number)` unique — unlimited attempts with incrementing number (BR-02).
- `store_draft_versions(store_id, version_number)` partial unique where not null — monotonic version history.
- `store_draft_versions` per-store row count reduced to latest 3 (current + 2 previous) by retention trigger on next insert (configurable 1–10 via `store_draft_retention_limit()`, default 3).

### 4.3 New storefront draft phase design summary

File: `supabase/migrations/20261223000000_module7_storefront_draft_retention.sql` (also embedded in master Section 5).

1. `public.store_draft_retention_limit()` — stable function; default **3** (current + 2 previous), overridable by `app.store_draft_retention_limit` GUC (integer 1..10).
2. `public.store_theme_colors_valid(jsonb)`, `public.store_theme_contrast_valid(jsonb)` — structural validation helpers.
3. `public.store_draft_manifest_dialect(jsonb)` — returns `'theme.v1'`, `'store_manifest.v1'`, or `NULL` for invalid/unknown; validates required keys, types, hex colors, contrast range, ISO timestamps, attempts range, allowed color tokens. Explicitly treats the two dialects as distinct (not interchangeable).
4. `public.prevent_store_draft_version_mutation()` — replaces base guard: service_role allowed as before; non-service role UPDATE always blocked; DELETE additionally allowed only when `app.draft_retention_prune = 'on'` AND `pg_trigger_depth() >= 2`. Direct DELETE with spoofed GUC at depth 1 is blocked (tested).
5. `public.prune_store_draft_versions()` — SECURITY DEFINER AFTER INSERT trigger function on `store_draft_versions`; orders rows of `new.store_id` by `created_at desc, version_number desc nulls last, id desc`; deletes rows with `row_number > limit` using guarded transaction-local GUC. Does not touch other stores. No rows deleted at migration time; only when a new version row is inserted later.
6. New index `idx_store_draft_versions_retention (store_id, created_at desc, version_number desc nulls last)`.
7. `public.save_store_draft_version(p_project_id uuid, p_manifest jsonb, p_manifest_version text default null, p_version_label text default null, p_wizard_session_id uuid default null, p_expected_version integer default null)` returns jsonb — SECURITY DEFINER:
   - Requires authenticated `auth.uid()` (`28000` if missing).
   - Validates manifest dialect + manifest_version consistency before touching any data (`23514` invalid manifest; `22023` mismatch); failed/invalid submissions cannot overwrite last valid draft.
   - Locks owned project row `FOR UPDATE`; per-owner advisory xact lock; checks owner has at most 1 store (fails closed `P0001` if duplicates); reuses the owner's project-linked store (never creates a second storefront for another project/session); provisions first storefront only for eligible project statuses (`submitted`, `analyzing`, `completed`, `failed`) with slug loop.
   - Validates optional wizard session belongs to owner and project (`P0002`), new session never creates another storefront.
   - Locks store row `FOR UPDATE`; checks `p_expected_version = stores.theme_config_version` when supplied, else conflict `DRAFT_VERSION_CONFLICT` (stale writer rejected).
   - Next version = `greatest(theme_config_version, max(version_number)) + 1`; inserts immutable compiled version row with `approval_ref = null` (users cannot self-approve), `created_at = clock_timestamp()` after locks; updates `stores.theme_config/theme_config_version/theme_updated_at` in same transaction; retention trigger prunes within same transaction; returns store/version/retained/limit metadata.
   - Privileges: revoked from public/anon; granted to authenticated + service_role. Helper/trigger functions revoked from public/anon/authenticated; only service_role (plus owner/definer) executes; all trigger functions unusable outside trigger context.

---

## 5. SQL Added by This Task

| File | Type | Purpose |
| --- | --- | --- |
| `supabase/migrations/20261223000000_module7_storefront_draft_retention.sql` | New repository migration | Storefront draft management phase (BR-03/BR-03A): manifest dialect validation, retention limit + prune trigger, guarded append-only guard update, concurrency-safe `save_store_draft_version` RPC, index, grants. Additive; deletes no existing rows at apply time. |
| `supabase/manual/SUPABASE_COMPLETE_MASTER_IMPLEMENTATION.sql` | Operator SQL | Consolidated numbered sections: Section 0 read-only preflight/inventory; Section 1 B1 (skip on prod); Section 2 B2 fail-closed; Section 3 B3 wrapped in transaction; Section 4 B4 wrapped in transaction; Section 5 storefront draft management (wrapped); Section 6 verification queries; Section 7 commented recovery guidance. Embeds the exact reviewed migration files verbatim (assembled programmatically to avoid transcription drift). |
| `supabase/manual/SUPABASE_PRODUCTION_PREFLIGHT.sql` | Read-only SQL | Required base schema checks, phase object inventory, duplicate storefront checks (+ dependent counts/dialect), draft version compatibility checks (dialect inventory, mismatch, excess retention, approval_ref audit, wizard session alignment), row-count snapshot. |
| `supabase/manual/SUPABASE_POST_MIGRATION_VERIFICATION.sql` | Read-only SQL (+ commented staging behavioral test) | Verifies tables, columns, indexes, constraints, functions, triggers, RLS, grants, FKs for B1–B4 and storefront draft phase; storefront uniqueness; latest-draft alignment; retention state; dialect validator; final PASS/FAIL summary; optional commented behavior self-test. |
| `docs/audit/SUPABASE_COMPLETE_DATABASE_AUDIT.md` | This document | Architecture, status, conflicts, dependencies, evidence, compatibility risks. |
| `docs/audit/SUPABASE_DATABASE_IMPLEMENTATION_GUIDE.md` | Operator guide | Exact order, expected results, recovery, verification steps, approval checklist. |

No application code, frontend/Next.js routes, Python ML service, model files, `ml-service/data/active_model.json`, git branches/commits, or deployment configuration were modified. `ml-service/data/active_model.json` SHA256 remains `E18D914B99299A922347529354A31A12282C7C3C69F8DAF50A776B71A6C40FE8`.

---

## 6. Local Verification Evidence (Isolated PostgreSQL Only — Never Production)

Environment: embedded PostgreSQL 17.12 on `127.0.0.1:55432` (`tmp/supabase_audit/local-pg.mjs`, Supabase-compatible roles `anon`/`authenticated`/`service_role` and `auth`/`storage` shims). Not hosted Supabase.

| Validation | Command | Result |
| --- | --- | --- |
| Full migration history apply (36 files) | `node tmp/supabase_audit/run_migrations.mjs supabase_local` | **36/36 OK** |
| B1–B4 schema/RLS/RPC/review-correction/concurrency suite | `node tmp/supabase_audit/verify_migrations.mjs` | **199/199 passed, 0 failed** |
| New draft-retention phase behavior suite | `node tmp/supabase_audit/verify_draft_retention.mjs` | **46/46 passed, 0 failed** |
| Static migration/application-contract tests (B3 + B4) | `node --test tests/phase-b3-snapshots-versioned-reports.test.mjs tests/phase-b4-feasibility-attempts.test.mjs` | **53/53 passed, 0 failed** |
| Master SQL on fresh base-only DB: Section 0–6 then idempotent re-run Sections 1–5 | `node tmp/supabase_audit/test_master_sql.mjs` | **All sections PASS; rerun PASS; 14/14 final object checks true** |
| Manual preflight + post-verification SQL on prod-like DB (base + B1) and fully migrated DB | `node tmp/supabase_audit/test_manual_sql.mjs` | **3/3 files PASS** |
| Post-verification after 5 RPC saves (seeded owner) | `node tmp/supabase_audit/inspect_post_results.mjs` | **All returned summary rows PASS (summary now has 31 checks after review corrections); alignment mismatches 0; excess retention 0; dialect checks correct** |
| B2 fail-closed preflight (prior audit evidence, unchanged B2) | `node tmp/supabase_audit/test_b2_preflight.mjs` | **11/11 passed** |

Draft-retention tests covered: first save provisioning one storefront + version 1; five repeated saves keeping latest 3 (current + 2 previous); new conversational session reusing the same storefront; six invalid manifest shapes rejected without changing current draft/version; manifest_version/dialect mismatch rejected; stale `expected_version` conflict rejected; compiler `v1.0` manifest accepted; legacy direct writer with null `version_number` kept as newest; one-storefront-per-owner rejection for second project and DB unique violation; draft project provisioning rejected; cross-owner project/wizard session rejected; direct UPDATE and direct DELETE (even with spoofed retention GUC) blocked; configurable retention limit 2; concurrent stale writer rejected with `DRAFT_VERSION_CONFLICT` without adding version; concurrent unconditional saves serialized into distinct monotonic versions; owner B RLS cannot read owner A stores/drafts.

Review-correction tests additionally covered (isolated PostgreSQL): owner direct UPDATE on `aggregation_snapshots` affects 0 rows and does not change status; superuser payload tamper and `active -> failed` transitions rejected by the lifecycle trigger; direct `active` insert rejected while staged rows carrying failure evidence normalize to `failed`; `fail_aggregation_snapshot` staged→failed transition, idempotency, active rejection and preserved normalized reason; report `report_version` server-assigned 1 then 2 overriding client value 99, immutable once assigned, counter table unreadable by `authenticated`, cross-project snapshot link rejected before counter increment; concurrent report inserts on two connections yield distinct versions 1 and 2 with counter 2; FX conversion 281.75×100 = 28175 with `budget_pkr_basis` provenance, client `budget_pkr` ignored, explicit rejection for null/zero rate, placeholder `Canonical PKR` source, null source, null timestamp, PKR identity conversion, non-positive budget rejection; direct attempt INSERT draft-only; attempt↔artefact linkage in both directions; no `278` literal in `create_feasibility_attempt` function definition.

> **SQL review correction (2026-12-23):** A follow-up review found three issues that were corrected in the source B3/B4 migrations, the regenerated master SQL, preflight, post-verification and local harness: (1) B3 had an unrestricted owner UPDATE policy on `aggregation_snapshots`; (2) B4 contained a hard-coded USD/PKR rate of 278; (3) B4 defaulted report versions to 1 and lacked concurrency-safe per-project versioning. All three are fixed and validated as described above; see `docs/audit/SUPABASE_SQL_REVIEW_CORRECTIONS.md` for the change report. B1 remains marked applied on production; B2 remains blocked pending explicit human resolution of the duplicate storefront; no production data was changed.

---

## 7. BR-01 to BR-07 Coverage Matrix

| Requirement | Database implementation | Verification |
| --- | --- | --- |
| **BR-01** Auth/roles: entrepreneur/admin, strict isolation, RLS, admin authorized | `profiles` role + guarded trigger; `is_admin()`, `can_access_project()`, `can_manage_store()`; forced RLS and owner/admin policies on all private tables; new RPCs explicit `auth.uid()` checks; anon denied execute on all guarded RPCs | `verify_migrations` RLS group; draft retention RLS check; post-verification sections 6.5/9/10; helper funcs not executable by authenticated/anon |
| **BR-02** Unlimited feasibility projects and attempts, history retained | No unique restriction on `projects(owner_id)`; `feasibility_attempts(project_id, attempt_number)` unique with incrementing numbers under project lock; immutable attempt input snapshot; all historical attempts/reports remain; no delete policies on attempts | `verify_migrations` b4 group (attempt #1/#2 preserved, immutability); post-verification 5.5/5.6 |
| **BR-03** One independent storefront per entrepreneur, unlimited edits/drafts/publish on same storefront | B2 fail-closed duplicate preflight; unique index `uq_stores_owner_id_one_storefront`; provisioning eligibility trigger; app-independent RPC reuses owner's single storefront and rejects second store for another project/session; existing project link unique index; B2 does not restrict projects/attempts | `verify_draft_retention` second-project rejection, DB unique violation, one-store count; `verify_migrations` b2 group; post-verification 3.1–3.5 |
| **BR-03A** AI Conversational Browser & latest draft: latest successful draft current, preserve ~1–2 previous, auto-remove older, failed/invalid never overwrites valid, transactional/concurrent-safe, no second storefront from new session, dialect compatibility respected | New `save_store_draft_version` RPC (locks + optimistic expected version + dialect validation before writes + immutable row + store update in one tx); retention trigger keeps latest 3 ordered by save time; guard extension permits only retention delete; validator distinguishes `theme.v1` vs compiler `v1.0`; `approval_ref` server-only (null in RPC); no automatic transfer between dialects | `verify_draft_retention` 46/46 checks (invalid rejection, stale conflict, concurrent serialization, retention 3/2, legacy row kept, direct mutation blocked, no second store); post-verification 6–7 and final summary |
| **BR-04** Preliminary deterministic assessment + explicit confirmation before full aggregation; no fabricated full results | `preliminary_assessments` immutable record with preliminary label/score kind/limitations/missing/assumptions; project status gate `preliminary_ready`; `submit_project_for_feasibility` rejects unconfirmed; `confirm_project_for_feasibility` records category confirmation and delegates; policy allows owner update only draft/preliminary_ready | `verify_migrations` b1 group; post-verification 2.1–2.3 |
| **BR-05** Category/locality-specific aggregation with provenance, runs/timestamps, validation/freshness | `aggregation_snapshots` scope fields (category, city, district, area, lat/lng, radius, scope_key), counts/freshness/validation/provenance JSON, `collection_run_id`, `staged_at/activated_at/expires_at`, status/validation checks, RLS access through `can_access_project` | `verify_migrations` b3 group; post-verification 4.1–4.4 |
| **BR-06** Reuse valid snapshots, refresh expired, preserve previous valid snapshot on failure, link attempts to exact snapshot/version, avoid duplication | Staged → active activation RPC (`activate_aggregation_snapshot`) supersedes previous active (never deletes), only valid/partial activatable, TTL 1–168h; one active per project; unique one snapshot per collection run; versioned report columns; `attempt_id` and snapshot FKs on attempts/runs/reports; failure_reason preserved | `verify_migrations` b3/b4 groups; post-verification 4.4–4.6, section 8 FK check |
| **BR-07** Separate entities for account/profile/project/attempt/aggregation run/snapshot/feature/report/advisory/storefront; storefront rule never restricts projects/attempts | Distinct tables per entity (see 1.3); FKs link rather than merge; `uq_stores_owner_id_one_storefront` only touches `stores(owner_id)`; B4 unique is `(project_id, attempt_number)`; attempt linkage columns on pipeline/report tables | post-verification section 5.5 (no projects unique on owner; attempts unlimited) and section 8 FKs; `verify_migrations` b4 attempts #1/#2 |

---

## 8. Application-Code Compatibility Risks (no app code changed)

1. **Existing write paths bypass the new RPC:** `saveThemeConfiguration` and storefront-wizard compile route still insert/update directly via PostgREST in multiple calls. Therefore on production today:
   - the retention trigger applies to their inserts (old rows pruned after 3),
   - but optimistic version conflict detection, structural dialect validation, and single-transaction store+draft update are only enforced when callers use `save_store_draft_version`.
   - No app change was requested; future app integration can call the RPC. The RPC intentionally uses error codes/messages the app can map: `P0001` with `DRAFT_VERSION_CONFLICT:`, `23514` invalid manifest, `22023` manifest_version mismatch, `P0002` missing project/session, `42501` non-owner, `28000` unauthenticated.
2. **Two manifest dialects are not interchangeable:** compiler StoreManifest v1.0 is not a valid `theme.v1` ThemeConfiguration. ThemeConfigurator history will continue to treat compiler rows as `valid: false`; do not copy Store A's compiler draft row onto Store B's `theme.v1` storefront expecting valid theme history. The validator accepts both on save only as distinct dialects.
3. **Retention ordering for mixed writers:** retention uses `created_at desc` so a legacy direct compiler insert with `version_number = null` is kept as newest (not immediately pruned); old unversioned rows are pruned first when a store exceeds 3 rows. Existing app `nextVersion()` computes `max(version_number, label)+1`; RPC computes `greatest(theme_config_version, max(version_number))+1` and sets `created_at = clock_timestamp()` after locks.
4. **Store B history backfill:** Store B has 0 draft version rows. Migration does not invent history; next save via RPC with `expected_version = 1` yields version 2 and current config update. Existing app persistence also handles missing history. Post-verification 7.3 reports stores without version rows as informational.
5. **Duplicate owner must be resolved first:** after B2, any owner-level storefront creation with an existing store (e.g., Store A orphan) returns conflict; existing app `resolveProjectStore` / `saveThemeConfiguration` already fail with 409 on duplicates/other-project store, consistent with BR-03.
6. **Anonymous REST exposure:** helper functions (`store_draft_manifest_dialect`, `store_theme_*_valid`, `store_draft_retention_limit`, `prune_store_draft_versions`) are revoked from `public`/`anon`/`authenticated`; only `save_store_draft_version` is exposed to `authenticated` (and `service_role`). PostgREST will not expose helpers as RPC endpoints after schema reload. If any internal app code called them directly (none found), it would need service_role.
7. **Existing tests naming:** new migration intentionally not named `phase_b5`; existing `tests/phase-b5-reports-dashboard.test.mjs` and `phase-b6-hardening.test.mjs` remain unaffected. Existing migration file-content tests read exact B1–B4 paths; those files are unchanged.
8. **PostgREST schema cache:** all new migrations end with `notify pgrst, 'reload schema'`; allow a few seconds after execution before REST schema probes.
9. **RLS execution context:** `save_store_draft_version` is SECURITY DEFINER with `set search_path = public, pg_temp`; it validates ownership explicitly. Local verification ran as postgres superuser (bypasses RLS) with explicit checks; on Supabase, existing owner policies align with `auth.uid()` claims set by PostgREST. Verify with a normal authenticated owner smoke call post-migration.

---

## 9. Remaining Approvals and Next Steps

1. **Explicit human approval for duplicate-storefront resolution** (Option A/B/C in section 3.1) plus a verified production backup. Until then B2 cannot apply and later sections must not proceed.
2. **Explicit approval to execute production-changing SQL** section-by-section in Supabase Dashboard → SQL Editor using `SUPABASE_COMPLETE_MASTER_IMPLEMENTATION.sql` (Section 1 skipped on production; first production-changing section is Section 2).
3. **Post-migration confirmation** using `SUPABASE_POST_MIGRATION_VERIFICATION.sql` + read-only REST/OpenAPI probes + authenticated smoke call of `save_store_draft_version` with a test owner (or approved staging) to confirm final B1–B4 completion.
4. **No production verification means not complete:** B1 is verified applied; B2–B4 and storefront draft management remain pending until executed and verified.

---

## 10. Conclusion

- Existing architecture and all 36 migrations inspected; production status re-verified read-only on 2026-12-23 (B1 applied; B2/B3/B4/storefront draft pending; duplicate owner confirmed; Store A compiler v1.0 vs Store B theme.v1 conflict documented).
- SQL review findings were corrected: B3 direct snapshot UPDATE removed with controlled lifecycle RPCs/triggers; B4 hard-coded 278 FX rate removed in favour of validated provenance-backed project exchange-rate data (missing/invalid data rejected explicitly); B4 report versions are concurrency-safe per-project assignments backed by a counter table, trigger and unique index (no default 1); FKs, RLS policies, function privileges, transaction boundaries, dependencies and idempotency were reviewed and fixes applied.
- New SQL implementation (migration + consolidated master + read-only preflight + post-migration verification + guide) was prepared and validated **only on isolated local PostgreSQL** with all applicable tests passing (36/36 migrations, 199/199 behavioral checks, 53/53 static tests, 46/46 draft checks, master SQL sections + idempotent rerun, manual SQL 3/3).
- SQL is ready for manual execution **after** explicit approval of the duplicate-storefront resolution and production execution. No production changes, data deletion, app-code changes, ML governance changes, git push/merge, or deployment were performed.

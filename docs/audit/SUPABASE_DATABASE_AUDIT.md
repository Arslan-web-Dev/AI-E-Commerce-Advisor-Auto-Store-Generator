# Supabase Database Audit

- Audit date: 2026-12-22
- Production project (read-only): `rspoyvqyzynqhiyjajbu` (`https://rspoyvqyzynqhiyjajbu.supabase.co`)
- Isolated verification database: embedded PostgreSQL 17.12 at `127.0.0.1:55432`, database `supabase_local` (plus throwaway `supabase_b2_dup`), data dir `tmp/supabase_audit/pgdata`. Not production, never connected to hosted Supabase.
- Authorization honored: **no production migration, no production DDL/DML, no production user mutation, no project switch, no commit/push/deploy.** No key/secret/password values are reproduced in this report.

---

## 1. Connection and access evidence

| Check | Result | Evidence |
| --- | --- | --- |
| Production REST/OpenAPI reachable | HTTP 200 | `tmp/supabase_audit/summary.json` (`openapiStatus: 200`), `tmp/supabase_audit/openapi.json` |
| Hosted SQL execution (psql/DB password) | Not available | No DB password and no Supabase CLI login / access token in the environment |
| Supabase MCP tooling | Not available | No Supabase MCP server configured |
| Hosted dev branch | Not available | Branch creation requires organization privileges / may incur cost; not authorized |
| Local isolated PostgreSQL harness | Available and used | `tmp/supabase_audit/local-pg.mjs` (embedded-postgres 17.12, Supabase `auth`/`storage` schema shims and `anon`/`authenticated`/`service_role` roles) |
| Secrets | Never printed | `.env.local` values were loaded into process env by `tmp/audit_start_service.ps1` without echoing values |

Because hosted SQL access was unavailable, production state was inspected **read-only via PostgREST/OpenAPI** using the project's public keys, and all executable DDL/RLS verification was performed against the **isolated local PostgreSQL** cluster.

---

## 2. Production database state (read-only inspection)

### 2.1 Live REST schema snapshot

OpenAPI exposed 38 table paths (including empty root) and 10 RPC paths (`tmp/supabase_audit/summary.json`).

**Tables present on production (37 real tables):**
`ai_call_log`, `ai_gateway_cache`, `ai_gateway_provider_state`, `ai_gateway_usage`, `competitor_query_cache`, `config_sync_audit_log`, `customers`, `feasibility_reports`, `inventory_logs`, `market_trend_queries`, `ml_datasets`, `ml_scoring_config_versions`, `ml_training_jobs`, `model_registry`, `order_items`, `orders`, `preliminary_assessments`, `products`, `profiles`, `project_advisory_reports`, `project_collection_runs`, `project_competitors`, `project_cost_estimates`, `project_demand_trends`, `project_feasibility_runs`, `project_features`, `project_market_observations`, `project_processing_runs`, `projects`, `regional_market_statistics`, `rent_cache`, `store_analytics_events`, `store_draft_versions`, `store_payment_settings`, `store_wizard_sessions`, `stores`, `system_config`.

**RPCs present on production (10):**
`can_access_project`, `can_manage_store`, `claim_collection_run`, `confirm_project_for_feasibility`, `is_admin`, `is_ai_gateway_provider_open`, `record_ai_gateway_provider_attempt`, `reserve_ai_gateway_request`, `rls_auto_enable`, `submit_project_for_feasibility`.

**New B3/B4 objects absent on production (expected — not applied):**
- `aggregation_snapshots` -> HTTP 404, `PGRST205 Could not find the table 'public.aggregation_snapshots' in the schema cache`
- `feasibility_attempts` -> HTTP 404, `PGRST205 Could not find the table 'public.feasibility_attempts' in the schema cache`
- RPCs `create_feasibility_attempt`, `confirm_feasibility_attempt`, `activate_aggregation_snapshot` are not present in the production RPC list.
- B1 objects (`preliminary_assessments`, `submit_project_for_feasibility`, `confirm_project_for_feasibility`) ARE present on production.

**Conclusion:** production has **B1 applied**; **B2 is effectively pending** (not applied and fails closed due to existing duplicate data); **B3 and B4 are not applied**.

### 2.2 Production row counts (read-only)

Recorded from `tmp/supabase_audit/inspect.out.txt` and prior read-only queries:

| Table | Count |
| --- | --- |
| `projects` | 2 |
| `stores` | 2 |
| `preliminary_assessments` | 0 |
| `feasibility_reports` | 1 |
| `project_collection_runs` | 3 |
| `project_processing_runs` | 2 |
| `project_features` | 2 |
| `project_cost_estimates` | 8 |
| `project_advisory_reports` | 0 |
| `project_feasibility_runs` | 0 |
| `store_draft_versions` | 1 |
| `feasibility_attempts` | table absent |
| `aggregation_snapshots` | table absent |

### 2.3 Anon RLS probe (read-only)

Using the public anon key with no session (`tmp/supabase_audit/inspect.out.txt` -> `anonProbe`):

| Table | HTTP | Body preview | Interpretation |
| --- | --- | --- | --- |
| `projects` | 200 | `[]` | RLS blocks anonymous read |
| `stores` | 200 | `[]` | RLS blocks anonymous read |
| `preliminary_assessments` | 200 | `[]` | RLS blocks anonymous read |
| `feasibility_reports` | 200 | `[]` | RLS blocks anonymous read |
| `feasibility_attempts` | 404 | `PGRST205` | table not yet migrated |
| `aggregation_snapshots` | 404 | `PGRST205` | table not yet migrated |

No anonymous data leakage was observed for existing tables.

### 2.4 Production duplicate storefront finding (BR-03 blocker)

Read-only production audit (`tmp/supabase_audit/storefront_ownership_report.md`, generated from `projects.json` / `stores.json`):

- Total stores: 2; distinct owners: 1; owners with duplicate storefronts: **1**; stores without a linked project: 1; owner/project mismatches: 0; projects referenced by more than one store: 0; stores linked to draft/preliminary projects: 0.
- Duplicate owner `427bf0c7-6f58-4f22-ab35-a04652f4be75`:

| Store ID | Slug | Name | Status | Project ID | Created |
| --- | --- | --- | --- | --- | --- |
| `f2dfca9f-b4b6-459e-8cb3-f9e643feeea7` | `grocery--gourmet-foo-gmve3` | Grocery & Gourmet Food Store | draft | (none) | 2026-11-20T15:04:48.330338+00:00 |
| `8fe623ea-ef3d-4d81-bdd9-406a81723140` | `grocery-gourmet-fo-dd043a570` | Grocery & Gourmet Food | draft | `dd043a57-0aae-4e99-8f7c-4f4dbcd36acf` | 2026-11-27T05:38:21.308488+00:00 |

**Action taken:** read-only audit only. Per BR-03 and the authorization rules, **no store was deleted, merged, reassigned or auto-selected**. Migration B2 (`uq_stores_owner_id_one_storefront`) deliberately fails closed while this duplicate exists; the duplicate must be resolved by an authorized human decision before B2 can be applied to production.

---

## 3. Prepared migrations (local files, unapplied to production)

| Order | File | Purpose | Local apply result |
| --- | --- | --- | --- |
| B1 | `supabase/migrations/20261222000000_phase_b1_preliminary_assessment.sql` | `preliminary_assessments` table (append-only, RLS), `submit_project_for_feasibility` and `confirm_project_for_feasibility` gates (preliminary required + explicit category confirmation before detailed work) | Applied OK on isolated PG; already present on production |
| B2 | `supabase/migrations/20261222000100_phase_b2_one_storefront_per_owner.sql` | Fail-closed duplicate preflight, unique index `uq_stores_owner_id_one_storefront`, trigger `trg_stores_provisioning_eligibility` (insert-only; blocks storefront provisioning for draft/preliminary projects), additive only | Applied OK on isolated PG (no duplicates); fail-closed verified with simulated duplicate DB |
| B3 | `supabase/migrations/20261222000200_phase_b3_snapshots_versioned_reports.sql` | `aggregation_snapshots` ledger (scope, counts, freshness, validation, provenance, single active per project, one per run), `activate_aggregation_snapshot` RPC (supersede but preserve previous valid snapshot), versioned report metadata columns, RLS | Applied OK on isolated PG; **not applied to production** |
| B4 | `supabase/migrations/20261222000300_phase_b4_feasibility_attempts.sql` | `feasibility_attempts` entity (status enum check, immutable input snapshot, attempt_number), `attempt_id` linkage on 7 pipeline tables, immutability trigger (`enforce_feasibility_attempt_immutability`), `create_feasibility_attempt` / `confirm_feasibility_attempt` RPCs, RLS (owner-only writes, no delete), non-destructive backfill | Applied OK on isolated PG; **not applied to production** |

---

## 4. Migration execution evidence (isolated local PostgreSQL only)

Environment label: **isolated database** (embedded PostgreSQL 17.12, not hosted Supabase).

### 4.1 Full migration history

Command: `node tmp/supabase_audit/run_migrations.mjs supabase_local`
Result: all **35 migration files** (31 pre-existing + B1-B4) applied successfully on a fresh isolated database. Evidence: `tmp/supabase_audit/migration_run_supabase_local.json` (each entry `{file, ok, durationMs}`).

### 4.2 Schema / RLS / RPC / trigger / concurrency verification

Command: `node tmp/supabase_audit/verify_migrations.mjs`
Result: **124/124 passed, 0 failed** (`tmp/supabase_audit/verify_migrations.out.txt`).

Breakdown by group:

| Group | Passed | Representative checks |
| --- | --- | --- |
| `schema` | 64 | New tables/columns/indexes/constraints/functions/policies/triggers exist; attempt linkage columns on pipeline tables; versioned report columns |
| `rls` | 22 | Tested with `set local role authenticated` + `request.jwt.claim.sub` per user, plus `set local role anon`: anon sees 0 projects and cannot execute `create_feasibility_attempt` (42501); owner A sees only own projects; cross-owner read/insert denied (42501); admin sees all projects; preliminary assessments append-only (owner update/delete affect 0 rows); owner B cannot see/insert preliminary or attempt for owner A; explicit confirmation gates |
| `b1` | 8 | `submit_project_for_feasibility` rejects draft project and unconfirmed preliminary; mismatched category rejected; confirm is idempotent; owner B cannot confirm owner A project |
| `b2` | 4 | Store provisioning blocked for draft/preliminary_ready projects; second storefront for same owner blocked; existing storefront remains editable |
| `b3` | 5 | Staged valid snapshot activates with 24h TTL; already-active cannot re-activate; new active supersedes previous; at most one active per project; invalid staged snapshot cannot activate |
| `b4` | 15 | `create_feasibility_attempt` returns draft #1 with input snapshot; attempt numbers 1 and 2 independent and preserved; owner B cannot create for owner A; identity/input JSON immutable; status transitions allowed/forbidden; `preliminary_result` and `detailed_result` write-once; mismatched category rejected at `confirm_feasibility_attempt`; submit idempotent; completed/failed attempts locked |
| `concurrency` | 3 | Concurrent store provisioning for same owner -> exactly one succeeds (23505 for the other), count=1; concurrent attempt creation -> distinct attempt numbers 1 and 2 |
| `seed` | 3 | Fixture seeding integrity |

### 4.3 B2 fail-closed preflight verification

Command: `node tmp/supabase_audit/test_b2_preflight.mjs`
Result: **11/11 passed, 0 failed** (`tmp/supabase_audit/test_b2_preflight.out.txt`, JSON in `tmp/supabase_audit/b2_preflight_result.json`).

Verified sequence on throwaway `supabase_b2_dup`:
1. Apply all migrations except B2.
2. Seed a legacy duplicate storefront owner.
3. Run B2 -> fails closed (`P0001: Cannot create unique index uq_stores_owner_id_one_storefront: 1 owner(s) have multiple storefronts...`), no index or trigger left behind, duplicate rows untouched.
4. Remove duplicate (throwaway DB only) and re-run B2 -> succeeds; index + trigger created; subsequent migrations apply cleanly.

This directly models the production situation (one duplicate owner) and confirms the migration will not silently delete/merge data and will require manual resolution first.

---

## 5. Database objects inspected (summary)

- **Projects/attempts/reports:** `projects`, `feasibility_attempts`, `preliminary_assessments`, `aggregation_snapshots`, `feasibility_reports`, `project_advisory_reports`, `project_feasibility_runs`, `project_collection_runs`, `project_processing_runs`, `project_features`, `project_cost_estimates`, `project_competitors`, `project_demand_trends`, `project_market_observations`
- **Storefront/store management:** `stores`, `store_draft_versions`, `store_wizard_sessions`, `store_payment_settings`, `store_analytics_events`, `products`, `orders`, `order_items`, `customers`, `inventory_logs`
- **Auth/roles:** `profiles`, `auth.users` (shim in local harness), roles `anon`, `authenticated`, `service_role`
- **ML/analytics/config:** `ml_datasets`, `ml_training_jobs`, `model_registry`, `ml_scoring_config_versions`, `config_sync_audit_log`, `system_config`, `regional_market_statistics`, `rent_cache`, `competitor_query_cache`, `market_trend_queries`, `ai_call_log`, `ai_gateway_cache`, `ai_gateway_provider_state`, `ai_gateway_usage`
- **RPCs/functions:** `is_admin`, `can_access_project`, `can_manage_store`, `submit_project_for_feasibility`, `confirm_project_for_feasibility`, `claim_collection_run`, `create_feasibility_attempt`, `confirm_feasibility_attempt`, `activate_aggregation_snapshot`, AI gateway RPCs (`reserve_ai_gateway_request`, `is_ai_gateway_provider_open`, `record_ai_gateway_provider_attempt`), `rls_auto_enable`
- **Triggers/constraints:** `enforce_feasibility_attempt_immutability`, `trg_stores_provisioning_eligibility`, `uq_stores_owner_id_one_storefront`, unique indexes on `aggregation_snapshots` (one active per project, one per run), status check constraints, attempt-number uniqueness
- **Policies:** owner/admin/anon RLS policies on `preliminary_assessments`, `feasibility_attempts`, `aggregation_snapshots`, existing module tables

---

## 6. What is NOT verified on the hosted Supabase platform

| Item | Status | Reason |
| --- | --- | --- |
| Apply B2/B3/B4 to hosted production | NOT DONE (not authorized) | Production migration requires explicit approval; B2 also blocked by real duplicate data |
| Hosted RLS runtime integration tests | NOT DONE | No hosted dev branch/DB password/CLI access; RLS verified on isolated local PostgreSQL with Supabase-compatible role/claim shims |
| Production migration on a hosted dev branch | NOT DONE | No branch credentials/authorization |
| Production PostgREST schema-cache refresh after migrations | Pending | Happens automatically once migrations are applied through approved process |
| Live production authenticated application queries for new endpoints | Blocked until B3/B4 applied | Backend attempts/reports endpoints will return 503 `{unavailable:true}` gracefully while tables are absent on production (fail-closed behavior in code) |

---

## 7. Production migration runbook (for authorized operator only — NOT executed)

Preconditions:
1. Explicit written approval for production migration.
2. Resolve the duplicate owner `427bf0c7-6f58-4f22-ab35-a04652f4be75` per BR-03 (human decision on which storefront to keep; archive/migrate only on approval). Until then B2 will intentionally fail closed.
3. Take a verified backup/snapshot of production.
4. Re-run read-only duplicate audit (`supabase/manual/b2_storefront_duplicate_audit.sql` or `node scripts/audit-storefront-ownership.mjs` in the approved environment).

Apply in order (e.g. via approved Supabase migration mechanism):
1. `20261222000100_phase_b2_one_storefront_per_owner.sql`
2. `20261222000200_phase_b3_snapshots_versioned_reports.sql`
3. `20261222000300_phase_b4_feasibility_attempts.sql`

Post-apply verification:
- Confirm `stores`, `feasibility_attempts`, `aggregation_snapshots` present via REST/OpenAPI.
- Confirm RPCs `create_feasibility_attempt`, `confirm_feasibility_attempt`, `activate_aggregation_snapshot` present.
- Confirm anon probes return empty sets; authenticated owner isolation smoke.
- Re-run `scripts/verify-module4.mjs`, `verify-module8.mjs`, `verify-module9.mjs` against approved environment.
- Notify that the PostgREST schema cache reloaded.

---

## 8. Conclusion

- Production Supabase connection: verified read-only (OpenAPI 200, anon RLS blocks reads, counts captured).
- Production schema: B1 present; B2/B3/B4 not applied (expected; not authorized).
- Isolated database migration + RLS + constraint + trigger + RPC + concurrency verification: **fully passed** (35/35 migrations; 124/124 checks; 11/11 B2 preflight checks).
- Blocking data issue: one production owner with two draft storefronts; read-only report generated; no data modified.
- Production migration remains the top external blocker and is explicitly **not performed**.

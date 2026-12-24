# Phase B2 — Storefront Ownership Audit and Duplicate-Resolution Report

**Requirement:** BR-03 (one independent storefront per entrepreneur; editable; never blocks feasibility projects/attempts; audit existing records before introducing owner-level uniqueness and never auto-delete, merge or select existing storefronts).
**Migration prepared (not applied):** `supabase/migrations/20261222000100_phase_b2_one_storefront_per_owner.sql`
**Audit tooling:** `scripts/audit-storefront-ownership.mjs`, `supabase/manual/b2_storefront_duplicate_audit.sql`

## 1. Environment and authorization status

| Item | Status |
| --- | --- |
| Live database audit | **NOT EXECUTED** — `.env.local` points at the hosted Supabase project `rspoyvqyzynqhiyjajbu.supabase.co`; production database access and production migrations are not authorized in this phase. |
| Production migration | **NOT APPLIED** — awaiting explicit production migration approval. |
| Local database migration/audit | Not run in this session; a local Supabase instance was not started. |
| Offline audit script validation | **EXECUTED** against synthetic fixtures `tests/fixtures/b2-storefront-audit-stores.json` and `b2-storefront-audit-projects.json` (see section 3). |
| Read-only audit SQL | Prepared for review and for execution in an approved environment (every statement is a `SELECT`). |

No production row was read, updated, deleted, merged or reassigned during this phase. The audit script refuses any `--local-db` run whose `NEXT_PUBLIC_SUPABASE_URL` hostname is not `localhost`, `127.0.0.1` or `::1` (verified by automated test).

## 2. What the audit checks

`supabase/manual/b2_storefront_duplicate_audit.sql` (read-only) and `scripts/audit-storefront-ownership.mjs` report:

1. Overall inventory: total stores, distinct owners, stores without a linked project, published stores.
2. **Duplicate owners** (`group by owner_id having count(*) > 1`) — these block the owner-level unique index and require manual resolution.
3. Orphaned stores (`project_id is null`).
4. Stores linked to a project owned by another user or to a missing project.
5. Projects referenced by more than one store (defensive check; `uq_stores_project_id_task9` should already prevent this).
6. Existing stores linked to `draft` / `preliminary_ready` projects (kept untouched; only **new** provisioning is barred for these statuses).

## 3. Offline report validation (synthetic fixtures)

Command:

```powershell
node scripts/audit-storefront-ownership.mjs `
  --input tests/fixtures/b2-storefront-audit-stores.json `
  --projects tests/fixtures/b2-storefront-audit-projects.json `
  --output <report.md>
```

Fixture summary produced (these are synthetic test records, **not** production findings):

| Metric | Count |
| --- | --- |
| Total stores | 7 |
| Distinct owners | 6 |
| Owners with duplicate storefronts | 1 (`owner-e`, stores `store-e1`, `store-e2`) |
| Stores without a linked project | 1 (`store-d`) |
| Stores/projects with owner mismatch or missing project | 1 (`store-c` linked to foreign project `p3`) |
| Projects referenced by more than one store | 0 |
| Stores linked to draft/preliminary projects | 1 (`store-f` on draft project `p6`) |

The generated markdown report contains the duplicate-owner table, orphan/mismatch/draft-project sections, and the safety statement confirming that no storefront was deleted, merged, reassigned or automatically selected. Automated test: `tests/phase-b2-one-storefront.test.mjs` ("manual audit SQL and offline audit report are strictly read-only").

## 4. Duplicate-resolution procedure (manual, approval-gated)

The migration fails closed if duplicates exist:

```sql
if v_duplicate_owners > 0 then
  raise exception 'Cannot create unique index uq_stores_owner_id_one_storefront: % owner(s) have multiple storefronts. Run the non-destructive audit report and resolve duplicates manually; no store was deleted, merged or reassigned.', v_duplicate_owners;
end if;
```

To resolve duplicates in an approved environment:

1. Run the read-only SQL (or export `stores`/`projects` JSON and run the script) and review every duplicate owner.
2. For each duplicate owner, decide manually with the business owner which single storefront to retain. Do **not** let an automated process select one.
3. Any archival/migration/removal of the extra storefront rows requires separate explicit approval, a verified backup and an audit trail. No such operation is implemented or executed by this phase.
4. Re-run the audit until duplicate owners = 0, then apply the Phase B2 migration in an approved migration window and re-run verification.

## 5. Enforcement implemented (awaiting DB application)

| Layer | Behavior |
| --- | --- |
| DB unique index | `uq_stores_owner_id_one_storefront on public.stores (owner_id)` — atomic, makes concurrent duplicate provisioning impossible. Applies only to `stores`; `projects` and future `feasibility_attempts` are not constrained. |
| DB guard trigger | `trg_stores_provisioning_eligibility` (BEFORE INSERT) rejects new stores for `draft` / `preliminary_ready` projects (`P0001`). Existing stores remain editable (insert-only trigger). |
| Server resolution (`resolveProjectStore`) | Reuses the project-linked store; rejects an existing owner storefront on another project with 409 + `existing_store_id`/`existing_store_slug`; rejects legacy duplicate owner stores with 409 requiring manual resolution (no auto-selection); blocks provisioning for draft/preliminary projects with 409; handles 23505 races by reusing the same-project winner, returning 409 for an owner race, or retrying the next slug candidate. |
| Theme persistence (`saveThemeConfiguration`) | Same owner/status gates before `createStore`; maps owner-uniqueness `23505` to a 409 conflict; existing storefront remains editable and published-store guard is preserved. |
| Audit safety | Offline audit script and SQL are read-only; script rejects non-local database hosts. |

## 6. Known limitations

- The live production audit has not been run and its findings are unknown; the fixture results above must not be presented as production data.
- The migration has not been applied to any database in this session; PostgreSQL runtime behavior (index creation, trigger, 23505 handling under concurrency) is verified by static assertions and in-process fakes, not against a live local Postgres instance.
- Existing pre-B2 records linked to draft/preliminary projects are retained as required; only new provisioning is blocked.

## 7. Phase B2 verification status

- Added automated tests: `tests/phase-b2-one-storefront.test.mjs` (10 tests) covering eligibility constants, reuse/ownership, draft/preliminary gate, one-store success + admin, second-store conflict + legacy duplicates, race/slug/error handling, theme persistence gates, migration invariants, read-only audit SQL/script + non-local host refusal, route/source wiring.
- Fixtures: `tests/fixtures/b2-storefront-audit-stores.json`, `tests/fixtures/b2-storefront-audit-projects.json`.
- Awaiting: dev/test or approved read-only database audit, production migration approval, and RLS/database integration verification against a real Postgres instance.

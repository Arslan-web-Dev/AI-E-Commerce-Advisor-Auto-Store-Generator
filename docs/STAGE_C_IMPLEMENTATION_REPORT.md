# Stage C — Implementation Report (Phases B1–B6)

**Status:** Implementation complete locally; verification complete for all executable suites (see `docs/STAGE_D_VERIFICATION_REPORT.md`).
**Migration state:** Four new migration files were **prepared only**. No migration has been applied to production or to any hosted database.
**Authorization boundaries respected:** no production database access, no production migrations, no git commit/push/merge, no deployment, no experimental ML model activation or governance change. Existing Module 8 (storefront, SEO, administration) remains intact.

---

## 1. Summary of phases

| Phase | Business rule(s) | Implementation status | Migration prepared (not applied) | Automated tests |
| --- | --- | --- | --- | --- |
| B1 — Preliminary assessment gate | BR-04 | Complete | `supabase/migrations/20261222000000_phase_b1_preliminary_assessment.sql` | `tests/phase-b1-preliminary.test.mjs` — pass |
| B2 — One storefront per owner | BR-03 | Complete | `supabase/migrations/20261222000100_phase_b2_one_storefront_per_owner.sql` | `tests/phase-b2-one-storefront.test.mjs` — 10 pass |
| B3 — Aggregation snapshots, reuse and versioned reports | BR-05, BR-06 | Complete | `supabase/migrations/20261222000200_phase_b3_snapshots_versioned_reports.sql` | `tests/phase-b3-snapshots-versioned-reports.test.mjs` — 24 pass |
| B4 — Separate feasibility attempts | BR-02, BR-07 | Complete | `supabase/migrations/20261222000300_phase_b4_feasibility_attempts.sql` | `tests/phase-b4-feasibility-attempts.test.mjs` — 29 pass |
| B5 — Reports, history, entrepreneur dashboard, admin inspection | BR-01, BR-07 | Complete | Uses B1/B3/B4 tables (no separate migration) | `tests/phase-b5-reports-dashboard.test.mjs` — 26 pass |
| B6 — Hardening (D-07, D-08, D-09) | BR-01 (authorization), quality/performance/security | Complete | Uses existing Module 8 migration `20261127020000_module8_secure_order_rpcs.sql` (already in repo) | `tests/phase-b6-hardening.test.mjs` — 8 pass |

Full suite: `npm test` — **228 tests, 228 pass, 0 fail**.
Playwright E2E (mocked test double): **3 passed** (`tests/e2e/journey.spec.ts`).

---

## 2. Phase B1 — Preliminary assessment and explicit confirmation gate (BR-04)

### Files added
- `supabase/migrations/20261222000000_phase_b1_preliminary_assessment.sql`
  - Adds `preliminary_ready` to `public.project_status`.
  - Creates `public.preliminary_assessments` (immutable per-version rows: version, engine, label `PRELIMINARY`, score 0–100, `score_kind = preliminary_input_readiness`, verified/missing information, assumptions, deterministic estimates, risks, limitations, recommendations, financial result, provenance).
  - Adds `preliminary_assessment_id`, `preliminary_confirmed_at`, `preliminary_confirmed_by`, `preliminary_confirmed_category` to `public.projects`.
  - Enables and forces RLS. Owner-or-admin read, owner-scoped insert only (no update/delete policies — append-only history).
  - Updates `projects_owner_update` policy to allow edits only while `draft` or `preliminary_ready` (editing a preliminary-ready project resets confirmation in the route).
  - Replaces `submit_project_for_feasibility` so a persisted preliminary assessment **and** explicit confirmation are required at the database layer.
  - Adds `confirm_project_for_feasibility(p_project_id, p_confirmed_category)` which records the confirmation and delegates to the guarded submit RPC atomically.
- `apps/backend/src/lib/feasibility/preliminary.ts` — deterministic preliminary engine (`PRELIMINARY_ASSESSMENT_VERSION = 'preliminary-v1'`, `PRELIMINARY_LABEL = 'PRELIMINARY'`, `PRELIMINARY_SCORE_KIND = 'preliminary_input_readiness'`, `buildPreliminaryAssessment`, `extractFinancialInputs`, `isCategoryConfirmationMatch`). It never calls external market/ML providers and is explicitly labelled preliminary.
- `apps/backend/src/app/api/projects/[id]/preliminary/route.ts` — `GET` latest preliminary assessment for the project (owner or admin via `requireProjectAccess`).
- `apps/backend/src/app/api/projects/[id]/confirm/route.ts` — `POST` explicit confirmation. Owner-only; requires `{ confirmed: true, confirmed_category }` matching the project category; invokes `confirm_project_for_feasibility`; only then starts Smart Data Aggregation (`runDataCollection`) and links/confirms the B4 attempt. Idempotent for already-submitted projects.
- `apps/frontend/src/components/feasibility/PreliminaryAssessmentPanel.tsx` — displays the labelled preliminary assessment with verified/missing/assumed/estimated/risk/limitation sections and an explicit confirmation control.

### Files modified
- `apps/backend/src/app/api/projects/[id]/submit/route.ts` and `apps/backend/src/app/api/projects/[id]/route.ts` — submission produces the preliminary assessment and stops at `preliminary_ready`; detailed aggregation is reachable only through the confirm route.
- `apps/frontend/src/components/wizard/BusinessIdeaWizard.tsx`, `apps/frontend/src/app/projects/page.tsx` and project/feasibility views — show the preliminary stage and require explicit confirmation before detailed analysis.

### Tests added
- `tests/phase-b1-preliminary.test.mjs` — covers deterministic preliminary engine and independence from providers, submit-produces-preliminary-only, confirmation gate (route + RPC + UI), and preservation of existing validation invariants.

### Risks / notes
- Database confirmation gate is enforced in the RPC; PostgreSQL runtime behavior was not executed locally (see Stage D "Not tested").

---

## 3. Phase B2 — One storefront per entrepreneur (BR-03)

Full audit and resolution procedure: `docs/storefront-ownership-audit-b2.md`.

### Files added
- `supabase/migrations/20261222000100_phase_b2_one_storefront_per_owner.sql`
  - Fail-closed duplicate preflight that raises an exception if any owner already has multiple storefronts (no automatic deletion, merge or selection).
  - `create unique index uq_stores_owner_id_one_storefront on public.stores (owner_id)` — atomic DB-level uniqueness.
  - `BEFORE INSERT` trigger `trg_stores_provisioning_eligibility` / `enforce_store_provisioning_eligibility` blocking new storefronts for `draft` and `preliminary_ready` projects; insert-only so existing stores remain editable.
- `scripts/audit-storefront-ownership.mjs` — read-only offline audit report generator; refuses non-local `--local-db` hosts.
- `supabase/manual/b2_storefront_duplicate_audit.sql` — strictly read-only audit SQL for an approved environment.
- `tests/fixtures/b2-storefront-audit-stores.json`, `tests/fixtures/b2-storefront-audit-projects.json` — synthetic fixtures for offline audit validation.
- `apps/backend/src/app/api/projects/[id]/store/route.ts` — project-scoped storefront resolution/provisioning entry point (delegates to `resolveProjectStore`).
- `docs/storefront-ownership-audit-b2.md` — audit, manual duplicate-resolution procedure and limitations.

### Files modified
- `apps/backend/src/lib/store-management/project-store.ts` — same-project reuse; 409 conflict with `existing_store_id`/`existing_store_slug` when the owner has a storefront on another project; explicit 409 for legacy duplicate owner stores (manual resolution required); draft/preliminary provisioning blocked; `23505` race handling.
- `apps/backend/src/lib/store-management/theme.ts` — same owner/status gates and 409 mapping on theme-driven store creation; existing storefronts remain editable.
- Existing Module 8 storefront, SEO, publication, admin and order-management functionality preserved unchanged in scope.

### Tests added
- `tests/phase-b2-one-storefront.test.mjs` — 10 tests covering eligibility constants, reuse/ownership, draft/preliminary gate, one-store success, second-store conflict, legacy duplicates, concurrency/race handling, theme persistence gates, migration invariants, read-only audit tooling and non-local host refusal.

### Risks / notes
- Live duplicate audit was not executed (production not authorized). Migration runtime behavior is validated by static assertions and in-process fakes, not a live Postgres instance.

---

## 4. Phase B3 — Aggregation snapshots, reuse with TTL, failed-refresh preservation and versioned reports (BR-05, BR-06)

### Files added
- `supabase/migrations/20261222000200_phase_b3_snapshots_versioned_reports.sql`
  - Creates `public.aggregation_snapshots` (`status` in `staged|active|superseded|failed`; `validation_status` in `pending|valid|partial|empty|invalid`; scope columns `scope_key/category/city/district/area/lat/lng/radius_km`; counts/freshness/missing/validation errors/warnings/provenance; `has_stale_data`; `expires_at`).
  - `uq_aggregation_snapshots_run` (one snapshot per collection run) and `uq_aggregation_snapshots_active_project` (at most one active snapshot per project).
  - Forced RLS with owner/admin select/insert/update via `can_access_project`; no DELETE policy.
  - Adds snapshot linkage columns to collection, processing and feasibility runs, plus `report_version` and `report_metadata` on `project_feasibility_runs`.
  - Adds `activate_aggregation_snapshot` RPC to atomically supersede the old active snapshot while preserving it.
- `apps/backend/src/lib/data-collection/snapshot.ts` — snapshot scope builder, payload validation (`validateAggregationPayload`), activation decision (`decideSnapshotActivation`), reuse check (`isSnapshotReusable`, 24 h TTL `AGGREGATION_SNAPSHOT_TTL_HOURS = 24`), freshness state (`snapshotFreshnessState`), persistence/finalization helpers and reuse outcome payload (`snapshotReuseOutcome`).

### Files modified
- `apps/backend/src/lib/data-collection/orchestrator.ts` and `apps/backend/src/app/api/projects/[id]/collection/route.ts`, `market-data/route.ts`, `competitors/route.ts`, `costs/route.ts`
- `apps/backend/src/app/api/projects/[id]/process/route.ts`, `processing-runs/route.ts`
- `apps/backend/src/app/api/projects/[id]/feasibility/route.ts`, `advisory/route.ts`, `advisory/simulation/route.ts`, `features/route.ts`
- These routes now accept/forward `attempt_id`, link runs to the active snapshot and expose freshness/provenance/missing-data disclosures. Versioned reports include the producing snapshot and attempt references.

### Reuse and failed-refresh rules implemented
- Reuse only when the active snapshot matches the same `scope_key`, is `valid` or `partial`, and has not exceeded 24 h.
- Activation decision:
  - `empty`/`invalid` never activates; if a previous active snapshot exists it is preserved.
  - A `partial` refresh for the **same scope** never replaces the active snapshot.
  - A usable snapshot for a new scope activates and supersedes (preserves) the previous one.
  - A complete validated snapshot activates and supersedes the previous one.
- All responses disclose freshness, stale state, missing data and snapshot validation status.

### Tests added
- `tests/phase-b3-snapshots-versioned-reports.test.mjs` — 24 tests covering scope/validation, TTL/reuse, activation/supersession, failed-refresh preservation, snapshot RLS/indices/RPC migration invariants, versioned report linkage and route integration.

### Risks / notes
- Snapshot activation under real concurrent PostgreSQL sessions was not executed locally.

---

## 5. Phase B4 — Separate `feasibility_attempts` entity (BR-02, BR-07)

### Files added
- `supabase/migrations/20261222000300_phase_b4_feasibility_attempts.sql`
  - Creates `public.feasibility_attempts` with immutable input snapshot fields, lifecycle status (`draft|preliminary_ready|submitted|analyzing|completed|failed`), links to preliminary assessment / collection run / snapshot / processing run / feasibility report / advisory report / legacy report, result summaries, provenance/freshness/missing-data and timestamps.
  - `uq_feasibility_attempts_project_number` and lookup indexes.
  - Non-destructive backfill creates one attempt per legacy project (no project/report row updated or deleted). Runs before RLS is forced.
  - Forced RLS: select via `can_access_project` (owner or admin), insert/update owner-only, no DELETE policy.
  - Trigger `enforce_feasibility_attempt_immutability`: identity/input snapshot immutable; links/results write-once; failed attempts immutable; completed attempts may only append advisory metadata/version refs.
  - Adds nullable `attempt_id` to `preliminary_assessments`, `aggregation_snapshots`, `project_collection_runs`, `project_processing_runs`, `project_feasibility_runs`, `project_advisory_reports`, `feasibility_reports`.
  - RPCs `create_feasibility_attempt(p_project_id, p_inputs)` (atomic monotonic attempt number under project row lock) and `confirm_feasibility_attempt(p_attempt_id, p_confirmed_category)`.
- `apps/backend/src/lib/attempts/feasibility-attempt.ts` — attempt service: sanitize/build immutable inputs, map attempt to project, list/get/create/transition/link/confirm/sync/fail/ensure/resolve/compare helpers, `ATTEMPT_ANALYSIS_VERSION = 'attempt-v1'`, allowed status transitions, comparison fields (2–5 attempts), graceful `unavailable` handling when the B4 table/columns/RPCs are not yet migrated.
- APIs:
  - `GET/POST /api/projects/[id]/attempts` — list (owner-or-admin) / create new attempt (owner-only, supports `retry_of_attempt_id`; unlimited attempts; history never overwritten).
  - `GET /api/projects/[id]/attempts/[attemptId]` — attempt detail with linked preliminary, snapshot, collection/processing runs, feasibility report and advisory report plus disclosures.
  - `POST /api/projects/[id]/attempts/[attemptId]/preliminary` — owner-only; validates immutable inputs, generates deterministic preliminary assessment, links it to the attempt; never starts collection.
  - `POST /api/projects/[id]/attempts/[attemptId]/confirm` — owner-only; explicit `confirmed: true` + matching category; confirmation RPC then starts attempt-scoped Smart Data Aggregation.
  - `GET /api/projects/[id]/attempts/compare?ids=...` — compares 2–5 attempts without mutation.
- Frontend:
  - `apps/frontend/src/app/projects/[id]/attempts/page.tsx` — attempt history.
  - `apps/frontend/src/app/projects/[id]/attempts/[attemptId]/page.tsx` — attempt detail/history view.

### Files modified
- `apps/backend/src/lib/data-collection/orchestrator.ts`, `apps/backend/src/app/api/projects/[id]/confirm/route.ts`, `submit/route.ts`, `collect/route.ts`, `process/route.ts`, `feasibility/route.ts`, `advisory/route.ts` — pipeline threads `attempt_id`, syncs attempt status/links, and marks attempts failed on pipeline errors.
- `apps/frontend/src/types/project.ts`, `apps/frontend/src/lib/reports/download.ts` — attempt/report types and download helper.
- `tests/module2-wizard-project.test.mjs`, `tests/module3-smart-aggregation.test.mjs` and related project/feasibility tests — updated for the preliminary gate and attempt linkage while preserving existing assertions.

### Tests added
- `tests/phase-b4-feasibility-attempts.test.mjs` — 29 tests covering immutable input snapshot, monotonic numbering, status transitions, immutability trigger migration, RLS policies, per-attempt preliminary/confirm gates, pipeline linkage, comparison, backfill, graceful unavailable/legacy handling and route authorization.

### Risks / notes
- The attempts UI lists/detail/report views but does not include a dedicated "create new attempt" button; additional attempts are created through the owner-authenticated `POST /api/projects/[id]/attempts` API (used by the E2E journey). Tracked as a known limitation.

---

## 6. Phase B5 — Reports, history, entrepreneur dashboard and admin inspection

### Files added
- `apps/backend/src/lib/reports/feasibility-reports.ts` — report document builders (`report-export-v1`, `PRELIMINARY`/`DETAILED` labels, disclaimers, missing-data/freshness disclosures, controlled CSV flattening, filename/content-type/disposition helpers). Detailed exports are restricted to allowed scoring modes (`provisional_mcda`, `unavailable`); supervised-model rows are refused.
- `apps/backend/src/lib/reports/dashboard.ts` — `buildDashboardMetrics` (`dashboard-metrics-v1`) and `buildAdminInspection`.
- `apps/backend/src/app/api/projects/[id]/reports/export/route.ts` — read-only `GET` export (`kind=preliminary|detailed`, `format=json|csv|print`, optional `attempt_id`). Owner-or-admin via `requireProjectAccess`; no writes; no service-role client.
- `apps/backend/src/app/api/dashboard/metrics/route.ts` — authenticated dashboard KPIs; non-admin queries filter by `owner_id = user.id` for both projects and attempts; `Cache-Control: no-store`; graceful disclosure if B4 table is not yet migrated.
- `apps/backend/src/app/api/admin/feasibility/route.ts` — admin-only inspection (server-side `profiles.role === 'admin'` check, `no-store`, sampled disclosure at 500 rows, no service-role client).
- Frontend:
  - `apps/frontend/src/app/dashboard/page.tsx` — entrepreneur dashboard.
  - `apps/frontend/src/app/admin/feasibility/page.tsx` — admin feasibility inspection.
  - `apps/frontend/src/components/reports/ReportExportButtons.tsx` — JSON/CSV/print export controls.
  - `apps/frontend/src/lib/reports/download.ts`, `apps/frontend/src/types/reports.ts`.

### Tests added
- `tests/phase-b5-reports-dashboard.test.mjs` — 26 tests covering report document generation/labels/disclosures, supervised export refusal, filename/serialization, export route auth/validation/read-only behavior, dashboard scoping/metrics, admin role enforcement, and frontend wiring.

---

## 7. Phase B6 — Security, performance and quality remediation (D-07, D-08, D-09)

### D-07 — Shared library consolidation
- Added `packages/shared` (`@app/shared`, private, 27 TypeScript modules under `packages/shared/src/lib/**`), exporting `./*` → `./src/*`.
- `@shared/*` path mapping added to `apps/backend/tsconfig.json` and `apps/frontend/tsconfig.json`; `tests/helpers/ts-loader.mjs` resolves `@shared/`.
- Backend (and remaining frontend) `src/lib/**` files are pure re-export shims (`export * from '@shared/lib/...';`).
- Removed dead/duplicate frontend library copies (advisory, ai gateway/providers, analytics, data-collection/processing, finance, providers, scoring, security route helpers, store-management, storefront, theme, visualization legacy files) — 100+ deleted duplicate files; no cosmetic refactor beyond removing duplication.
- Updated affected tests to load shared modules.

### D-08 — Guest-order rate limiting and product-description authorization
- `GUEST_ORDER_RATE_LIMIT = { limit: 10, windowMs: 60_000 }` applied per IP + store slug in `guest-order-route.ts`; returns `429` with `Retry-After` and `{ error: 'Too many orders. Please try again later.' }`. DB RPC `RATE_LIMITED`/`RATEL...` symbolic codes map to `429`.
- Guest order lookup route rate limit (`30/min` per IP) with `Retry-After`.
- Product-description route now requires authentication (anonymous `401`), store ownership or admin (`403` for non-owner non-admin, `404` for missing store or foreign product), scopes product lookup by `store_id`, and delegates to `generateProductDescription`. Authorization is checked before AI gateway/dependencies; AI responses remain `requiresReview: true`.
- Existing Module 8 migration `supabase/migrations/20261127020000_module8_secure_order_rpcs.sql` already contains `store_order_rate_limits` forced RLS and RPC checks.

### D-09 — Lint, parallel fetch, accessibility/performance, E2E framework
- Feasibility page now uses a single `Promise.all([...])` block for its seven endpoint fetches (including `loadCompetitorPages`).
- `next/image` used for storefront/admin imagery; root layout font uses `display=swap` and `no-page-custom-font`.
- Root, frontend and backend lint are clean (no errors/warnings; root prints a benign "Pages directory not found" eslint info message for `no-html-link-for-pages`).
- Playwright E2E framework added: `playwright.config.ts`, `tests/e2e/*` (mock server on port 3999, frontend dev server on port 3000, labelled mock responses `mock: true` / `E2E mock test double (mocked — not real market data)`), `package.json` scripts `test:e2e` / `test:e2e:headed`, `.gitignore` Playwright artefacts.
- `apps/frontend/next.config.ts` updated: `outputFileTracingRoot` and `turbopack.root` both set to repo root (monorepo dependency resolution for `next dev`), `allowedDevOrigins: ["127.0.0.1", "localhost"]` (Playwright-driven dev server). Production build remains `next build --webpack`.
- E2E hydration fix: `openHydrated()` waits for `networkidle` after `domcontentloaded` before typing into SSR-rendered controlled inputs.
- Unit tests: `tests/phase-b6-hardening.test.mjs` — 8 pass.

---

## 8. Files changed — quick inventory

### New migrations (prepared, not applied)
- `supabase/migrations/20261222000000_phase_b1_preliminary_assessment.sql`
- `supabase/migrations/20261222000100_phase_b2_one_storefront_per_owner.sql`
- `supabase/migrations/20261222000200_phase_b3_snapshots_versioned_reports.sql`
- `supabase/migrations/20261222000300_phase_b4_feasibility_attempts.sql`

### New shared package
- `packages/shared/package.json` and `packages/shared/src/lib/**` (27 files)

### New backend modules / routes
- `apps/backend/src/lib/attempts/feasibility-attempt.ts`
- `apps/backend/src/lib/feasibility/preliminary.ts`
- `apps/backend/src/lib/data-collection/snapshot.ts`
- `apps/backend/src/lib/reports/feasibility-reports.ts`
- `apps/backend/src/lib/reports/dashboard.ts`
- `apps/backend/src/app/api/projects/[id]/preliminary/route.ts`
- `apps/backend/src/app/api/projects/[id]/confirm/route.ts`
- `apps/backend/src/app/api/projects/[id]/store/route.ts`
- `apps/backend/src/app/api/projects/[id]/attempts/**`
- `apps/backend/src/app/api/projects/[id]/reports/export/route.ts`
- `apps/backend/src/app/api/dashboard/metrics/route.ts`
- `apps/backend/src/app/api/admin/feasibility/route.ts`

### New frontend modules / pages
- `apps/frontend/src/app/dashboard/page.tsx`
- `apps/frontend/src/app/admin/feasibility/page.tsx`
- `apps/frontend/src/app/projects/[id]/attempts/page.tsx`
- `apps/frontend/src/app/projects/[id]/attempts/[attemptId]/page.tsx`
- `apps/frontend/src/components/feasibility/PreliminaryAssessmentPanel.tsx`
- `apps/frontend/src/components/reports/ReportExportButtons.tsx`
- `apps/frontend/src/lib/reports/download.ts`
- `apps/frontend/src/types/reports.ts`

### Tests and tooling
- `tests/phase-b1-preliminary.test.mjs` through `tests/phase-b6-hardening.test.mjs`
- `tests/e2e/**` + `playwright.config.ts`
- `scripts/audit-storefront-ownership.mjs`
- `supabase/manual/b2_storefront_duplicate_audit.sql`
- `tests/fixtures/b2-storefront-audit-stores.json`, `tests/fixtures/b2-storefront-audit-projects.json`

---

## 9. Regressions and risk register

| Risk / regression | Mitigation | Status |
| --- | --- | --- |
| Existing projects without preliminary assessment | B1 only requires preliminary before *new* confirmation; B4 non-destructive backfill creates attempts for legacy projects without deleting/updating history. | Covered by tests; DB backfill not executed. |
| Existing duplicate storefronts | Fail-closed preflight; explicit manual resolution; no auto delete/merge/select. | Documented in `docs/storefront-ownership-audit-b2.md`. |
| Routes called before B4 migration exists | Services detect missing table/column/RPC and return `unavailable` (503) or explicit disclosure instead of crashing; confirm falls back cleanly to pre-B4 flow. | Covered by tests. |
| Guest checkout abuse | 10/min/IP/slug rate limit with `Retry-After`, DB RPC rate-limit mapping. | Covered by tests. |
| Product description data leak | Auth required; owner/admin check; product scoped by `store_id`; AI call after authorization. | Covered by tests. |
| Supervised ML export leakage | Detailed export only allows `provisional_mcda`/`unavailable`; supervised rows refused with 409. | Covered by tests. |
| Existing Module 8 numbering conflict | Existing storefront/SEO/admin Module 8 preserved; new Reports/History/Dashboard documented separately (see architecture doc §7). | Documented. |
| Playwright/dev monorepo resolution | `turbopack.root` + `outputFileTracingRoot` aligned to repo root; dev cache cleared. | Covered by passing E2E. |
| ML pytest mutates `ml-service/data/active_model.json` | Test activates/rolls back stub models in a temp artifacts dir but persists sandbox state to the shared file. Working tree restored to committed state (`active_model_id: null`) after the run. | Follow-up: isolate test state path in a future test-only change. |

---

## 10. Not implemented / deferred

- No production migration application, deployment, commit, push or merge.
- No live database audit or live Postgres RLS integration run (environment not available/authorized).
- No dedicated UI "new attempt" button (attempt creation is API-only).
- No live external-provider calls in E2E (mock test double only; clearly labelled).
- No activation or promotion of experimental ML models; no change to production model configuration or governance decisions.

---

## 11. Phase completion statement

All six implementation phases (B1–B6) are implemented in local source code with prepared migrations and automated test coverage. Phase completion **does not** imply production readiness: applying migrations to a real database, running RLS/database integration tests in an isolated dev/test Supabase environment, and final acceptance remain pending explicit approval and execution.

# Full Project Scope Audit

- Audit date: 2026-12-22
- Repository: `D:\AI-E-Commerce-Advisor-Auto-Store-Generator`
- Product: AI-Powered Business Feasibility Advisor (first major module)
- Runtime versions: Node.js v24.21.0, Next.js 16.3.8, Python 3.14.7 (`.venv`)
- Production Supabase project (read-only inspection only): `rspoyvqyzynqhiyjajbu`
- Authorization honored throughout: no git commit/push/merge, no deployment, no production database migration, no production user mutation, no secret printing, no experimental ML model activation/registration/promotion, no Supabase project switch, no git reset, no fabricated tests/accounts. AI Auto Store Generator work was NOT started.

---

## 1. Approved scope baseline

The approved scope for this audit is the **first major module (AI Business Feasibility Advisor)** across eight functional areas, with the existing storefront/SEO/admin capability preserved and **no work on the future AI Auto Store Generator**:

| # | Functional area | In scope |
| --- | --- | --- |
| 1 | Module 1 - Authentication, roles and RBAC | Register/login/OAuth callback, session middleware, owner/admin isolation, RLS-backed project access |
| 2 | Module 2 - Business wizard and projects | Project creation wizard, category selection, Punjab locality/district selection, business details |
| 3 | Module 3 - Preliminary feasibility | Deterministic PRELIMINARY assessment, known/missing input disclosure, explicit confirmation gate before detailed work |
| 4 | Module 4 - Smart aggregation | Category+locality-specific data collection, TTL reuse, refresh of stale data, previous-valid-snapshot preservation on failed refresh |
| 5 | Module 5 - Feature engineering, scoring and ML governance | Feature engineering, scoring configuration, ML registry/service with governance lock (no experimental model activation) |
| 6 | Module 6 - Competition and rent visualization | Competitor listing/pagination, saturation, rent estimates/budget, map validation, CSV export |
| 7 | Module 7 - AI strategic advisory | Grounded AI advisory generation, provider gateway, prompt hygiene, monitoring |
| 8 | Module 8 - Reports, history and entrepreneur dashboard (new) | Versioned feasibility reports, exports (JSON/CSV/print), attempt history/detail/compare, dashboard metrics, admin feasibility inspection |
| Preserve | Existing storefront/theme/SEO/store-management/admin (legacy Module 7/8/9 docs) | Preserved without deletion/renumbering; additive only |
| Deferred | AI Auto Store Generator | NOT STARTED (must wait for acceptance) |

---

## 2. Files inspected

### 2.1 Root, configuration and shared packages

- `package.json`, `package-lock.json`, `tsconfig.json`, `eslint.config.mjs`, `playwright.config.ts`
- `.env.example`, `.env.local` (variable names only; values never printed), `apps/frontend/next.config.ts`, `apps/backend/next.config.ts`
- `.github/workflows/{ci,backend-ci,frontend-ci,ml-service-ci}.yml`, `render.yaml`
- `packages/shared` (D-07 consolidated modules: finance, scoring/MCDA, data-collection, data-processing, providers, security, store-management, storefront, theme, visualization, AI gateway/providers, analytics, currency, geo, types) and `packages/{constants,contracts,types,validators}`
- `config/`: `category-registry/`, `financial-risk-rules-v1.json`, `module4-scoring.json`, `module5-visualization.json`

### 2.2 Frontend (`apps/frontend/src`)

- App routes: `app/page.tsx`, `app/login/page.tsx`, `app/register`, `app/reset-password`, `app/update-password`, `app/auth/callback`, `app/account/**`, `app/dashboard/**` (new), `app/wizard/**`, `app/projects/**` (including new `projects/[id]/attempts/page.tsx`, `projects/[id]/attempts/[attemptId]/page.tsx`), `app/admin/**` (including new `admin/feasibility/**`), `app/stores/**`, `app/storefront/**`, `app/api/**`
- Components: `components/feasibility/PreliminaryAssessmentPanel.tsx` (new), `components/reports/**` (new), wizard/feasibility/advisory/visualization/storefront components
- Libraries: `lib/api/client.ts`, `lib/supabase/{client,server,middleware}.ts`, `lib/auth/error-messages.ts`, `lib/reports/**` (new), `lib/visualization/*`, `lib/store-management/*`, `lib/theme/*`, `lib/ai/*`, `lib/analytics/*`, `lib/security/*`
- Server entry: `src/proxy.ts` -> `lib/supabase/middleware.ts` (`updateSession`, `sanitizeRedirectPath`)

### 2.3 Backend (`apps/backend/src`)

- Health: `app/api/health/route.ts`, `app/api/v1/health/route.ts`
- Projects/wizard/preliminary/confirm: `app/api/projects/**`, `app/api/projects/[id]/preliminary/route.ts`, `app/api/projects/[id]/confirm/route.ts` (new)
- Attempts: `app/api/projects/[id]/attempts/route.ts`, `[id]/attempts/[attemptId]/route.ts`, `[attemptId]/preliminary/route.ts`, `[attemptId]/confirm/route.ts`, `[id]/attempts/compare/route.ts` (new)
- Reports: `app/api/projects/[id]/reports/**` (new; list, detail, export)
- Dashboard/admin: `app/api/dashboard/metrics/route.ts` (new), `app/api/admin/feasibility/**` (new)
- Data pipeline: `app/api/projects/[id]/collection/**`, `processing/**`, `feasibility/**`, `advisory/**`, `features/**`
- Libraries: `lib/attempts/feasibility-attempt.ts` (new), `lib/feasibility/**` (new), `lib/reports/**` (new), `lib/data-collection/snapshot.ts` (new), `lib/security/*`, `lib/supabase/*`

### 2.4 Database

- `supabase/migrations/` - all 31 pre-existing migrations plus four prepared migrations:
  - `20261222000000_phase_b1_preliminary_assessment.sql`
  - `20261222000100_phase_b2_one_storefront_per_owner.sql`
  - `20261222000200_phase_b3_snapshots_versioned_reports.sql`
  - `20261222000300_phase_b4_feasibility_attempts.sql`
- `supabase/combined_schema.sql`, `supabase/manual/b2_storefront_duplicate_audit.sql`
- `scripts/audit-storefront-ownership.mjs`
- Live production REST/OpenAPI inspection via the Supabase project URL and public keys (read-only; see `SUPABASE_DATABASE_AUDIT.md`)

### 2.5 ML service (`ml-service`)

- `main.py`, `config.py`, `security.py`, `requirements.txt`, `Dockerfile`, `Procfile`, `railway.json`, `run_service.bat`
- `finance/`, `models/`, `trends/`, `governance/`, `artifacts/` (54 top-level artifacts, 56 datasets), `data/` (`active_model.json`, datasets)
- `config/label_approval.json` (`status: BLOCKED`, OI-6)
- Tests: `test_auth_security.py`, `test_ml_pipeline_correctness.py`, `test_phase1_contract.py`, `test_phase2_category_registry.py`, `test_phase3_financial_engine.py`, `test_phase4_ml_reconciliation.py`, `test_pipeline.py`, `test_task12_1_governance.py`
- `Punjab_Full_Dataset_1_748_000_Complete/` (full synthetic dataset ~748 MB, manifest, README)

### 2.6 Tests and scripts inspected

- `tests/*.test.mjs` (44 existing + 6 new phase B1-B6 files), `tests/helpers/ts-loader.mjs`, `tests/fixtures/b2-storefront-audit-*.json`
- `tests/e2e/journey.spec.ts` and the labelled mock double (`mock-server.mjs`, `mock-api.mjs`, `mock-state.mjs`, `mock-builders.mjs`, `mock-supabase.mjs`, `mock-http.mjs`)
- `scripts/verify-module*.mjs`, `scripts/seed-admin.mjs`, `scripts/capture_project_evidence.py`
- `tmp/supabase_audit/{local-pg.mjs,run_migrations.mjs,verify_migrations.mjs,test_b2_preflight.mjs,inspect.mjs}` (audit harness; outside shipped source)

### 2.7 Documentation inspected

- `README.md`, `AGENTS.md`, `CLAUDE.md`, `docs/SRS.md`, `docs/WBS.md`, `docs/BR_01_07_TRACEABILITY_STAGE_CD.md`, `docs/STAGE_C_IMPLEMENTATION_REPORT.md`, `docs/STAGE_D_VERIFICATION_REPORT.md`, `docs/api/*`, `docs/architecture/ATTEMPTS_REPORTS_ARCHITECTURE.md`, `docs/security/ATTEMPTS_REPORTS_AUTHORIZATION_RLS.md`, `docs/testing/STAGE_D_TEST_AND_VERIFICATION_GUIDE.md`, `docs/storefront-ownership-audit-b2.md`, module docs `docs/module-*.md`, `docs/audit/*`

---

## 3. Functional area findings

Status legend: **Implemented** = source/route/UI present; **Tested** = executed automated/manual evidence exists (with environment label); **Gap** = missing or requires external action.

| # | Area | Key implementation evidence | Executed evidence | Status |
| --- | --- | --- | --- | --- |
| 1 | Auth, roles, RBAC | Supabase SSR middleware gate (`lib/supabase/middleware.ts`) protects `/account,/dashboard,/admin,/wizard,/projects,/stores`, fail-closed `configuration_missing`, forced password change, admin role guard, `/login?redirectTo=` sanitization; backend `requireProjectAccess`; RLS policies | live browser smoke: unauth `/dashboard` + `/projects/.../attempts` + `/attempts/[id]` redirect to `/login?redirectTo=...` preserving path; backend `/api/projects`, `/api/dashboard/metrics`, `/api/projects/.../attempts` return 401; E2E owner-isolation test; 22 isolated-PG RLS checks | Implemented + Tested (live smoke, mocked E2E, isolated DB); production login with real user NOT run (no authorized test account) |
| 2 | Wizard / projects | wizard pages, `/api/projects`, category registry (`config/category-registry`), Punjab district/locality model, project detail APIs | test suite `module2-wizard-project`, `geography-pakistan`, E2E journey steps 3; typecheck/lint/build | Implemented + Tested |
| 3 | Preliminary feasibility | `buildPreliminaryAssessment` (`preliminary-v1`, label `PRELIMINARY`), `/api/projects/[id]/preliminary`, `/api/projects/[id]/confirm`, attempt-level preliminary/confirm routes, `PreliminaryAssessmentPanel`, DB RPC gates `submit_project_for_feasibility` / `confirm_project_for_feasibility` | `phase-b1-preliminary` (1), `phase-b4` (29), E2E steps 4-6 + new attempt workflow UI test, isolated DB b1 (8) + b4 gate checks | Implemented + Tested (logic/UI + isolated DB); production B1 applied, B4 pending |
| 4 | Smart aggregation | orchestrator + providers (competitors/costs/regional/trends), TTL/reuse/activation decision (`AGGREGATION_SNAPSHOT_TTL_HOURS=24`, `decideSnapshotActivation`), `aggregation_snapshots` schema/RPC, disclosures | component tests `module3-smart-aggregation`, `phase-b3` (24), isolated DB b3 (5) + concurrency (3) | Implemented + Tested (logic + isolated DB); production B3 pending |
| 5 | Feature engineering, scoring, ML governance | feature engineer, `config/module4-scoring.json`, `config/financial-risk-rules-v1.json`, ML service endpoints (`/health`, `/training-policy`, `/models`, prediction/scoring routes), `label_approval.json` BLOCKED, `active_model.json` `active_model_id: null` | pytest 67 passed; `active_model.json` SHA256 unchanged after run; live ML `/health` healthy with `active_model_id: null`, `label_approval_status: BLOCKED`, `artifact_count: 54`, `datasets_count: 56`; `/training-policy` and `/models` 401 without `x-api-key` | Implemented + Tested; experimental model activation intentionally withheld |
| 6 | Competition & rent visualization | visualization components + config `config/module5-visualization.json`, competitor pagination/table, rent budget/map, saturation, trend analysis, CSV export | tests `module5-competition-visualization`, `module5-pagination-regression`, `module5-rent-query-regression`, `task?` visualization tests; frontend tests 80/80 | Implemented + Tested (unit/static); live data providers require keys/network (not exercised in audit) |
| 7 | AI strategic advisory | AI gateway/router/resilience/providers (Gemini/Groq/OpenAI adapters), prompt hygiene, caching, monitoring; advisory API; E2E mocked advisory step | tests `module6-ai-advisory`, AI gateway tests in `npm test`; E2E journey step 8 (mocked) | Implemented + Tested (logic/mocked); live provider call NOT executed with real credentials during audit |
| 8 | Reports, history, dashboard | `feasibility_attempts` + `aggregation_snapshots` + versioned report metadata, `/api/projects/[id]/attempts*`, `/api/projects/[id]/reports/**`, `/api/dashboard/metrics`, `/api/admin/feasibility/**`, pages `/dashboard`, `/projects/[id]/attempts`, `/projects/[id]/attempts/[attemptId]`, `/admin/feasibility`, report export components | `phase-b4` (29), `phase-b5` (27 incl. new attempt workflow static test), `phase-b6` (8), E2E journey tests incl. new `New Attempt -> PRELIMINARY -> explicit confirm -> prior attempt unchanged` test; isolated DB b4 (15) | Implemented + Tested (mocked E2E + isolated DB); production B3/B4 pending |
| Preserve | Legacy storefront/theme/SEO/admin | existing Module 7/8/9 routes/libs unchanged; additive B2 unique index + provisioning trigger | all existing module/task tests pass in `npm test` (229) and `test:frontend` (80) | Preserved |
| Deferred | AI Auto Store Generator | none | n/a | Not started (by rule) |

---

## 4. Scope gaps found and closed during this audit

| Gap | Resolution | Verification |
| --- | --- | --- |
| No UI control to create a new independent feasibility attempt (only API) | Added **New Attempt** button + error handling on `/projects/[id]/attempts` (`handleCreateAttempt` -> `POST /api/projects/[id]/attempts`) and an attempt workflow panel on `/projects/[id]/attempts/[attemptId]` (Generate PRELIMINARY, explicit confirmation checkbox + Confirm, Retry for failed attempts) | static regression test in `tests/phase-b5-reports-dashboard.test.mjs`; new Playwright test 4 in `tests/e2e/journey.spec.ts`; 4/4 E2E passed |
| E2E mock used attempt status `'created'`, which is not in the real DB enum (`draft, preliminary_ready, submitted, analyzing, completed, failed`) | Updated mock to `'draft'` in `tests/e2e/mock-api.mjs` (4 places) and `tests/e2e/mock-state.mjs` default | new E2E attempt workflow test passes; mock now renders the same workflow panel as the real backend |
| ML pytest mutated `ml-service/data/active_model.json` via stub activation tests | Test isolation: `ml-service/test_phase4_ml_reconciliation.py` redirects `ACTIVE_MODEL_STATE_PATH` to a temp dir and restores in `finally` | pytest 67 passed; `active_model.json` SHA256 `E18D914B99299A922347529354A31A12282C7C3C69F8DAF50A776B71A6C40FE8` unchanged; `git status` clean for that file |
| Migration verification harness assertion gaps | Fixed count assertion and added concurrency checks in `tmp/supabase_audit/verify_migrations.mjs`; added `tmp/supabase_audit/test_b2_preflight.mjs` | isolated PostgreSQL 17.12: `verify_migrations` 124/124 pass; B2 preflight 11/11 pass |

---

## 5. Scope defects / limitations remaining

| Item | Severity | Nature |
| --- | --- | --- |
| Production database has B1 applied (table `preliminary_assessments`/RPCs present), but B2/B3/B4 are NOT applied (live `feasibility_attempts`, `aggregation_snapshots` return PGRST205/404) | External blocker | Production migration is NOT authorized; B2 also fails closed until the existing duplicate storefront owner is resolved |
| Production duplicate storefront data: owner `427bf0c7-6f58-4f22-ab35-a04652f4be75` has 2 draft stores (`f2dfca9f-...` slug `grocery--gourmet-foo-gmve3`, no project; `8fe623ea-...` slug `grocery-gourmet-fo-dd043a570`, project `dd043a57-...`) | External blocker | Read-only audit; no deletion/merge/reassignment performed (forbidden by BR-03 and authorization) |
| Authenticated end-to-end browser journey was not run against the live production Supabase because no authorized test account exists and fabricating accounts / mutating production user data is prohibited | External blocker | Full journey executed in mocked E2E + isolated DB; live smoke covered public pages, auth gates, protected API 401s, responsive layout |
| Hosted Supabase dev branch / DB password / Supabase CLI login unavailable | External blocker | Migrations verified on local embedded PostgreSQL instead |
| Intermittent dev-only React hydration attribute warning on `/login?redirectTo=...` (3 occurrences in first live smoke run, not reproduced in targeted reruns) | P3 minor | Cosmetic dev console warning; page renders and redirect target is preserved; production build exits 0. Documented in `REMEDIATION_PLAN.md` |
| AI providers (Gemini/Groq) live calls not executed in audit (no external call/credential verification done to respect access boundaries and avoid side effects) | P3 residual risk | Gateway/mocked tests pass; keys exist in `.env.local` (not printed) |
| ML experimental models remain unactivated (`active_model_id: null`, label approval BLOCKED) | By design | Governance constraint preserved, not a defect |

---

## 6. Files modified during this audit (Phases 0-13)

All local source changes are uncommitted (commits not authorized). Changes fall into two groups:

### 6.1 Audit-session changes (Phases 8-11)

- `apps/frontend/src/app/projects/[id]/attempts/page.tsx` - added New Attempt action/error/redirect
- `apps/frontend/src/app/projects/[id]/attempts/[attemptId]/page.tsx` - added attempt workflow panel (generate preliminary, explicit confirm, retry)
- `tests/e2e/mock-api.mjs`, `tests/e2e/mock-state.mjs` - attempt status fidelity (`'created'` -> `'draft'`)
- `tests/e2e/journey.spec.ts` - added 4th Playwright test for the attempt workflow UI
- `tests/phase-b5-reports-dashboard.test.mjs` - added static regression test for attempt workflow controls
- `ml-service/test_phase4_ml_reconciliation.py` - temp isolation of `active_model.json` state path
- `tmp/supabase_audit/verify_migrations.mjs`, `tmp/supabase_audit/test_b2_preflight.mjs` - harness corrections/additions (audit tooling, not shipped source)
- `tmp/audit_live_browser.mjs`, `tmp/audit_hydration_debug*.mjs`, `tmp/audit_start_service.ps1`, `tmp/audit_probe_services.ps1` and evidence/log files under `tmp/` (audit tooling)
- `docs/audit/**` - this report set and live screenshots

### 6.2 Pre-existing uncommitted Stage C/D implementation present at audit start

The working tree already contained the Stage B/C/D implementation (not yet committed because commits are not authorized): backend routes/libs for preliminary, attempts, reports, dashboard, admin feasibility; frontend pages/components for dashboard, attempts, reports, admin feasibility; four prepared migrations; `packages/shared` consolidation; six phase test files; `tests/e2e/**`; Stage C/D docs. These were inspected, exercised and verified in this audit rather than re-authored.

`ml-service/data/active_model.json` and all production data/configuration were left unchanged.

---

## 7. Verification summary (detail in companion reports)

| Check | Result | Evidence |
| --- | --- | --- |
| TypeScript typecheck (frontend + backend) | exit 0 | `tmp/audit_typecheck_after_p8.out` |
| ESLint root / frontend / backend | exit 0 each (root emits benign Pages-directory info) | session output |
| Node test suite `npm test` | 229/229 passed | `tmp/audit_npm_test_after_p8.out` |
| `npm run test:frontend` | 80/80 passed | `tmp/audit_test_frontend.out` |
| `npm run test:backend` | 229/229 passed | `tmp/audit_test_backend.out` |
| Production build `npm run build` | exit 0 | `tmp/audit_build_after_p8.out` |
| ML pytest | 67 passed, 17 warnings | `tmp/audit_pytest_after_p8.out` |
| Playwright E2E (labelled mock double) | 4/4 passed (1.9 m) | `tmp/e2e_run_after_p8.out` |
| Isolated PostgreSQL migration + RLS verification | 124/124 passed | `tmp/supabase_audit/verify_migrations.out.txt` |
| B2 fail-closed duplicate preflight verification | 11/11 passed | `tmp/supabase_audit/test_b2_preflight.out.txt` |
| Live services smoke + browser checks | all 9 steps pass | `tmp/audit_live_browser_result.json`, `docs/audit/screenshots/` |

---

## 8. Conclusion

All eight functional areas and the preserve-existing-storefront constraint are implemented in the working tree and verified by executed logic/route/UI/static tests, a labelled mocked E2E journey, an isolated PostgreSQL 17.12 database (migrations + RLS + concurrency), a production read-only database inspection, and a live browser smoke of the running application. The approved scope is **not yet fully accepted in production** because production migrations B2/B3/B4 are not authorized/applied, a real production duplicate-storefront record must be resolved manually before B2 can apply, and the authenticated live production browser journey could not be executed without an authorized test account. The AI Auto Store Generator has not been started.

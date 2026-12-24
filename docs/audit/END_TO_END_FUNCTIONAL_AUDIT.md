# End-to-End Functional Audit

- Audit date: 2026-12-22
- Scope: executed automated tests, isolated-database tests, live service startup/health, live browser smoke, and labelled mocked browser journey.
- Evidence labelling used throughout: **unit/logic/static** | **mocked E2E** (labelled test double, not real data) | **isolated DB** (local embedded PostgreSQL, not hosted Supabase) | **live read-only smoke** (real services running locally, no production writes).

---

## 1. Running services (kept running)

| Service | URL | Process (PID) | Health evidence |
| --- | --- | --- | --- |
| Frontend (Next.js 16.3.8 dev, Turbopack) | `http://127.0.0.1:3000` | `node` PID 20488 (wrapper PID 16556) | `/` 200, `/login` 200, `/login?mode=signup` 200 |
| Backend (Next.js API dev) | `http://127.0.0.1:3001` | `node` PID 7408 (wrapper PID 8172) | `/api/health` 200, `/api/v1/health` 200; protected `/api/projects`, `/api/dashboard/metrics`, `/api/projects/[id]/attempts` 401 without auth |
| ML service (FastAPI/uvicorn) | `http://127.0.0.1:8000` | `python.exe` PID 3388 (wrapper PID 17096) | `/health` 200 `{status: healthy, version: 2.0.0-fr4, active_model_id: null, datasets_count: 56, artifact_count: 54, label_approval_status: BLOCKED}`; `/training-policy` and `/models` 401 without `x-api-key` |

- Frontend compiled with `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:3001` (verified inlined in `apps/frontend/.next/dev/server/chunks/ssr/*.js`).
- Root `.env.local` values were loaded into process env without printing values.
- Port inspection (`Get-NetTCPConnection -State Listen -LocalPort 3000,3001,8000`) showed exactly one listener per port; no unrelated process was terminated.
- Logs: `tmp/audit_frontend.out.log`, `tmp/audit_backend.out.log`/`.err.log`, `tmp/audit_ml.out.log`/`.err.log`; PID files `tmp/audit_*.pid`.

### 1.1 Exact restart commands (PowerShell, from repo root)

```powershell
# Frontend (port 3000)
powershell -NoProfile -ExecutionPolicy Bypass -File tmp\audit_start_service.ps1 `
  -WorkDir "D:\AI-E-Commerce-Advisor-Auto-Store-Generator\apps\frontend" `
  -Command "npm run dev" `
  -ExtraEnv "NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:3001"

# Backend (port 3001)
powershell -NoProfile -ExecutionPolicy Bypass -File tmp\audit_start_service.ps1 `
  -WorkDir "D:\AI-E-Commerce-Advisor-Auto-Store-Generator\apps\backend" `
  -Command "npm run dev"

# ML service (port 8000)
powershell -NoProfile -ExecutionPolicy Bypass -File tmp\audit_start_service.ps1 `
  -WorkDir "D:\AI-E-Commerce-Advisor-Auto-Store-Generator\ml-service" `
  -Command "& 'D:\AI-E-Commerce-Advisor-Auto-Store-Generator\.venv\Scripts\python.exe' -m uvicorn main:app --host 127.0.0.1 --port 8000"
```

Direct equivalents (after loading `.env.local` into the environment with `tmp\audit_env.ps1`):
- Frontend: `npm run dev:frontend` (with `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:3001`)
- Backend: `npm run dev:backend`
- ML: from `ml-service`: `.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000`

Service probe script: `powershell -NoProfile -ExecutionPolicy Bypass -File tmp\audit_probe_services.ps1`.

---

## 2. Test battery results (executed after final Phase 8 fixes)

| Check | Command | Result | Evidence file |
| --- | --- | --- | --- |
| TypeScript typecheck | `npm run typecheck` | exit 0 (frontend + backend) | `tmp/audit_typecheck_after_p8.out` |
| ESLint root | `npm run lint` | exit 0 (benign `Pages directory cannot be found` info) | session output |
| ESLint frontend | `npm --prefix apps/frontend run lint` | exit 0 | session output |
| ESLint backend | `npm --prefix apps/backend run lint` | exit 0 | session output |
| Node test suite | `npm test` | **229 tests, 229 pass, 0 fail** (7.1 s) | `tmp/audit_npm_test_after_p8.out` |
| Frontend unit tests | `npm run test:frontend` | **80 tests, 80 pass** | `tmp/audit_test_frontend.out` |
| Backend unit tests | `npm run test:backend` | **229 tests, 229 pass** | `tmp/audit_test_backend.out` |
| Production build | `npm run build` | exit 0 (frontend `next build --webpack` + backend build) | `tmp/audit_build_after_p8.out` |
| ML pytest | `.venv\Scripts\python.exe -m pytest ml-service -q` | **67 passed, 17 warnings** (44.73 s) | `tmp/audit_pytest_after_p8.out` |
| Playwright E2E | `npm run test:e2e` | **4 passed** (1.9 m) | `tmp/e2e_run_after_p8.out` |
| Isolated DB migrations + RLS | `node tmp/supabase_audit/run_migrations.mjs` then `verify_migrations.mjs` | **35/35 migrations applied; 124/124 checks pass** | `tmp/supabase_audit/migration_run_supabase_local.json`, `verify_migrations.out.txt` |
| B2 fail-closed preflight | `node tmp/supabase_audit/test_b2_preflight.mjs` | **11/11 pass** | `tmp/supabase_audit/test_b2_preflight.out.txt` |
| Live read-only browser smoke | `node tmp/audit_live_browser.mjs` | **9/9 steps pass** | `tmp/audit_live_browser_result.json`, `tmp/audit_live_browser.out` |

ML governance check after pytest: `ml-service/data/active_model.json` SHA256 `E18D914B99299A922347529354A31A12282C7C3C69F8DAF50A776B71A6C40FE8` unchanged, `git status` clean for the file.

---

## 3. Environment classification of tests (no mock success claimed as live integration)

| Category | What ran | Not proof of |
| --- | --- | --- |
| Unit / logic / static (Node test suite, frontend/backend tests) | Service logic, validators, route guards, SQL invariants via static assertions, UI markers | Live database policies, live external providers |
| Mocked E2E (Playwright + `tests/e2e/mock-server.mjs`) | Complete 18-step entrepreneur journey, owner isolation, loading/error/retry, mobile layout, attempt workflow UI; every response tagged `mock: true` / `E2E mock test double (mocked — not real market data)` | Production Supabase behavior, real market data, real AI provider responses |
| Isolated DB (embedded PostgreSQL 17.12) | All 35 migrations, RLS policies under `anon`/`authenticated` roles with JWT claim shims, RPC gates, triggers, constraints, concurrency | Hosted Supabase PostgREST/GoTrue integration, production data state |
| Live read-only smoke (real running services + production Supabase read path) | Public pages, auth-gate redirects, protected API 401s, ML health/auth, mobile layout | Authenticated production journey (no authorized test account; not fabricated) |
| Live authenticated production browser journey | **NOT RUN** | — |

---

## 4. Browser testing — live services (Phase 11 partial, read-only)

Script: `tmp/audit_live_browser.mjs` (system Chrome via Playwright `channel: 'chrome'`, headless; desktop 1440x900 and mobile 390x844). Result JSON: `tmp/audit_live_browser_result.json`.

| Step | Result | Detail | Screenshot |
| --- | --- | --- | --- |
| home | PASS | HTTP 200, title `FeasibilityAdvisor | Business Feasibility & E-Commerce Planning`, H1 `Turn a business idea into a confident launch plan.` | `docs/audit/screenshots/live-01-home-desktop.png` |
| login | PASS | HTTP 200, email + password inputs visible | `docs/audit/screenshots/live-02-login-desktop.png` |
| signup | PASS | `/login?mode=signup` 200, full-name field visible (registration form not submitted — no fabricated accounts) | `docs/audit/screenshots/live-03-signup-desktop.png` |
| dashboard-unauthenticated | PASS | `/dashboard` -> 307 -> `/login?redirectTo=%2Fdashboard` (path preserved) | `docs/audit/screenshots/live-04-dashboard-redirect-login.png` |
| attempts-history-unauthenticated | PASS | `/projects/00000000-0000-0000-0000-000000000000/attempts` -> `/login?redirectTo=/projects/.../attempts` | `docs/audit/screenshots/live-05-attempts-unauth-redirect.png` |
| attempt-detail-unauthenticated | PASS | `/projects/.../attempts/11111111-1111-1111-1111-111111111111` -> `/login?redirectTo=/projects/.../attempts/11111111-...` | `docs/audit/screenshots/live-06-attempt-detail-unauth-redirect.png` |
| backend-protected-unauth | PASS | `/api/projects` 401, `/api/dashboard/metrics` 401, `/api/projects/.../attempts` 401 | — (recorded in JSON) |
| home-mobile (390x844) | PASS | HTTP 200, horizontal overflow 0 px | `docs/audit/screenshots/live-07-home-mobile.png` |
| login-mobile (390x844) | PASS | HTTP 200, language/email visible, horizontal overflow 0 px | `docs/audit/screenshots/live-08-login-mobile.png` |

Console/network inspection:
- No failed API calls were observed in the unauthenticated smoke (`apiCallsObserved: []`) because the Next.js middleware redirects protected routes before client data fetching; protected API endpoints were probed directly and returned 401.
- One dev-only console observation: React hydration attribute-mismatch warning appeared on `/login?redirectTo=...` in the first run (3 steps). Targeted reruns (`tmp/audit_hydration_debug*.mjs`) did not reproduce it, and functionality/redirects were unaffected. Logged as P3 in `REMEDIATION_PLAN.md`.

Limitation: the authenticated entrepreneur journey against the **live production** database was intentionally not executed because it requires a real authorized production user; creating/fabricating accounts or mutating production user records is prohibited. In addition, the new attempts/reports endpoints depend on B3/B4 tables that are not applied on production (they fail closed with 503 `{unavailable:true}` until approved migration).

---

## 5. Browser testing — complete mocked E2E journey (Playwright)

Command: `npm run test:e2e` -> **4 passed (1.9 m)**; result in `tmp/e2e_run_after_p8.out`. Config: `playwright.config.ts` starts `tests/e2e/mock-server.mjs` (port 3999) and the frontend dev server (port 3000) with mock env; system Chrome headless, 1 worker.

| Test | Coverage | Result |
| --- | --- | --- |
| 1. Entrepreneur feasibility journey (mocked) | Steps 1-18: register/sign in via UI, dashboard, create project + wizard details/category/Punjab locality, preliminary generation, review + explicit confirmation, detailed aggregation/feasibility report, AI advisory (mocked), report exports (preliminary/detailed; JSON/CSV/print), attempts list + compare, historical attempts preserved, storefront restriction (second storefront / ineligible project rejected 409) | PASS |
| 2. Owner isolation, storefront ineligibility, loading/error/retry (mocked) | Foreign owner cannot read/mutate project/attempt/export; ineligible storefront; UI loading/empty/error/retry via `page.route` outage interception and Retry recovery | PASS |
| 3. Mobile / responsive states (mocked) | Registration, empty dashboard, wizard at 390x844 with zero horizontal overflow | PASS |
| 4. Attempt workflow UI: New Attempt -> PRELIMINARY -> explicit confirm -> prior attempt unchanged (mocked) | Clicks `new-attempt-button` -> `POST /api/projects/prj-1/attempts` 201 -> redirects to `/projects/prj-1/attempts/<newId>`; status `draft`, confirmation controls absent; simulated 500 on generate-preliminary shows `attempt-action-error`; retry succeeds -> `preliminary_ready`; confirm checkbox enables `confirm-attempt-button`; 200 -> `completed`; history lists 2 rows; first attempt remains `preliminary_ready` score 72, label `PRELIMINARY`, no report; API confirms attempt 1 unchanged and attempt 2 completed version 2 | PASS |

### 5.1 Phase 11 required workflow steps mapped to executed evidence

| Phase 11 step | Mocked E2E journey | Live production evidence |
| --- | --- | --- |
| 1. Open application | Test 1/3 | live smoke home 200 (desktop + mobile) |
| 2. Register or log in | Test 1 (UI signup + signin via mock) | login/signup pages 200; unauth protected routes redirect to `/login?redirectTo=` |
| 3. Open entrepreneur dashboard | Test 1, Test 3 (empty state) | unauth `/dashboard` gate verified; authenticated dashboard verified in mocked E2E |
| 4-7. Create project, category, Punjab locality, business details | Test 1 + `module2-wizard-project` / `geography-pakistan` / `task3-wizard-feasibility` unit tests | not live (auth required) |
| 8. Generate preliminary assessment | Test 1, Test 4, `phase-b1` | isolated DB b1 RPC checks; live endpoint 401 without auth |
| 9. Confirm business idea | Test 1, Test 4 (explicit checkbox required), `phase-b1`/`phase-b4` | isolated DB confirm RPC + category match checks |
| 10. Start smart aggregation | Test 1, `module3-smart-aggregation`, `phase-b3` | isolated DB b3 activation/supersede/TTL checks |
| 11. Review detailed feasibility results | Test 1, `module5-*`, `task3-wizard-feasibility` | mocked E2E |
| 12. Review financial calculations | `phase3-financial-engine` (Node + pytest), `phase5-ml-reconciliation`, E2E report view | mocked E2E + unit tests |
| 13. Review competition and rent visualizations | `module5-competition-visualization`, `module5-pagination-regression`, `module5-rent-query-regression`, E2E | mocked E2E + unit tests |
| 14. Review AI strategic recommendations | `module6-ai-advisory`, AI gateway tests, E2E advisory step | mocked E2E |
| 15. Generate a report | `phase-b3`/`phase-b5`, E2E report exports | isolated DB report metadata; mocked E2E |
| 16. Open report history | Test 1 history page, Test 4 list rows | mocked E2E |
| 17. Create a second independent attempt | Test 1 + Test 4 via UI New Attempt button | isolated DB attempt #2 creation; mocked E2E |
| 18. Confirm first attempt remains unchanged | Test 4 (history row, API check, immutable inputs) | isolated DB immutability trigger checks |

### 5.2 Additional Phase 11 scenarios

| Scenario | Evidence | Result |
| --- | --- | --- |
| Admin dashboard | `/admin/feasibility` page + `/api/admin/feasibility/**` admin-only guard; static/route tests in `phase-b5`/`phase-b6`; E2E owner rejection | Covered in mocked/logic tests; live admin login not performed (no authorized admin credentials used) |
| Role restrictions | middleware admin guard, owner-only routes, 22 isolated DB RLS checks, E2E foreign-owner isolation | PASS |
| User-to-user data isolation | E2E test 2 (foreign owner 403/404 on project/attempt/export); isolated DB RLS owner A/B checks | PASS |
| Missing / invalid inputs | `phase-b1`..`phase-b6` route validation tests; E2E wizard validation; isolated DB constraint rejections | PASS |
| Aggregation failure / partial refresh | `phase-b3` `decideSnapshotActivation` (`preserve_previous`, `fail`), E2E outage/error UI test | PASS |
| Stale data | TTL 24h reuse/refresh logic tests (`phase-b3`), freshness disclosures in reports (`phase-b5`) | PASS |
| API failure | E2E dashboard outage route interception + Retry; attempt workflow 500 + Retry in Test 4; backend fail-closed 503 when tables missing | PASS |
| Report retrieval | `/api/projects/[id]/reports/**` + export tests (`phase-b5`), E2E downloads; production blocked until B3 applied | PASS (mocked/isolated); live pending B3 |
| Responsive layouts | E2E mobile test 390x844; live mobile smoke home/login overflow 0 | PASS |
| Console/network inspection | live smoke listeners (`tmp/audit_live_browser.mjs`); Playwright assertions on API responses | PASS (one P3 dev hydration warning noted) |

---

## 6. Defects found and fixed during Phase 8-11 (functional)

1. Missing UI to create additional attempts and drive preliminary/confirm/retry per attempt -> implemented on attempts history/detail pages; regression test + new E2E test added and passing.
2. Mock attempt status `'created'` not in DB enum `'draft'` -> mock aligned to real enum; new E2E test exercises real workflow controls.
3. ML pytest side effect on `ml-service/data/active_model.json` -> test isolated to temp path; governance file unchanged and hash-verified.
4. Migration verification harness count/concurrency gaps -> fixed; 124/124 pass and B2 preflight 11/11 pass.

---

## 7. Remaining functional defects / limitations

| Item | Severity | Status |
| --- | --- | --- |
| Production B2/B3/B4 not applied; duplicate storefront owner must be resolved before B2 | Blocker (external) | Pending authorization/data decision |
| Authenticated live production journey not run (no authorized account) | Blocker (external) | Pending authorized test account |
| Dev-only intermittent hydration warning on `/login?redirectTo=...` | P3 | Open, non-blocking; documented |
| Live AI provider calls not executed in audit | P3 residual | Gateway and mocked advisory tested; real provider call unverified live |
| Playwright dev-server LCP advisory for `/images/finance-planning.jpg` (`loading="eager"` suggestion) | P3 perf | Non-failing warning; optional polish |
| `STATE` docs from Stage D are now partially superseded by this audit (isolated DB tests now executed) | Doc note | Original docs preserved; new `docs/audit/**` is authoritative for this audit |

---

## 8. Conclusion

The application **runs** (frontend 3000, backend 3001, ML 8000 all healthy), all automated suites are green (Node 229/229, frontend 80/80, backend 229/229, pytest 67, build/typecheck/lint exit 0), the full entrepreneur journey passes in a labelled mocked E2E (4/4 tests including a new per-attempt workflow test), database migrations/RLS/triggers/RPCs/concurrency pass on an isolated PostgreSQL 17.12 instance (124/124 + 11/11), and the live app passes a real-browser read-only smoke with screenshots. The authenticated live production journey and production migration application remain outstanding external blockers rather than failed tests.

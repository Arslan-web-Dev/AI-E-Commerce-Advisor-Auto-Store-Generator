# Stage D — Test and Verification Guide

**Purpose:** reproduce the Stage C/D verification locally and (separately, after approval) validate the four prepared migrations and RLS policies in an isolated dev/test environment.
**Important:** none of the commands below were used against production. Do not run migrations against any hosted/production database, do not commit/push/deploy, and do not activate experimental ML models without explicit approval.

---

## 1. Prerequisites

| Tool | Version used | Notes |
| --- | --- | --- |
| Node.js | v24.21.0 | Root `node_modules` holds dependencies; run commands from repo root |
| PowerShell | Windows PowerShell | Use `;` instead of `&&`; quote paths containing `[id]` |
| Python | 3.14.7 in `.venv` | `ml-service` tests only |
| Chrome | installed | Playwright uses `channel: 'chrome'` |
| Supabase/PostgreSQL | **not started** | Required only for the pending DB/RLS validation (§7) |

---

## 2. Fast verification (already executed and passing)

Run from repository root:

```powershell
# All Node tests (228 tests)
npm test

# Only the new phase B1-B6 tests
node --test tests/phase-b1-preliminary.test.mjs tests/phase-b2-one-storefront.test.mjs tests/phase-b3-snapshots-versioned-reports.test.mjs tests/phase-b4-feasibility-attempts.test.mjs tests/phase-b5-reports-dashboard.test.mjs tests/phase-b6-hardening.test.mjs

# Type checking (frontend + backend)
npm run typecheck

# Linting
npm run lint
npm --prefix apps/frontend run lint
npm --prefix apps/backend run lint

# Production build (frontend uses next build --webpack; backend build)
npm run build

# Python syntax/compile check
.venv\Scripts\python.exe -m compileall -q ml-service

# ML service tests
.venv\Scripts\python.exe -m pytest ml-service -q --maxfail=5
```

Expected results (as of the Stage D run):
- `npm test`: 228 pass, 0 fail.
- Phase B1–B6: 98 pass, 0 fail.
- Typecheck/lint/build/compileall: exit code 0.
- pytest: 67 passed, 17 warnings.

**Note on pytest side effect:** `ml-service` tests activate/roll back stub models in a temporary artifacts directory, but the FastAPI state writer persists `ml-service/data/active_model.json`. If the working tree shows a change to that file after pytest, restore it to the committed content (`"active_model_id": null`, `"previous_active_model_id": "model-v2"`, `"updated_at": "2026-12-19T02:32:35.683634+00:00"`, no trailing newline) and do not keep the test-generated value. No production model configuration may be changed.

---

## 3. Playwright E2E (mocked test double)

### 3.1 How it works
- `playwright.config.ts` starts:
  - `node tests/e2e/mock-server.mjs` on `127.0.0.1:3999` (health: `/__mock/health`)
  - `npm --prefix apps/frontend run dev` on `127.0.0.1:3000` with `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_APP_URL`, `NEXT_TELEMETRY_DISABLED` set to mock values.
- Every mock response includes `mock: true` and the label `E2E mock test double (mocked — not real market data)`.
- `tests/e2e/journey.spec.ts` tests:
  1. Full entrepreneur journey (register → preliminary → confirm → detailed report → advisory → exports → attempts → compare → storefront restriction).
  2. Owner isolation, storefront ineligibility, loading/error/retry states.
  3. Mobile responsive (390×844) no-horizontal-overflow checks.

### 3.2 Run commands

```powershell
# Standard (starts mock + frontend dev server, headless Chrome)
npm run test:e2e

# Or directly (reliable in this environment; run in a single long-running foreground shell)
node node_modules/playwright/cli.js test --reporter=list

# Run a single test by title
node node_modules/playwright/cli.js test -g "storefront restriction"

# Headed mode for visual debugging
npm run test:e2e:headed
```

### 3.3 Operational notes
- **Run E2E in one foreground terminal call** (timeout up to 30 min). Background PowerShell terminals and detached `Start-Process` children were unreliable in this environment (children are killed when the parent call ends).
- **Ports 3000 and 3999 must be free** before starting (`reuseExistingServer: false`).
- **Next.js dev server in monorepo:** `apps/frontend/next.config.ts` sets both `outputFileTracingRoot` and `turbopack.root` to the repository root (dependencies live in root `node_modules`) and `allowedDevOrigins: ["127.0.0.1", "localhost"]` (Playwright accesses the dev server via `127.0.0.1`). If a stale cache causes dev startup failures, delete the gitignored `apps/frontend/.next/dev` directory and retry.
- **Hydration-safe form entry:** the spec uses `openHydrated(page, path)` (waits for `networkidle` after `domcontentloaded`) and asserts `toHaveValue` before submitting; filling SSR-rendered controlled inputs before hydration causes empty values to be submitted.
- **Viewing webServer logs:** set `$env:DEBUG='pw:webserver'` before running Playwright.
- **Trace inspection (on failure):** `test-results/**/trace.zip` with `trace: 'retain-on-failure'`; network POST bodies are stored as referenced resource JSON files inside the trace archive.
- **Artifacts:** `/test-results/`, `/playwright-report/`, `/blob-report/`, `/playwright/.cache/` are gitignored.

---

## 4. Building and starting manually (optional)

```powershell
# Frontend production build (webpack)
npm --prefix apps/frontend run build

# Backend build
npm --prefix apps/backend run build

# Frontend dev (port 3000) - only for local exploration
npm --prefix apps/frontend run dev
```

For real (non-mock) local use, configure `.env.local` with a development/test Supabase project only. Do not point local scripts at production.

---

## 5. Test evidence files

| File | Content |
| --- | --- |
| `tmp/final_npm_test.out` | Full Node test run: 228 tests, 228 pass |
| `tmp/final_typecheck.out` | Typecheck exit 0 |
| `tmp/final_lint_root.out`, `tmp/final_lint_frontend.out`, `tmp/final_lint_backend.out` | Lint exit 0 |
| `tmp/final_build.out` | Production build exit 0 |
| `tmp/final_py_compile.out` | Python compileall exit 0 |
| `tmp/final_pytest.out` | 67 passed, 17 warnings |
| `tmp/e2e_run_final.out` | Playwright 3 passed (1.7 m) |

---

## 6. Passing criteria summary

A Stage D verification run is green when:
1. `npm test` has zero failures (currently 228/228).
2. All phase B1–B6 tests pass (currently 98/98).
3. `npm run typecheck`, root/frontend/backend lint and `npm run build` exit 0.
4. Python compileall exits 0 and pytest passes (currently 67/67).
5. Playwright E2E passes all three mocked journey tests.
6. No working-tree change to `ml-service/data/active_model.json` remains after pytest.

---

## 7. Pending database and RLS validation (NOT yet executed)

The following steps must be performed **only** in an explicitly identified development/test environment after confirming it is not production, and **never** against the hosted production project.

### 7.1 Safety pre-check
1. Confirm the target database URL hostname is `localhost`, `127.0.0.1` or `::1` (the B2 audit script already refuses non-local `--local-db` hosts).
2. Confirm the project ref is not the production project and that a backup/snapshot of the dev/test DB exists.
3. Obtain explicit approval for the environment and migration window.
4. Run the read-only duplicate audit first (B2):
   - SQL: `supabase/manual/b2_storefront_duplicate_audit.sql` (all statements are `SELECT`s).
   - Offline report: `node scripts/audit-storefront-ownership.mjs --local-db ...` (local host only) or export `stores`/`projects` JSON and run the offline mode.
   - Resolve any duplicate owners manually before applying B2 (the migration fails closed otherwise).

### 7.2 Apply migrations in order (dev/test only)
Apply in timestamp order:
1. `supabase/migrations/20261222000000_phase_b1_preliminary_assessment.sql`
2. `supabase/migrations/20261222000100_phase_b2_one_storefront_per_owner.sql`
3. `supabase/migrations/20261222000200_phase_b3_snapshots_versioned_reports.sql`
4. `supabase/migrations/20261222000300_phase_b4_feasibility_attempts.sql`

Use the project's normal migration tooling (e.g. Supabase CLI against the local dev/test instance) and verify each migration completes without error. Rollback guidance is documented in comments at the top of each migration file; do not execute rollback automatically.

### 7.3 Post-migration validation checklist (to execute and capture)
- [ ] `preliminary_assessments`, `aggregation_snapshots`, `feasibility_attempts` exist with forced RLS (`relrowsecurity` and `relforcerowsecurity` true).
- [ ] Policies match `docs/security/ATTEMPTS_REPORTS_AUTHORIZATION_RLS.md`; no UPDATE/DELETE policies on `preliminary_assessments`/`aggregation_snapshots`/`feasibility_attempts` where disallowed.
- [ ] As owner A: insert/select own rows succeeds; as owner B: select/insert/update on owner A's project fails at RLS.
- [ ] As admin: select all succeeds; owner-only mutation routes still return 403 for admin via API.
- [ ] `submit_project_for_feasibility` fails without confirmation; `confirm_project_for_feasibility` succeeds only with matching category; `confirm_feasibility_attempt` enforces the same.
- [ ] `create_feasibility_attempt` assigns sequential numbers under concurrent calls; immutability trigger rejects input change and editing failed attempts.
- [ ] `aggregation_snapshots` single-active-per-project index prevents two active rows; `activate_aggregation_snapshot` supersedes the old row.
- [ ] `uq_stores_owner_id_one_storefront` blocks a second store per owner; insert trigger blocks `draft`/`preliminary_ready` provisioning while existing stores remain updatable.
- [ ] Existing projects receive exactly one backfilled attempt with preserved links (no project/report row modified/deleted).
- [ ] Re-run `npm test` and E2E against the dev/test setup if desired.

Record each result; until this checklist is executed, the database/RLS validation remains **NOT TESTED**.

---

## 8. Troubleshooting

| Symptom | Cause | Resolution |
| --- | --- | --- |
| `next dev` fails with "Could not find the Next.js package (next/package.json)" | Turbopack root not set to monorepo root | Keep `turbopack.root` and `outputFileTracingRoot` both set to repo root in `apps/frontend/next.config.ts`; clear `apps/frontend/.next/dev` |
| Login returns "Invalid login credentials" in E2E with empty values submitted | Inputs filled before React hydration | Use `openHydrated()` (`domcontentloaded` + `networkidle`) and `toHaveValue` assertions before submit |
| Playwright times out waiting for webServer | Stale `.next/dev` cache or port 3000/3999 occupied | Free ports, delete `apps/frontend/.next/dev`, re-run |
| Dev server blocks `/_next/hmr` from `127.0.0.1` | Origin not allowed | Keep `allowedDevOrigins: ["127.0.0.1", "localhost"]` |
| Background shell hangs at `>>` prompt | PowerShell continuation prompt in background terminal | Run commands in a foreground Bash call; avoid `Start-Process` detaching |
| `Select-String -Path` finds nothing for `[id]` routes | PowerShell treats `[id]` as wildcard | Use `-LiteralPath` |
| `ml-service/data/active_model.json` changed after pytest | Test state persisted to shared sandbox file | Restore committed content; never commit the test-generated value |

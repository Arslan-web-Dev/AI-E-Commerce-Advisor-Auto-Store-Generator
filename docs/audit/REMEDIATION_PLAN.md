# Remediation Plan

- Audit date: 2026-12-22
- Repository: `D:\AI-E-Commerce-Advisor-Auto-Store-Generator`
- Priority legend: **P0** data loss/security/production integrity; **P1** functional/scope defect blocking acceptance; **P2** significant quality/integration defect; **P3** minor/cosmetic/performance.
- Authorization reminder: production migrations, production data mutation, git commits/pushes/merges, deployments, and ML model activation remain NOT authorized and are listed as approval-gated items only.

---

## 1. Defects found and fixed during this audit

| ID | Priority | Defect (confirmed) | Root cause | Fix applied | Verification | Status |
| --- | --- | --- | --- | --- | --- | --- |
| R-01 | P1 | ML pytest mutated `ml-service/data/active_model.json` (stub model activation/rollback tests persisted sandbox state to the governance state file) | Test executed against real state path instead of a temp path | `ml-service/test_phase4_ml_reconciliation.py`: redirect `ACTIVE_MODEL_STATE_PATH` to temp dir and restore in `finally` | pytest 67 passed; SHA256 `E18D914B99299A922347529354A31A12282C7C3C69F8DAF50A776B71A6C40FE8` unchanged; `git status` clean for the file | **Fixed & verified** |
| R-02 | P1 | No UI to create a new independent feasibility attempt or to drive per-attempt PRELIMINARY -> explicit confirm -> retry (API existed only) | UI scope gap | `apps/frontend/src/app/projects/[id]/attempts/page.tsx`: New Attempt button, error alert, redirect to detail. `attempts/[attemptId]/page.tsx`: workflow panel (Generate PRELIMINARY, explicit confirm checkbox + Confirm button, Retry for failed) | Static regression in `tests/phase-b5-reports-dashboard.test.mjs`; new Playwright test 4 passed; 4/4 E2E; typecheck/lint/build pass | **Fixed & verified** |
| R-03 | P2 | E2E mock used attempt status `'created'`, not in real DB enum (`draft, preliminary_ready, submitted, analyzing, completed, failed`) | Mock drift from backend/DB contract | `tests/e2e/mock-api.mjs` (4 places) and `tests/e2e/mock-state.mjs` default changed to `'draft'` | New E2E test 4 exercises draft -> preliminary_ready -> completed; 4/4 passed | **Fixed & verified** |
| R-04 | P2 | Isolated migration verification harness had a count assertion gap and no concurrency checks | Harness bugs/missing coverage | `tmp/supabase_audit/verify_migrations.mjs` fixed count assertion + added concurrency tests (store provisioning race, concurrent attempt numbering); added `tmp/supabase_audit/test_b2_preflight.mjs` | `verify_migrations` 124/124; B2 preflight 11/11 | **Fixed & verified** (audit tooling) |
| R-05 | P2 | ESLint unused-import/type warnings in source files | Lint hygiene | Removed/cleaned affected imports/types (prior remediation pass) | Root/frontend/backend lint exit 0 | **Fixed & verified** |
| R-06 | P2 | Migration/verification gaps from Stage D (no executed DB runtime, no B2 fail-closed proof) | No isolated DB used previously | Built/used embedded PostgreSQL 17.12 harness (`tmp/supabase_audit/local-pg.mjs`), ran all 35 migrations + RLS + B2 preflight | 35/35 applied; 124/124 checks; 11/11 preflight | **Fixed & verified (isolated DB only)** |
| R-07 | P3 | First live smoke run logged React hydration attribute-mismatch warning on `/login?redirectTo=%2Fdashboard` (3 steps) | Likely dev-mode (Turbopack) streaming/prefetch timing; not reproduced on targeted rerun | Investigated with `tmp/audit_hydration_debug*.mjs`; page renders, redirect target preserved, production build exit 0 | Not reproduced in targeted reruns; functionality unaffected | **Open (monitor)** |
| R-08 | P3 | Dev server transient HTTP 500 while `npm run build` ran concurrently (ENOENT `.next/dev/...build-manifest.json`) | Both commands writing to `.next` simultaneously | Operational only: build was run separately; dev server auto-recovered and health returned 200/401 correctly | Confirmed recovered; avoid running dev server and production build simultaneously | **Mitigated (operational)** |

---

## 2. Open items and approval-gated remediation

| ID | Priority | Item | Impact | Proposed action | Approval / dependency | Status |
| --- | --- | --- | --- | --- | --- | --- |
| A-01 | **P0** | Production duplicate storefront data: owner `427bf0c7-6f58-4f22-ab35-a04652f4be75` owns 2 draft stores (`f2dfca9f-b4b6-459e-8cb3-f9e643feeea7` slug `grocery--gourmet-foo-gmve3`, no project; `8fe623ea-ef3d-4d81-bdd9-406a81723140` slug `grocery-gourmet-fo-dd043a570`, project `dd043a57-0aae-4e99-8f7c-4f4dbcd36acf`) | B2 unique index fails closed; BR-03 not enforceable in production; one storefront is orphaned | Authorized human selects which storefront to keep; archive/migrate the other only after explicit written approval. Read-only report: `tmp/supabase_audit/storefront_ownership_report.md`, `docs/storefront-ownership-audit-b2.md`. No automation, no delete/merge by agent | Explicit product-owner/data-owner decision + production data-change approval | **Blocked (external)** |
| A-02 | **P0** | Production migrations B2, B3, B4 not applied (`feasibility_attempts`, `aggregation_snapshots` absent; new RPCs missing) | New attempts/snapshots/reports features fail closed (503) on production; BR-02/03/05/06/07 not active in production | After A-01: backup, re-run read-only duplicate audit, apply `20261222000100` -> `20261222000200` -> `20261222000300` via approved process, verify schema cache/RPCs, run hosted smoke | Explicit production migration authorization (currently NOT granted) | **Blocked (external, approval required)** |
| A-03 | **P1** | Authenticated live production browser journey (Phase 11 steps 1-18) not executed | Live production UI/data path for logged-in users unverified | Provide an authorized test account in an approved staging/dev environment (or explicit authorization) and run the Playwright journey against real backend + Supabase; do not fabricate accounts | Authorized test credentials/environment | **Blocked (external)** |
| A-04 | **P1** | Hosted Supabase dev branch/DB password/Supabase CLI login unavailable | Migrations verified only on local embedded PostgreSQL (Supabase-compatible shims), not hosted PostgREST/GoTrue | When authorized, apply B1-B4 on a hosted dev branch (or after A-02 apply on prod with backup) and run RLS integration checklist in `docs/testing/STAGE_D_TEST_AND_VERIFICATION_GUIDE.md` §7 | Supabase access/token or cost approval | **Blocked (external)** |
| A-05 | P2 | Live AI provider calls (Gemini/Groq) not exercised during audit | Real provider latency/errors/quota unverified | Staging validation with approved credentials and rate-limit/cost guard; verify gateway fallback/telemetry | Approved staging + provider credentials usage | **Pending** |
| A-06 | P3 | Intermittent dev-only hydration attribute warning on `/login?redirectTo=...` (R-07) | Dev console noise only | If it recurs, capture full React diff args with a cold dev server and inspect login page `useSearchParams`/Suspense boundary and layout attributes; optional add `suppressHydrationWarning` only on the specific mismatched attribute after identifying it | None | **Open (P3)** |
| A-07 | P3 | Playwright dev-server prints Next.js LCP advisory for `/images/finance-planning.jpg` (suggest `loading="eager"` or `priority`) | Non-failing perf advisory | Add `priority`/`loading="eager"` to above-the-fold hero image after visual check | None | **Open (P3, optional)** |
| A-08 | P3 | Existing Stage C/D docs (`docs/STAGE_D_VERIFICATION_REPORT.md`, `docs/BR_01_07_TRACEABILITY_STAGE_CD.md`) still state DB runtime tests were NOT TESTED | Stale documentation vs new isolated DB evidence | Preserved as historical records; new `docs/audit/**` reports are authoritative for this audit; optionally add a cross-reference note later | None | **Open (documentation hygiene)** |
| A-09 | P3 | Root ESLint prints informational `Pages directory cannot be found` message (`no-html-link-for-pages`) | Noise only; exit 0 | Ignore or configure rule for App Router-only repo | None | **Accepted (benign)** |
| A-10 | Operational | Dev server and production build share `.next` and conflict if run concurrently (R-08) | Transient 500 during build | Run `npm run build` while dev servers are stopped, or use separate `.next` dirs/distDir for build | None | **Mitigated (runbook note)** |

---

## 3. Prioritized execution order (for next authorized phase)

1. **A-01** (human decision on duplicate owner storefront) — prerequisite for B2.
2. **A-02** (production migration B2 -> B3 -> B4 with backup and verification) — requires explicit authorization.
3. **A-03 / A-04** (hosted/staging verification: apply migrations on approved env or post-migration prod; run RLS integration checklist; run authenticated browser journey steps 1-18).
4. **A-05** (live AI provider validation in staging).
5. **A-06 / A-07 / A-08** (minor polish: hydration warning if reproducible, LCP advisory, doc cross-reference).
6. After acceptance evidence is signed off, ONLY THEN begin AI Auto Store Generator work.

---

## 4. Verification commands to re-run after any remediation

```powershell
# From repo root (PowerShell)
npm run typecheck
npm run lint
npm --prefix apps/frontend run lint
npm --prefix apps/backend run lint
npm test
npm run test:frontend
npm run test:backend
npm run build                      # run with dev servers stopped (A-10)
.venv\Scripts\python.exe -m pytest ml-service -q
npm run test:e2e                   # mocked E2E, starts mock + frontend dev on 3000/3999

# Isolated DB verification (embedded PostgreSQL 17.12, port 55432; NOT production)
node tmp\supabase_audit\run_migrations.mjs supabase_local
node tmp\supabase_audit\verify_migrations.mjs
node tmp\supabase_audit\test_b2_preflight.mjs

# Live read-only browser smoke (services must be running on 3000/3001/8000)
node tmp\audit_live_browser.mjs

# Governance file integrity
(Get-FileHash ml-service\data\active_model.json -Algorithm SHA256).Hash
# Expected: E18D914B99299A922347529354A31A12282C7C3C69F8DAF50A776B71A6C40FE8
```

Exact service restart commands are in `END_TO_END_FUNCTIONAL_AUDIT.md` §1.1.

---

## 5. Assessment

- All defects that were fixable within authorized local-source scope were fixed and regression-tested (R-01 to R-06); R-08 was mitigated operationally; R-07 is a P3 dev-only observation under monitoring.
- The remaining blocking items (A-01 to A-03) are **external authorization/data-decision blockers**, not unresolved code defects. No production data was modified and no approval-gated action was taken.

# Phase 6 Root Legacy Application Retirement Report

- **Date:** 2026-12-09
- **Phase:** 6 — Root Legacy Application Retirement
- **Branch:** `integration/origin-main-reconcile` (`44bb957547cbbbca02070bc9ac89f86ec7a4b578`)
- **Worktree:** `D:\AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees\integration-origin-main-reconcile`
- **Status:** **PASS (Completed locally on isolated integration branch; uncommitted and reversible)**

---

## 1. Executive Summary

Following the Phase 4 security hardening and Phase 5 repository consolidation audit, every remaining dependency on legacy root `src/`, root `next.config.ts`, root `postcss.config.mjs`, and root `public/` was mapped, migrated to `apps/frontend` and `apps/backend`, verified against all 14 Root Application Retirement Gates, and retired on the isolated integration worktree. No commits, pushes, merges into `main`, branch deletions, or changes to the original dirty worktree were performed.

---

## 2. Root Dependency Mapping & Migration

### 2.1 Test Infrastructure (`tests/` & `apps/frontend/scripts/run-tests.mjs`)
- Updated `tests/helpers/ts-loader.mjs` so `@/` alias imports resolve relative to `apps/frontend/src` and `apps/backend/src` without requiring root `src/`.
- Migrated all root-dependent `tests/*.test.mjs` paths off `src/` / `../src/` to `apps/frontend/src/` and `apps/backend/src/`.
- Fixed `tests/phase3-financial-engine.test.mjs` to compile `apps/backend/src/lib/finance/engine.ts` cleanly using `apps/backend/node_modules/typescript/bin/tsc` (with root fallback) and load `tmpDir/apps/backend/src/lib/finance/engine.js`.
- Updated `tests/task3-wizard-feasibility.test.mjs` to match `BusinessIdeaWizard.tsx` `apiFetch` calls rather than legacy `fetch`.
- Added `apps/frontend/scripts/run-tests.mjs` and `"test": "node scripts/run-tests.mjs"` in `apps/frontend/package.json` alongside existing `apps/backend/scripts/run-tests.mjs`, enabling both `npm --prefix apps/frontend test` (80/80 pass) and `npm --prefix apps/backend test` (126/126 pass).

### 2.2 Verification Scripts (`scripts/verify-*.mjs`)
- Migrated all 7 verification scripts (`verify-catalog-20plus.mjs`, `verify-module2.mjs`, `verify-module3.mjs`, `verify-module4.mjs`, `verify-module7.mjs`, `verify-module8.mjs`, `verify-module9.mjs`) off root `src/`.
- Updated `verify-module2.mjs` to check `apps/backend/src/app/api/projects/[id]/submit/route.ts` + `supabase/migrations/20261124000000_secure_submit_project_rpc.sql` (atomic RPC `submit_project_for_feasibility`).
- Updated `verify-module8.mjs` to check both `description/route.ts` and `apps/backend/src/lib/store-management/product-description.ts`.
- Updated `verify-module9.mjs` to check `sanitizeText` / `isValidStoreId` bounds in `events.ts` and delegation to `apps/backend/src/lib/analytics/events-route.ts`.
- Updated `verify-catalog-20plus.mjs` Section 6 to verify `<ThemeConfigurator projectId={id} />` in `apps/frontend/src/app/projects/[id]/storefront-wizard/page.tsx` and `apps/frontend/src/components/theme-configurator/ThemeConfigurator.tsx` (matching commit `5cedf4f`), while keeping all 240+ variant catalog and compiler checks intact.

### 2.3 Root Config & CI Workflows
- **`package.json`**: Preserved `"test": "node --test \"tests/*.test.mjs\""` and `"seed:admin": "node scripts/seed-admin.mjs"`; replaced root Next app scripts with split delegations (`dev:frontend`, `dev:backend`, `build`, `start:frontend`, `start:backend`, `lint`, `typecheck`, `test:frontend`, `test:backend`).
- **`tsconfig.json`**: Removed stale `"@/*": ["./src/*"]`, `.next/types`, `next-env.d.ts`, and root glob includes; set `"files": ["eslint.config.mjs"]` so root `npx tsc --noEmit` exits `0` while independent apps typecheck with their own `tsconfig.json`.
- **`.github/workflows/ci.yml` & `frontend-ci.yml`**: Migrated `lint`, `typecheck`, and `build` jobs to run against `apps/frontend` and `apps/backend` (preserving `ml-tests`, `'feat/**'`, `python ml-service/test_task12_1_governance.py`, `python -m compileall -q ml-service`, and `npm test` checks required by `tests/task13-production-hardening.test.mjs`). Added `npm test` step to `frontend-ci.yml`.

---

## 3. Root Application Retirement Gate Evaluation (14 / 14 PASS)

| Gate | Requirement | Status | Evidence |
|---:|---|---|---|
| 1 | Zero required application imports from root `src/` | **PASS** | Recursive grep across `apps/`, `tests/`, `scripts/`, `ml-service/`, `config/`, `.github/` found 0 runtime/import dependencies |
| 2 | Zero required tests importing root application code | **PASS** | `tests/helpers/ts-loader.mjs` resolves `@/` to `apps/frontend/src` & `apps/backend/src`; 0 `src/` import paths remain |
| 3 | Zero verification scripts depending on root application code | **PASS** | All 7 `scripts/verify-*.mjs` migrated & pass |
| 4 | Frontend build passes independently | **PASS** | `npm --prefix apps/frontend run build` exited `0` pre- and post-retirement |
| 5 | Backend build passes independently | **PASS** | `npm --prefix apps/backend run build` exited `0` pre- and post-retirement |
| 6 | Frontend TypeScript passes | **PASS** | `npm --prefix apps/frontend run typecheck` exited `0` pre- and post-retirement |
| 7 | Backend TypeScript passes | **PASS** | `npm --prefix apps/backend run typecheck` exited `0` pre- and post-retirement |
| 8 | All migrated tests pass | **PASS** | `FE`: 80/80, `BE`: 126/126, `Root`: 126/126, 7/7 `verify-*.mjs` PASS |
| 9 | ML tests pass | **PASS** | `compileall`, `test_phase1_contract.py`, `test_phase2_category_registry.py`, `test_phase3_financial_engine.py`, `test_auth_security.py`, `test_task12_1_governance.py`, `test_pipeline.py`, `pytest -q` (38 passed) |
| 10 | CI workflows no longer require root app | **PASS** | `.github/workflows/ci.yml`, `frontend-ci.yml`, `backend-ci.yml`, `ml-service-ci.yml` updated & aligned |
| 11 | Security headers & env behavior preserved | **PASS** | `apps/frontend/next.config.ts` (`buildFrontendSecurityHeaders`), `apps/backend/next.config.ts` (`buildBackendSecurityHeaders`), `.env.example` files present |
| 12 | No unique functionality lost | **PASS** | Verified SHA-256 byte-for-byte equality of `lib/validation/project.ts`, `types/project.ts`, `lib/categories/*`, `lib/finance/*`, and `public/*` in split apps before removal |
| 13 | Recovery backup exists | **PASS** | `backup/pre-consolidation-20260513` (`7bfaed7`), `opencode-backup-20261209-183313`, `phase4-6-backup-20261209-205634`, untouched original worktree |
| 14 | Full retirement diff reviewed | **PASS** | Confirmed exact tracked (`239` in `src/` + `next.config.ts` + `postcss.config.mjs` + `7` in `public/`) and untracked (`4` in `src/` identical to `apps/*`) scope prior to deletion |

---

## 4. Retired Legacy Files & Rollback Procedure

- **Removed on disk (uncommitted, reversible):**
  - `src/` (`243` files total: `239` tracked legacy files + `4` duplicated untracked `lib/categories/*` & `lib/finance/*` files already present in both `apps/frontend/src` and `apps/backend/src`)
  - `next.config.ts` (root legacy config)
  - `postcss.config.mjs` (root legacy PostCSS config)
  - `public/` (`7` legacy static SVG files duplicated in `apps/frontend/public/` and `apps/backend/public/`)
- **Rollback:** Because no commit/push occurred and backup snapshots exist, restoring the root application files in the integration worktree is immediate via `git checkout -- src next.config.ts postcss.config.mjs public` (plus copying the 4 untracked files from `apps/backend/src/lib/{categories,finance}` if needed).

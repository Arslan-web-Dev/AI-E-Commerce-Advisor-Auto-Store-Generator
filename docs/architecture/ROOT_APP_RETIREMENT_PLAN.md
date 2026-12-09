# Root Application Retirement Plan (Reversible)

- **Date:** 2026-12-09
- **Phase:** 3
- **Status:** **PLAN READY — EXECUTION DEFERRED TO SEPARATELY APPROVED PHASE**
- **Hard Rule Confirmed:** Root `src/`, root `package.json`, `tsconfig.json`, `next.config.ts`, `eslint.config.mjs`, and `.github/workflows/ci.yml` remain active and intact in Phase 3.

---

## 1. Previous vs Newly Verified Findings

- **Previous finding (Phase 2):** Identified 245 root `src/` files, 181 `apps/frontend/src` files, 191 `apps/backend/src` files, 21 differing files across split apps, and active root entrypoints (`package.json`, `tsconfig.json`, `next.config.ts`, `ci.yml`).
- **Newly verified finding (Phase 3):**
  - Re-inventoried `integration-origin-main-reconcile`:
    - Root `src/`: **243 files** (differs from original dirty worktree's 245 because `PageHero.tsx` and `visual-assets.ts` from `7bfaed7` reside in `apps/frontend/src/`, not legacy root `src/`).
    - `apps/frontend/src/`: **181 files** (0 `src/app/api/*` routes; retains `src/app/auth/callback/route.ts` for OAuth callback).
    - `apps/backend/src/`: **191 files** (67 API route handlers + `/auth/callback`).
  - Discovered **critical root-config dependencies** missed in earlier scans:
    1. **Security headers gap:** Root [next.config.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/next.config.ts) defines `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`, and `Content-Security-Policy`. Neither `apps/frontend/next.config.ts` nor `apps/backend/next.config.ts` currently includes these headers!
    2. **Test & script coupling to root `src/`:** All **26 test files** in `tests/*.test.mjs`, `tests/helpers/ts-loader.mjs`, and all **7 verification scripts** in `scripts/verify-*.mjs` import/read files via `src/`, `../src/`, or `@/ -> ./src/*`, and `tests/phase3-financial-engine.test.mjs` invokes root `node_modules/typescript/bin/tsc`.
    3. **Root `eslint.config.mjs` & `tsconfig.json`:** Updated in Phase 3 to exclude `apps/**` so root CI (`ci.yml`) remains green while root `src/` coexists with `apps/`.
    4. **Root `public/images/*` & UI redesign (`7bfaed7`):** Already present in `apps/frontend/public/images/` and `apps/frontend/src/`, not in root `src/`/`public/` on `origin/main` baseline.

---

## 2. Current Root Application Inventory & Root-Only Dependencies

| Root Artifact | Current Purpose | Split-App Equivalent | Remaining Root Coupling |
|---|---|---|---|
| `src/` (243 files) | Legacy unified Next.js UI + API | `apps/frontend/src` (181) + `apps/backend/src` (191) | Referenced by root `tsconfig.json`, `tests/*.test.mjs`, `tests/helpers/ts-loader.mjs`, `scripts/verify-*.mjs` |
| `package.json` & `package-lock.json` | Root Next.js scripts (`dev`, `build`, `start`, `lint`, `test`, `seed:admin`) | `apps/frontend/package.json` + `apps/backend/package.json` | Provides `typescript` for `tests/phase3-financial-engine.test.mjs`, root `eslint`, and `npm test` |
| `tsconfig.json` | Maps `@/* -> ./src/*` (excludes `apps` as of Phase 3) | `apps/frontend/tsconfig.json` + `apps/backend/tsconfig.json` | Required by root `npx tsc --noEmit` and `ts-loader.mjs` |
| `next.config.ts` | Defines CSP, HSTS, `X-Frame-Options`, `images.remotePatterns` | `apps/frontend/next.config.ts` + `apps/backend/next.config.ts` (missing security headers!) | **Must port security headers before retiring root `next.config.ts`** |
| `eslint.config.mjs` | Lints root `src/`, `scripts/`, `tests/` (excludes `apps/**`) | `apps/frontend/eslint.config.mjs` + `apps/backend/eslint.config.mjs` | Used by `.github/workflows/ci.yml` |
| `.github/workflows/ci.yml` | Runs root `lint`, `typecheck`, `node-tests`, `verify-module3.mjs`, `build`, `ml-tests` | `frontend-ci.yml`, `backend-ci.yml`, `ml-service-ci.yml` | Active CI gate on `main` / `pull_request` |
| `tests/*.test.mjs` + `scripts/verify-*.mjs` | Contract, security, finance, module verification | Executed by `backend-ci.yml` (repo root) and `apps/backend/scripts/run-tests.mjs` | Hardcoded to read root `src/**` paths |
| `apps/frontend/src/lib/*` server leftovers | `lib/supabase/admin.ts`, `lib/ml-client.ts`, `lib/ai/providers/*`, `lib/data-collection/orchestrator.ts` exist inside `apps/frontend` | Authoritative runtime copy is in `apps/backend/src/lib/*` | Safe but untidy; cleanup is optional and separate from root retirement |

---

## 3. Safe Migration & Retirement Order (Future Approved Phase)

1. **Pre-requisite A — Port security headers to split apps:**
   - Port `securityHeaders` (`CSP`, `HSTS`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `images.remotePatterns`) from root `next.config.ts` into `apps/frontend/next.config.ts` (updating `connect-src` to allow `NEXT_PUBLIC_API_BASE_URL`) and baseline API security headers (`nosniff`, `X-Frame-Options: DENY`, `HSTS`, `Referrer-Policy`) into `apps/backend/next.config.ts`.
   - Add automated regression tests asserting security header presence in both split apps.
2. **Pre-requisite B — Repoint `tests/` and `scripts/` off root `src/`:**
   - Update `tests/helpers/ts-loader.mjs` and all 26 `tests/*.test.mjs` + 7 `scripts/verify-*.mjs` files to resolve UI paths against `apps/frontend/src/` and API/domain paths against `apps/backend/src/` (keeping shared `config/`, `supabase/`, and `ml-service/` paths at repo root).
   - Update `tests/phase3-financial-engine.test.mjs` to compile `apps/backend/src/lib/finance/engine.ts` (and resolve `tsc` from `apps/backend/node_modules/typescript/bin/tsc` or root devDependencies).
   - Update `tests/task13-production-hardening.test.mjs` (which checks `.github/workflows/ci.yml`) when retiring `ci.yml`.
3. **Pre-requisite C — Verify split CI workflows on GitHub Actions:**
   - Confirm `frontend-ci.yml`, `backend-ci.yml`, and `ml-service-ci.yml` all execute and pass on PRs (including `verify-module3.mjs` if kept).
   - Verify live split deployment smoke tests (Supabase Auth bearer token, CORS preflight, Auto Store checkout, ML proxy).
4. **Pre-requisite D — Retire root Next.js entrypoints (Commit 1, reversible):**
   - Replace root `package.json` scripts with workspace orchestration scripts (e.g., `lint`, `typecheck`, `test`, `build` delegating to `apps/frontend` and `apps/backend`, keeping root `test` / `seed:admin`), or retire root `next.config.ts` and root `ci.yml` in favor of the split workflows.
5. **Pre-requisite E — Remove root `src/` (Commit 2, isolated & reversible):**
   - Only after Pre-requisites A–D are merged and green, remove root `src/` in a single dedicated commit (`git rm -r src`) with zero unrelated edits.

---

## 4. Rollback Procedure

- Because Pre-requisite D (entrypoint/CI retirement) and Pre-requisite E (`git rm -r src`) are isolated commits:
  1. Revert Commit 2 (`git revert <remove-root-src-sha>`) to restore all 243 root `src/` files immediately.
  2. If root build/CI needs restoration, revert Commit 1 (`git revert <retire-root-entrypoints-sha>`).
  3. Reference backup `backup/pre-consolidation-20260513` (`7bfaed7`) remains available until full post-retirement validation completes.

---

## 5. Final Acceptance Criteria Before Deleting Root `src/`

- [ ] Security headers (`CSP`, `HSTS`, `X-Frame-Options`, `nosniff`) ported to `apps/frontend/next.config.ts` and `apps/backend/next.config.ts`.
- [ ] All `tests/*.test.mjs` and `scripts/verify-*.mjs` execute against `apps/frontend/src` and `apps/backend/src` with 0 references to root `src/`.
- [ ] Split CI workflows (`frontend-ci.yml`, `backend-ci.yml`, `ml-service-ci.yml`) pass after root `ci.yml` transition.
- [ ] Live split FE ↔ BE ↔ Supabase ↔ ML smoke tests pass (currently BLOCKED pending live environment).
- [ ] Explicit user/supervisor approval recorded.

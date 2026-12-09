# Phase 6 Retirement Change Inventory

- **Date:** 2026-12-09
- **Branch:** `integration/origin-main-reconcile` (`44bb957547cbbbca02070bc9ac89f86ec7a4b578`)
- **Worktree:** `D:\AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees\integration-origin-main-reconcile`
- **Commit/Push Status:** Uncommitted & unpushed (reversible via `git checkout --`)

---

## 1. Git Change Counts (Post-Retirement)

| Category | Count | Notes |
|---|---:|---|
| **Staged removals (`D` in index)** | 11 | Legacy tracked `.pyc` files under `ml-service/**/__pycache__/` (`cpython-314.pyc`) |
| **Modified tracked (`M` in working tree)** | 39 | Root config/CI (`ci.yml`, `.gitignore`, `eslint.config.mjs`, `package.json`, `tsconfig.json`), ML (`manager.py`, `main.py`), 7 `scripts/verify-*.mjs`, `ts-loader.mjs`, 24 `tests/*.test.mjs` |
| **Deleted tracked (`D` in working tree)** | 248 | Legacy `src/` (239), `next.config.ts` (1), `postcss.config.mjs` (1), `public/` (7) |
| **Removed duplicated untracked files** | 4 | `src/lib/categories/registry.ts`, `src/lib/finance/{engine,index,types}.ts` (SHA-256 identical copies preserved in `apps/frontend/src` and `apps/backend/src`) |
| **Untracked (`??` including Phase 6 deliverables)** | 519 | Consolidated `apps/frontend/`, `apps/backend/`, `config/category-registry/`, `config/financial-risk-rules-v1.json`, `scripts/generate_category_registry.py`, `.github/workflows/{frontend,backend,ml-service}-ci.yml`, `tests/phase{2,3,4}*.test.mjs`, `docs/archive/final_sdd/`, Phase 3–6 reports |

---

## 2. Modified Tracked Files (39)

### Configuration & CI (5)
- `.github/workflows/ci.yml` — Migrated lint/typecheck/build jobs to `apps/frontend` & `apps/backend`, added `FE`/`BE` test steps, retained `ml-tests` & `'feat/**'`.
- `.gitignore` — Safeguards for nested `apps/**/.next/`, `apps/**/node_modules/`, Python caches, build outputs.
- `eslint.config.mjs` — Ignores nested `apps/**`, `node_modules/**`, `.venv/**`, `ml-service/**` when running root ESLint over `tests/` & `scripts/`.
- `package.json` — Preserved `test` & `seed:admin`; replaced root Next.js commands with split `apps/frontend` & `apps/backend` delegations.
- `tsconfig.json` — Removed stale `@/* -> ./src/*` mapping; set `"files": ["eslint.config.mjs"]` for clean root `tsc --noEmit`.

### ML Service (2)
- `ml-service/datasets/manager.py`
- `ml-service/main.py`

### Test Loader & Migrated Verification Scripts (8)
- `tests/helpers/ts-loader.mjs` — Resolves `@/` to `apps/frontend/src` or `apps/backend/src` with zero dependency on root `src/`.
- `scripts/verify-catalog-20plus.mjs`
- `scripts/verify-module2.mjs`
- `scripts/verify-module3.mjs`
- `scripts/verify-module4.mjs`
- `scripts/verify-module7.mjs`
- `scripts/verify-module8.mjs`
- `scripts/verify-module9.mjs`

### Migrated Node Tests (24)
- `tests/batch1-database-submission.test.mjs`
- `tests/batch2-pipeline-regression.test.mjs`
- `tests/geography-pakistan.test.mjs`
- `tests/module1-auth-rbac.test.mjs`
- `tests/module2-wizard-project.test.mjs`
- `tests/module3-smart-aggregation.test.mjs`
- `tests/module4-feature-engineering.test.mjs`
- `tests/module5-competition-visualization.test.mjs`
- `tests/module5-pagination-regression.test.mjs`
- `tests/module5-rent-query-regression.test.mjs`
- `tests/module6-ai-advisory.test.mjs`
- `tests/module7-theme-configurator.test.mjs`
- `tests/module8-guest-checkout.test.mjs`
- `tests/module8-order-fulfilment.test.mjs`
- `tests/module8-seo.test.mjs`
- `tests/module8-storefront-deployment.test.mjs`
- `tests/task10-storefront-seo-integrity.test.mjs`
- `tests/task11-admin-sync-api-protection.test.mjs`
- `tests/task13-production-hardening.test.mjs`
- `tests/task2-security-remediation.test.mjs`
- `tests/task3-wizard-feasibility.test.mjs`
- `tests/task8-oauth-project-authorization.test.mjs`
- `tests/task9-1-checkout-idempotency-fallback.test.mjs`
- `tests/task9-checkout-order-integrity.test.mjs`

---

## 3. Retired Tracked Root Files (248)

- `next.config.ts` — Superseded by `apps/frontend/next.config.ts` and `apps/backend/next.config.ts`.
- `postcss.config.mjs` — Superseded by `apps/frontend/postcss.config.mjs`.
- `public/` (`7` tracked SVG files: `favicon.svg`, `file.svg`, `globe.svg`, `next.svg`, `og-image.svg`, `vercel.svg`, `window.svg`) — Identical files exist in `apps/frontend/public/` and `apps/backend/public/`.
- `src/` (`239` tracked files + `4` previously untracked duplicates) — Completely migrated to `apps/frontend/src/` and `apps/backend/src/`.

---

## 4. Phase 6 Added Files

- `apps/frontend/scripts/run-tests.mjs` — Deterministic frontend test suite runner (`npm --prefix apps/frontend test` -> 80/80 pass).
- Updated `apps/frontend/package.json` (`"test": "node scripts/run-tests.mjs"`) and `.github/workflows/frontend-ci.yml`.
- Phase 6 documentation deliverables:
  - `docs/architecture/PHASE_6_ROOT_RETIREMENT_REPORT.md`
  - `docs/architecture/PHASE_6_FINAL_REPOSITORY_STRUCTURE.md`
  - `docs/testing/PHASE_6_POST_RETIREMENT_VERIFICATION.md`
  - `docs/git/PHASE_6_RETIREMENT_CHANGE_INVENTORY.md`
  - `docs/PHASE_4_5_6_MASTER_EXECUTION_REPORT.md`
  - Updated `docs/deployment/PAYMENT_POLICY_DECISION_BLOCKER.md`

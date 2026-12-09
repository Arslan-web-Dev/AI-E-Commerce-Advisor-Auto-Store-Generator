# Phase 8 Final Regression Report

- **Date:** 2026-12-09
- **Branch / Worktree:** `integration/origin-main-reconcile` @ `44bb957547cbbbca02070bc9ac89f86ec7a4b578` (`D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile`)
- **Execution Condition:** Executed **after** all Phase 8 code/config edits (`ml-service/datasets/contract.py`, `ml-service/models/preprocessor.py`, `ml-service/.env.example`, `ml-service/Dockerfile`, `render.yaml`, `apps/frontend/.env.example`) and root retirement (`src/`, `next.config.ts`, `postcss.config.mjs`, `public/` removed).

---

## 1. Local Automated Regression Matrix

| Stack | Check | Exact Command | Exit Code | Status | Observed Count / Details |
|---|---|---|---:|---|---|
| Frontend | ESLint | `npm --prefix apps/frontend run lint` | `0` | **PASS** | `0` errors (`16` pre-existing warnings) |
| Frontend | TypeScript | `npm --prefix apps/frontend run typecheck` | `0` | **PASS** | `tsc --noEmit` exited `0` |
| Frontend | Automated tests | `npm --prefix apps/frontend test` | `0` | **PASS** | `tests 80, pass 80, fail 0, skipped 0` |
| Frontend | Next.js build | `npm --prefix apps/frontend run build` | `0` | **PASS** | Production webpack build succeeded |
| Backend | ESLint | `npm --prefix apps/backend run lint` | `0` | **PASS** | `0` errors, `0` warnings |
| Backend | TypeScript | `npm --prefix apps/backend run typecheck` | `0` | **PASS** | `tsc --noEmit` exited `0` |
| Backend | Automated tests | `npm --prefix apps/backend test` | `0` | **PASS** | `tests 126, pass 126, fail 0, skipped 0` |
| Backend | Next.js build | `npm --prefix apps/backend run build` | `0` | **PASS** | Production webpack build succeeded |
| Root | ESLint | `npm run lint` | `0` | **PASS** | `0` errors (`tests/` & `scripts/`) |
| Root | TypeScript | `npx tsc --noEmit` | `0` | **PASS** | `0` errors |
| Root | Full Node suite | `npm test` | `0` | **PASS** | `tests 126, pass 126, fail 0, skipped 0` |
| Root | 35-category & finance parity | `phase2` + `phase3` (inside `npm test`) | `0` | **PASS** | All 35 categories, 5 aliases, PKR math, TS↔Python parity pass |
| Root | Verification scripts | `node scripts/verify-*.mjs` (all 7) | `0` | **PASS** | `verify-catalog-20plus`, `verify-module{2,3,4,7,8,9}` all exit `0` |
| ML Service | Compile check | `python -m compileall -q ml-service` | `0` | **PASS** | `0` syntax errors |
| ML Service | Contract validation | `python test_phase1_contract.py` | `0` | **PASS** | All contract/leakage/governance checks pass (`str` + `Path` fix verified) |
| ML Service | Category registry | `python test_phase2_category_registry.py` | `0` | **PASS** | 35 categories & zero embedded assumptions verified |
| ML Service | Financial engine | `python test_phase3_financial_engine.py` | `0` | **PASS** | Deterministic PKR engine verified |
| ML Service | Security / Auth | `python test_auth_security.py` | `0` | **PASS** | Fail-closed & constant-time `x-api-key` checks pass |
| ML Service | OI-6 Governance | `python test_task12_1_governance.py` | `0` | **PASS** | Supervised gate verified `BLOCKED / UNAPPROVED` |
| ML Service | Pipeline & sparse preprocessing | `python test_pipeline.py` | `0` | **PASS** | All 8x8 candidates train cleanly with memory-efficient `sparse_output=True, dtype=np.float32` |
| ML Service | Full pytest suite | `python -m pytest -q` (from `ml-service/`) | `0` | **PASS** | `38 passed, 9 warnings in 28.52s` |

---

## 2. Large Dataset Read-Only Contract Validation (`punjab-scenario-v1`)

Executed directly via `ml-service/datasets/contract.py` (`validate_scenario_csv(..., chunksize=50000)` & `is_punjab_scenario_csv`) against local untracked dataset files in the original worktree (read-only):

| Dataset Artifact | Rows | Localities | Categories | `valid` | Duplicates | Provenance Flags | Status |
|---|---:|---:|---:|:---:|---:|---|---|
| `Punjab_Dataset_Part_01_of_20.csv` | 87,400 | Batch 1 (`Big`) | 35 | `True` | 0 | `synthetic` / `synthetic_not_verified`, 100% null `source_record_id` | **PASS (Contract)** |
| `Punjab_Full_Dataset_1_748_000_Scenarios.csv` | 1,748,000 | 287 | 35 | `True` | 0 | `synthetic` / `synthetic_not_verified`, 100% null `source_record_id` | **PASS (Contract)** |

> **Governance Reminder:** Contract validity confirms schema/chunk-streaming integrity only. `approved_for_production` remains `False` and `OI-6` remains `BLOCKED / UNAPPROVED`.

---

## 3. Non-Local Environments (`GitHub CI`, `Staging`, `Production`)

| Layer | Status | Reason |
|---|---|---|
| GitHub Actions live CI runs | **NOT RUN** | Awaits Commit & Push approval (Part 13) |
| Staging live runtime / Supabase RLS | **BLOCKED / NOT RUN** | Awaits Staging deployment approval & staging credentials (Part 16) |
| Production live runtime / migrations | **NOT RUN** | Separate explicit production approval gate (Part 17) |

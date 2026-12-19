# AI Feasibility Advisor — ML Pipeline Reconciliation, Hardening & Google Colab Readiness Report

**Repository:** `AI-E-Commerce-Advisor-Auto-Store-Generator`  
**Branch:** `main`  
**Target Governance Gate (`OI-6`):** `BLOCKED` / `UNAPPROVED` (`ml-service/config/label_approval.json`)  

---

## 1. Executive Summary

This reconciliation aligns the legacy 5-category / random-split synthetic ML training workflow (`v2.0-fr4`, 41 columns) with the canonical Punjab 35-category (`punjab-categories-v1`), 30-column contract (`punjab-scenario-v1`), target-specific leakage prevention (`punjab-feature-policy-v1`), locality-aware cross-validation, bounded-memory chunked ingestion, `v2` artifact manifests, FastAPI/Next.js/Supabase API synchronization, and a clean Google Colab training package (`ml-service/colab/`).

Key non-negotiable governance invariants preserved:
- `OI-6` (`feasibility_class`, `feasibility_score`) remains **`BLOCKED` / `UNAPPROVED`**.
- Experimental sandbox models are never auto-promoted (`approved_for_production = false`, `is_active = false`).
- Deterministic TypeScript/Python financial engine (`financial-engine-v1`) and MCDA fallback remain authoritative for live serving while no production ML model is approved.

---

## 2. Reconciled Subsystems (Before vs. After)

| Area | Before Reconciliation | After Reconciliation | Primary Files |
|---|---|---|---|
| **Category Scope** | Legacy 5-category hardcoded whitelist (`APPROVED_MODULE4_CATEGORIES`) at `/predict` and backend `/api/ml/predict` | Single canonical source `config/category-registry/punjab-categories-v1.json` (**35 categories**, `BIZ-001`–`BIZ-035`) + approved legacy aliases; unknown categories fail closed (`ValueError` / `400`) | `ml-service/datasets/category_registry.py`, `ml-service/models/label_policy.py`, `apps/backend/src/lib/categories/registry.ts`, `apps/backend/src/app/api/ml/predict/route.ts` |
| **Dataset Contract** | 41-column legacy generator vs. 30-column `punjab-scenario-v1` contract mismatched | `punjab-scenario-v1` (30 columns, `FEATURE_CONTRACT_VERSION = punjab-feature-contract-v1`) is authoritative; explicit `adapt_legacy_fr4_to_punjab_contract()` migration adapter added with `locality_id` & accounting checks | `ml-service/datasets/contract.py`, `ml-service/datasets/scalable_loader.py` |
| **Feature & Leakage Governance** | Legacy feature filtering in `trainer.py` did not invoke `governance/feature_schema.py` end-to-end | `trainer.py` uses governed feature schema + `assert_no_target_leakage()` and outputs per-experiment `build_feature_selection_report()` (included/excluded columns + reasons); `GET /governance/features` exposes schema live | `ml-service/governance/feature_schema.py`, `ml-service/governance/leakage.py`, `ml-service/models/trainer.py`, `ml-service/main.py` |
| **Validation & Splitting** | Random `train_test_split` and ungrouped `KFold`/`StratifiedKFold` | Locality-grouped splits (`StratifiedGroupKFold` / `GroupShuffleSplit` holdout + `StratifiedGroupKFold` / `GroupKFold` CV via `locality_id`), strict group disjointness checks, CV-mean selection (`cv_score` then `-cv_std`) before single holdout evaluation | `ml-service/governance/splitting.py`, `ml-service/models/trainer.py` |
| **Large Dataset Scalability** | Full in-memory CSV loads duplicating DataFrames | Streaming chunked loader (`load_training_dataframe`) supporting CSV/Parquet, `tracemalloc` memory reporting, deterministic locality-group bounded sampling (`max_rows`), SHA-256 dataset manifest | `ml-service/datasets/scalable_loader.py` |
| **Evaluation & Calibration** | Basic classification/regression metrics only | Expanded classification (`pr_auc`, `brier_score`, `log_loss`, `per_class_metrics`), regression (`wape_pct`, `smape_pct`, `mape_nonzero_pct`, `residual_analysis`), and `evaluate_by_category()` | `ml-service/models/evaluator.py` |
| **Artifact & Serving Integrity** | Partial manifest metadata | `v2` manifests recording `category_registry_version`, `feature_policy_version`, `target_definition_version`, `validation_strategy`, `dataset_manifest`, `cv_metrics_summary`, `holdout_metrics_summary`, `library_versions` + fail-closed `load_verified_artifact()`, shared `prepare_inference_dataframe()`, and `POST /models/rollback` | `ml-service/models/artifact_integrity.py`, `ml-service/models/preprocessor.py`, `ml-service/main.py` |
| **Backend / Admin UI Alignment** | Backend 5-category gate and partial training payload | Backend `/api/ml/predict` validates all 35 categories via `resolveCategory()`; `/api/ml/train` & `ml-registry-sync.ts` forward/persist `validation_strategy`, `group_column`, `chunksize`, `max_rows`, `category_registry_version`, `feature_policy_version`, `locality_aware`; `/admin/ml` exposes 35 categories and experimental Punjab targets | `apps/backend/src/app/api/ml/predict/route.ts`, `apps/backend/src/app/api/ml/train/route.ts`, `apps/backend/src/lib/ml-client.ts`, `apps/backend/src/lib/ml-registry-sync.ts`, `apps/frontend/src/app/admin/ml/page.tsx` |

---

## 3. Google Colab Readiness (`ml-service/colab/`)

Prepared artifacts for Colab CPU/High-RAM/GPU execution without hardcoded secrets:
- `ml-service/colab/feasibility_training.ipynb`: Governed end-to-end training & evaluation notebook (`nbformat: 4`, 10 cells).
- `ml-service/colab/training_config.yaml`: Shared declarative configuration contract (`local` & `colab` execution modes, `punjab-scenario-v1`, `grouped_by_locality` splitting, `auto_activate_production: false`).
- `ml-service/colab/requirements-colab.txt`: Pinned runtime dependencies for Colab environments.
- `ml-service/colab/README.md`: CPU vs. T4/L4 GPU guidance, Google Drive dataset mounting, `max_rows` vs. `chunksize` memory guidance for 1,748,000-row datasets, and Colab Secrets setup (`ML_SERVICE_API_KEY`, optional `SUPABASE_URL`, optional server-only `SUPABASE_SERVICE_ROLE_KEY`).

---

## 4. Known Scope Boundaries & Operational Limits

1. **Parquet Local Engine:** `pyarrow` / `fastparquet` are not installed in the local Windows `.venv`; `.csv` streaming and ingestion run natively, while `.parquet` requires installing an optional Parquet engine (included in Colab environments).
2. **Representative Scale Benchmark:** Validated locally up to **20,000 rows** (40 localities, 35 categories); full 1,748,000-row training is intended for Colab High-RAM / production compute environments.
3. **Production Serving Block:** Zero trained models are promoted to production (`OI-6` remains `BLOCKED` and `auto_promote_active = false`).
4. **Live Environment & CI Status:** Staging/production Supabase credentials, remote CI execution after push, and Google Colab cloud execution remain outside local sandbox scope.

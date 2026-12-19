# AI Feasibility Advisor — ML Pipeline Reconciliation, Hardening & Google Colab Readiness Report

**Repository:** `AI-E-Commerce-Advisor-Auto-Store-Generator`  
**Branch:** `fix/ml-pipeline-final-correctness`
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
| **Large Dataset Scalability** | Full in-memory CSV loads duplicating DataFrames | Streaming chunked loader (`load_training_dataframe`) supporting CSV/Parquet, `tracemalloc` memory reporting, deterministic locality-group bounded sampling (`max_rows`), SHA-256 dataset manifest; `load_staged_parquet_dataframe()` materializes an already-staged verified directory without re-staging so staging provenance is preserved | `ml-service/datasets/scalable_loader.py` |
| **Evaluation & Calibration** | Basic classification/regression metrics only | Expanded classification (`pr_auc`, `brier_score`, `log_loss`, `per_class_metrics`), regression (`wape_pct`, `smape_pct`, `mape_nonzero_pct`, `residual_analysis`), and `evaluate_by_category()` | `ml-service/models/evaluator.py` |
| **Bounded-Memory Streaming Evaluation** | Holdout diagnostics required all rows in memory | `StreamingRegressionEvaluator` / `StreamingClassificationEvaluator` / `StreamingCategoryBreakdown` use exact sufficient statistics where possible and a deterministic bounded priority reservoir for order-dependent diagnostics (AUC/PR-AUC, residual median/p95). Truncation and unseen holdout labels are disclosed in metadata; exact metrics match the in-memory evaluators at sufficient capacity. | `ml-service/models/streaming_metrics.py`, `ml-service/models/trainer.py` |
| **Multi-Pass Out-of-Core Training** | No streaming training/checksum-gated Parquet workflow | `train_incremental_from_parquet()` performs multi-pass bounded streaming: fail-closed manifest/checksum/schema/group validation, deterministic dev-only preprocessing sample, streaming `partial_fit` SGD, and disjoint locality-hashed holdout evaluation. The path truthfully records `cv_metrics = null`, `cv_metrics_available = false`, `training_execution_strategy = out_of_core_parquet_streaming`, `training_mode = experimental_sandbox`, `approved_for_production = false`, and can never pass the serving gate. | `ml-service/models/trainer.py`, `ml-service/models/label_policy.py`, `ml-service/models/streaming_metrics.py` |
| **Artifact & Serving Integrity** | Partial manifest metadata | `v2` manifests recording `category_registry_version`, `feature_policy_version`, `target_definition_version`, `validation_strategy`, `dataset_manifest`, `model_parameters`, `class_labels`, `category_breakdown`, `feature_selection_report`, provenance/eligibility reports, `cv_metrics_summary`, `holdout_metrics_summary`, `library_versions`; atomic artifact/manifest/comparison writes (temp file + `os.replace`); fail-closed `load_verified_artifact()` (including CV metadata consistency and `feature_columns`/`training_mode`/`approved_for_production` manifest-vs-bundle consistency); shared `prepare_inference_dataframe()`, and `POST /models/rollback` | `ml-service/models/artifact_integrity.py`, `ml-service/models/preprocessor.py`, `ml-service/main.py` |
| **Parquet Staging & Integrity** | Ad-hoc Parquet parts with no manifest/checksum verification | Atomic partitioned staging (`part-XXXXXX.parquet` + `parquet_manifest.json` v2) with per-part SHA-256 checksums, stale-shard removal, manifest fingerprint verification (`manifest_version == "punjab-dataset-manifest-v2"`, `columns_loaded` vs. Parquet headers, `loaded_rows` vs. summed partition row counts), fail-closed group/value/schema checks, complete streamed `validate_parquet_dataset()`, and locality-complete bounded sampling. Partial Punjab schemas fail closed under contract validation and out-of-core training. | `ml-service/datasets/scalable_loader.py` |
| **Reproducible Benchmarks** | Ad-hoc timing output only | Runtime-measured benchmark runner with hardware/library metadata, process-RSS sampling (win32/resource/optional psutil), a deterministic synthetic smoke profile, and a `full_1748000` profile that fails closed as pending when the real dataset is absent or row count differs. No benchmark result is fabricated. | `ml-service/benchmarks/benchmark_pipeline.py`, `ml-service/benchmarks/benchmark_config.json`, `ml-service/benchmarks/README.md` |
| **Backend / Admin UI Alignment** | Backend 5-category gate and partial training payload | Backend `/api/ml/predict` validates all 35 categories via `resolveCategory()`; `/api/ml/train` & `ml-registry-sync.ts` forward/persist `validation_strategy`, `group_column`, `chunksize`, `max_rows`, `category_registry_version`, `feature_policy_version`, `locality_aware`; `/admin/ml` exposes 35 categories and experimental Punjab targets | `apps/backend/src/app/api/ml/predict/route.ts`, `apps/backend/src/app/api/ml/train/route.ts`, `apps/backend/src/lib/ml-client.ts`, `apps/backend/src/lib/ml-registry-sync.ts`, `apps/frontend/src/app/admin/ml/page.tsx` |

---

## 3. Google Colab Readiness (`ml-service/colab/`)

Prepared artifacts for Colab CPU/High-RAM/GPU execution without hardcoded secrets:
- `ml-service/colab/feasibility_training.ipynb`: Governed end-to-end training & evaluation notebook (`nbformat: 4`, 10 cells) with properly structured multiline cells, CSV/Parquet/partitioned-directory contract validation and atomic partitioned staging, provenance inspection, in-memory CV workflow (materializing verified partitions via `load_staged_parquet_dataframe` without re-staging), and optional out-of-core streaming SGD workflow.
- `ml-service/colab/training_config.yaml`: Shared declarative configuration contract (`local` & `colab` execution modes, `punjab-scenario-v1`, `grouped_by_locality` splitting, `staged_parquet_dir`, `dataset.path: null` because no dataset is bundled (the notebook fails closed until `DATASET_PATH` or `dataset.path` is supplied), `training.execution_strategy` (`in_memory` or `out_of_core`) with bounded batch/preprocessing/reservoir sizes, `auto_activate_production: false`).
- `ml-service/colab/requirements-colab.txt`: Pinned runtime dependencies for Colab environments.
- `ml-service/colab/README.md`: CPU vs. T4/L4 GPU guidance, Google Drive dataset mounting, partitioned Parquet staging/verification and out-of-core workflow instructions, `max_rows` vs. `chunksize` memory guidance for 1,748,000-row datasets, and Colab Secrets setup (`ML_SERVICE_API_KEY`, optional `SUPABASE_URL`, optional server-only `SUPABASE_SERVICE_ROLE_KEY`).

---

## 4. Correctness Hardening & Regression Coverage

Targeted regression tests live in `ml-service/test_ml_pipeline_correctness.py`:
- **Streaming metric parity:** regression, binary/multiclass classification, category breakdown, batch-boundary invariance, exact sufficient statistics, truncated reservoir disclosure/boundedness, deterministic priority sampling, and unseen-holdout-label disclosure/scoring.
- **Staging integrity:** atomic re-staging and stale-shard cleanup, manifest v2/per-part SHA-256 checksums, modified/missing shard and manifest tamper rejection, complete streamed Parquet validation, partitioned raw Parquet directory staging, partial Punjab schema rejection, and fail-closed null/empty/complete-locality group validation.
- **Out-of-core training:** deterministic dev-only preprocessing sample, repeat-run determinism, truthful no-CV metadata across protocol/comparison/report/artifact/manifest, verified fingerprint provenance and mismatch rejection, serving-gate rejection of out-of-core/no-CV artifacts, dev-only classification vocabulary with unseen holdout labels, and fail-closed governance errors (forbidden/unregistered targets, missing group, null/empty/single-locality groups, invalid categories, non-finite regression targets).
- **Benchmarks & Colab:** measured smoke benchmark with RSS/runtime/hardware/library metadata, pending/fail-closed `full_1748000` behavior when the dataset is absent or the row count is wrong, and Colab config/notebook structure and truthful markers.
- **Defense-in-depth regressions (continuation pass):** in-memory trainer holdout isolation for feature stats/class vocabulary (with unaffected fold-local encoding/probability alignment), out-of-core dev-only feature stats, verified-evidence requirements for `dataset_production_verified`, atomic artifact writes with manifest/bundle mismatch rejection, staged manifest cross-checks (`loaded_rows`, `columns_loaded`, `target_col`, `group_column`, canonical `validation_summary`) and the no-restage staged loader, and partial-label-list binary ROC-AUC alignment.

---

## 5. Final Correctness Hardening (Continuation Pass — Verified)

The continuation pass found and fixed the remaining correctness defects below. Each fix has dedicated regression coverage in `ml-service/test_ml_pipeline_correctness.py` (now **20 tests**; the whole ML-service Python suite is **67 tests**, all passing — see Section 6 note on scale limits).

### 5.1 Holdout isolation (in-memory trainer)
- The locality-aware dev/holdout split is built **before** feature-schema construction, constant-column detection, and class-vocabulary/imbalance statistics.
- Constant-column exclusion, feature-schema `row_count`, and class counts use the training partition only; a column that varies only on holdout rows cannot affect feature selection.
- Classification `unique_classes` comes from `y_train` only. Holdout-only classes are never added to model labels; they are disclosed in `comparison_report.validation.imbalance_handling.holdout_unseen_classes` and scored as unseen by the evaluator.
- CV folds encode/decode with fold-local classes and align validation probabilities to the global training-partition label order (`_align_probabilities_to_labels`); this fixes mis-mapped probabilities when a rare class is missing from a fold's training rows. Final holdout probabilities are aligned the same way.

### 5.2 Provenance honesty
- `dataset_fingerprint_verified` is true only when the caller claim is true **and** a fingerprint was actually resolved (verified manifest or file path). Unverified claims are downgraded to `false`.
- Out-of-core `dataset_production_verified` additionally requires a verified manifest fingerprint and a staging `validation_summary.valid is True`.
- Out-of-core training recomputes target eligibility after the verified fingerprint flag is applied to `dataset_info`.

### 5.3 Out-of-core streaming & fail-closed staging
- Staged manifest `target_col` / `group_column` must match the requested training target/group.
- A manifest declaring canonical `punjab-scenario-v1` must record `contract_validation_performed = true` and `validation_summary.valid = true` unless it carries `schema_adapted_from` (explicit legacy adapter).
- Pass 0 constant-column and string-cardinality statistics are computed over the dev partition only (`dev_row_count`), so holdout rows cannot change the feature schema.
- `verify_parquet_partitions` enforces `manifest_version == "punjab-dataset-manifest-v2"`, cross-checks `columns_loaded` against actual Parquet headers, and cross-checks `loaded_rows` against the summed partition row counts (after checksum verification).
- `load_staged_parquet_dataframe()` materializes a verified staged directory without re-staging, validating manifest/checksums/target/group and preserving the original manifest fields plus materialization metadata.

### 5.4 Artifact, manifest and metric integrity
- Artifact bundles, v2 sidecar manifests, and comparison reports are written atomically (temp file + `os.replace`) in both trainers.
- `load_verified_artifact()` now also fails closed on manifest-vs-bundle mismatches for `feature_columns`, `training_mode`, and `approved_for_production`; manifest path lookup is deduplicated.
- Binary classification ROC-AUC selects the positive-class probability column from `pos_label` instead of a hardcoded column index, so partial label lists (e.g. `["a", "b", "c"]` with only `a`/`c` observed) yield the correct AUC.

### 5.5 Colab & CI
- `training_config.yaml` `dataset.path` is `null`: no nonexistent sample path is implied and notebook cell 5 fails closed with an explicit message unless `DATASET_PATH` or `dataset.path` is supplied.
- Notebook cell 6 in-memory mode uses `load_staged_parquet_dataframe` (no re-staging; original staging manifest/checksum/fingerprint provenance preserved) and rejects canonical-schema manifests lacking a successful `validation_summary`.
- `.github/workflows/ci.yml` `ml-tests` now runs `python -m pytest test_ml_pipeline_correctness.py -q`; the whole-suite `.github/workflows/ml-service-ci.yml` already collects it.

### 5.6 New regression tests (6)
- `test_in_memory_trainer_ignores_holdout_for_feature_stats_and_class_vocabulary`
- `test_out_of_core_feature_stats_ignore_holdout_rows`
- `test_dataset_production_verification_requires_verified_evidence`
- `test_artifact_write_is_atomic_and_manifest_bundle_mismatches_fail_closed`
- `test_staged_manifest_integrity_cross_checks_and_staged_loader`
- `test_probability_alignment_and_binary_metrics_with_partial_label_list`

---

## 6. Known Scope Boundaries & Operational Limits

1. **Parquet Engine:** `pyarrow` (26.0.1 in the local `.venv`) and `pandas`/`scikit-learn` support local partitioned Parquet staging, validation and out-of-core training. The base system Python may lack optional dependencies; use the repository `.venv` or install `ml-service/requirements.txt` (including `pyarrow`).
2. **Representative Scale Benchmark:** The local 20,000-row test exercises streaming ingestion and in-memory training; the smoke benchmark profile exercises partitioned staging + out-of-core training on 1,500 synthetic rows. The **1,748,000-row benchmark has not been executed in this environment** — it remains explicitly pending (`BENCHMARK PENDING`) until the real dataset is supplied and the profile is run in an appropriate environment.
3. **Production Serving Block:** Zero trained models are promoted to production (`OI-6` remains `BLOCKED` and `auto_promote_active = false`). Out-of-core artifacts additionally fail the serving gate because they truthfully carry no CV metrics.
4. **Live Environment & CI Status:** Staging/production Supabase credentials, remote CI execution after push, and Google Colab cloud execution remain outside local sandbox scope.

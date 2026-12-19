# Google Colab Training & Experimentation Guide

This folder prepares the **AI Feasibility Advisor** (`punjab-scenario-v1`, 35 canonical categories) for reproducible training and evaluation in Google Colab without modifying governance gates (`OI-6`, target leakage prevention, or locality-grouped cross-validation).

## 1. Contents

- [`feasibility_training.ipynb`](feasibility_training.ipynb) — End-to-end governed training notebook.
- [`training_config.yaml`](training_config.yaml) — Shared declarative configuration contract (`local` & `colab` modes).
- [`requirements-colab.txt`](requirements-colab.txt) — Tested package versions for Colab runtimes.

## 2. Runtime Requirements (CPU vs GPU)

- **CPU Runtime (Standard / High-RAM):** Recommended for linear models (`ridge`, `lasso`, `linear_regression`), `decision_tree`, `random_forest`, `extra_trees`, and 87,400–250,000 row slices. High-RAM CPU (or 51 GB Colab Pro) is recommended for full `1,748,000`-row ingestion when `max_rows: null`.
- **T4 / L4 GPU Runtime:** Useful only if restricting to `xgboost` / `xgboost_regressor` with `tree_method="hist"` + `device="cuda"` on 1.748M rows. Do **not** require GPU for scikit-learn models.

## 3. Dataset Connection Instructions

1. Upload your validated `punjab-scenario-v1` CSV parts (30 columns, 35 categories), Parquet file, or partitioned Parquet directory to Google Drive (e.g. `MyDrive/AI-Ecommerce-Advisor/datasets/`).
2. Mount Drive inside Colab (`drive.mount('/content/drive')`). No dataset is bundled with the repository: set the `DATASET_PATH` environment variable in cell 5 (recommended) or set `dataset.path` in [`training_config.yaml`](training_config.yaml) (it defaults to `null` and fails closed when unconfigured). A `.csv`/`.parquet` file, a raw Parquet directory, or an already-staged directory containing `parquet_manifest.json` is supported.
3. Cell 5 validates the dataset (streaming CSV contract check or batch-wise `validate_parquet_dataset` with manifest/checksum verification) and stages it atomically into partitioned Parquet at `dataset.staged_parquet_dir` (`part-XXXXXX.parquet` + `parquet_manifest.json` with per-part SHA-256 checksums). An already-staged directory is verified and reused directly when `max_rows` is `null`. In-memory training materializes the verified partitions via `load_staged_parquet_dataframe` without re-staging, so the staging manifest, checksums and fingerprint provenance are preserved.
4. For 1.748M-row memory-bounded experiments, either:
   - Keep `max_rows: null` on Colab High-RAM with `chunksize: 50000` and optional out-of-core training, **or**
   - Set `dataset.max_rows` (e.g. `250000`) to perform deterministic locality-grouped bounded sampling (transparently recorded as `sampling_applied: true` in both `dataset_manifest` and model `.manifest.json`).
5. Set `training.execution_strategy` to `out_of_core` to run multi-pass streaming SGD (`train_incremental_from_parquet`) over the staged partition directory with bounded preprocessing sampling and a deterministic locality-hashed holdout (`training.out_of_core.*` controls batch/reservoir sizes). This path performs no cross-validation, records `cv_metrics: null` / `cv_metrics_available: false`, always stays `experimental_sandbox`, and is rejected by the serving gate. Keep `in_memory` for locality-grouped CV model comparison.

## 4. Credentials & Colab Secrets (Zero Hardcoded Keys)

If enabling optional Supabase `model_registry` upload or private artifact storage, configure **Colab Secrets** (left sidebar key icon) or environment variables:

- `ML_SERVICE_API_KEY` — Any random >= 32-char string required by `ml-service/config.py` (never a placeholder).
- `SUPABASE_URL` — Optional; required only if `supabase.sync_enabled: true`.
- `SUPABASE_SERVICE_ROLE_KEY` — Optional; **server/admin training runtime only**, never commit or expose to frontend code.

## 5. Governance Guarantees

1. **Category Registry:** Validates all 35 `BIZ-001`..`BIZ-035` categories and approved legacy aliases; unknown categories fail closed.
2. **Leakage Prevention:** Excludes `scenario_id`, `source_record_id`, provenance columns, and target-specific accounting identities (`monthly_sales_pkr`, `monthly_cogs_pkr`, `monthly_rent_pkr`, etc. when targeting `net_operating_profit_pkr`).
3. **Locality-Grouped Splitting:** Confines every `locality_id` exclusively to either dev or holdout, and exclusively to train or val per CV fold.
4. **CV-Based Selection:** Selects the best candidate by CV mean score (`cv_score`); holdout metrics are computed **once** after model selection.
5. **OI-6 Block Preserved:** Experimental artifacts are always saved with `training_mode = "experimental_sandbox"`, `approved_for_production = false`, and `is_active = false`.

## 6. Local Execution Equivalent

```powershell
# Run locally from repository root with your virtual environment:
$env:ML_SERVICE_API_KEY = "<32-char-local-secret>"
.\.venv\Scripts\python.exe -m pytest -q ml-service
.\.venv\Scripts\python.exe ml-service\test_phase4_ml_reconciliation.py

# Reproducible runtime/RSS benchmark (measured at runtime; full 1.748M stays pending without dataset):
.\.venv\Scripts\python.exe ml-service\benchmarks\benchmark_pipeline.py --profile smoke_synthetic
.\.venv\Scripts\python.exe ml-service\benchmarks\benchmark_pipeline.py --profile full_1748000
```

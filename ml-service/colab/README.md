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

1. Upload your validated `punjab-scenario-v1` CSV parts (30 columns, 35 categories) or Parquet export to Google Drive (e.g. `MyDrive/AI-Ecommerce-Advisor/datasets/`).
2. Mount Drive inside Colab (`drive.mount('/content/drive')`) and update `dataset.path` in [`training_config.yaml`](training_config.yaml) (or override `DATASET_PATH` in cell 4).
3. For 1.748M-row memory-bounded experiments, either:
   - Keep `max_rows: null` on Colab High-RAM with sparse `OneHotEncoder(dtype=np.float32)` + `chunksize: 50000`, **or**
   - Set `dataset.max_rows` (e.g. `250000`) to perform deterministic locality-grouped bounded sampling (transparently recorded as `sampling_applied: true` in both `dataset_manifest` and model `.manifest.json`).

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
```

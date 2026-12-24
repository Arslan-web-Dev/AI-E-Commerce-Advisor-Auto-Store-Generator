"""Comprehensive ML Pipeline Reconciliation, Governance, Locality Split, Scale & Colab tests.

Covers Issues 1–10:
- Canonical 35-category registry & legacy alias normalization
- 30-column punjab-scenario-v1 contract validation & legacy 41-column migration adapter
- Authoritative feature governance & target-specific leakage prevention
- Locality-aware group holdout & StratifiedGroupKFold/GroupKFold disjointness
- CV-based model selection with single post-selection holdout evaluation
- Artifact SHA-256 & schema/category-registry manifest compatibility
- FastAPI 35-category /predict, /governance/features, /training-policy, /models/rollback
- Representative 20,000-row streaming ingestion & training memory/throughput benchmark
- Google Colab configuration & notebook validation (no hardcoded secrets)
"""

import json
import sys
import tempfile
import time
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

ML_SERVICE_DIR = Path(__file__).resolve().parent
REPO_ROOT = ML_SERVICE_DIR.parent
sys.path.insert(0, str(ML_SERVICE_DIR))

import main  # noqa: E402
import models.trainer as trainer  # noqa: E402
from config import ARTIFACT_SCHEMA_VERSION, FEATURE_SCHEMA_VERSION  # noqa: E402
from datasets.category_registry import (  # noqa: E402
    EXPECTED_REGISTRY_VERSION,
    canonicalize_category_value,
    get_categories,
    normalize_category_columns,
)
from datasets.contract import (  # noqa: E402
    LEGACY_FR4_SCHEMA_VERSION,
    PUNJAB_35_CATEGORIES,
    RAW_COLUMNS,
    SCHEMA_VERSION,
    adapt_legacy_fr4_to_punjab_contract,
    detect_dataset_schema,
    validate_scenario_dataframe,
)
from datasets.sample_dataset_generator import generate_punjab_feasibility_dataset  # noqa: E402
from datasets.scalable_loader import load_training_config, load_training_dataframe  # noqa: E402
from governance.feature_schema import build_feature_schema  # noqa: E402
from governance.leakage import LeakageError, assert_no_target_leakage  # noqa: E402
from governance.targets import evaluate_target_eligibility  # noqa: E402
from models.artifact_integrity import load_verified_artifact, write_artifact_manifest  # noqa: E402
from models.label_policy import artifact_ready_for_serving, load_label_policy  # noqa: E402


def _build_punjab_35cat_df(
    num_rows: int = 350,
    num_localities: int = 14,
    seed: int = 42,
) -> pd.DataFrame:
    """Build deterministic punjab-scenario-v1 fixture covering all 35 categories & multi-locality groups."""
    rng = np.random.default_rng(seed)
    categories = sorted(PUNJAB_35_CATEGORIES.items())
    districts = ["Lahore", "Rawalpindi", "Faisalabad", "Multan", "Gujranwala", "Sialkot", "Vehari"]
    divisions = ["Lahore", "Rawalpindi", "Faisalabad", "Multan", "Gujranwala", "Gujranwala", "Multan"]
    size_classes = ["Big", "Medium", "Small"]

    rows = []
    for idx in range(num_rows):
        cid, cname = categories[idx % len(categories)]
        loc_idx = idx % num_localities
        dist_idx = loc_idx % len(districts)
        area = int(200 + (idx % 12) * 50 + rng.integers(0, 40))
        rent = int(80_000 + dist_idx * 25_000 + rng.integers(0, 20_000))
        sec = rent * 3
        fitout = int(300_000 + (idx % 5) * 100_000)
        equip = int(500_000 + (idx % 7) * 150_000)
        inv = int(400_000 + (idx % 6) * 120_000)
        lic = int(25_000 + (idx % 4) * 10_000)
        wc = int(350_000 + (idx % 5) * 80_000)
        staff = int(2 + (idx % 8))
        payroll = int(staff * 38_000)
        utilities = int(18_000 + (idx % 5) * 4_000)
        other_opex = int(25_000 + (idx % 4) * 6_000)
        sales = int(1_100_000 + equip * 0.45 + inv * 0.55 + rng.integers(-60_000, 120_000))
        cogs = int(round(sales * (0.55 + (idx % 5) * 0.04)))
        gm = round(((sales - cogs) / sales) * 100.0, 2)
        nop = int(sales - cogs - (rent + payroll + utilities + other_opex))

        rows.append(
            {
                "scenario_id": f"PB-REC-{idx + 1:06d}",
                "category_id": cid,
                "business_category": cname,
                "business_subtype": f"urban-sub-{(idx % 3) + 1}",
                "locality_id": f"PB-UL-{loc_idx + 1:03d}",
                "locality_name": f"{districts[dist_idx]} Locality {loc_idx + 1}",
                "district": districts[dist_idx],
                "division": divisions[dist_idx],
                "locality_size_class": size_classes[loc_idx % 3],
                "observation_date": "2026-12-02",
                "business_area_sqft": area,
                "monthly_rent_pkr": rent,
                "security_advance_pkr": sec,
                "fitout_setup_pkr": fitout,
                "equipment_setup_pkr": equip,
                "opening_inventory_pkr": inv,
                "licensing_registration_pkr": lic,
                "working_capital_pkr": wc,
                "staff_count": staff,
                "monthly_payroll_pkr": payroll,
                "monthly_utilities_pkr": utilities,
                "monthly_other_opex_pkr": other_opex,
                "monthly_sales_pkr": sales,
                "monthly_cogs_pkr": cogs,
                "gross_margin_pct": gm,
                "net_operating_profit_pkr": nop,
                "source_record_id": np.nan,
                "evidence_class": "synthetic",
                "verification_status": "synthetic_not_verified",
                "scenario_generation_note": "Deterministic Phase 4 reconciliation test fixture (synthetic).",
            }
        )
    return pd.DataFrame(rows, columns=list(RAW_COLUMNS))


def test_all_35_categories_and_aliases_canonicalized():
    cats = get_categories()
    assert len(cats) == 35
    for c in cats:
        by_id = canonicalize_category_value(c["category_id"])
        by_slug = canonicalize_category_value(c["slug"])
        by_name = canonicalize_category_value(c["display_name"].upper())
        assert by_id["category_id"] == c["category_id"]
        assert by_slug["display_name"] == c["display_name"]
        assert by_name["display_name"] == c["display_name"]

    # Approved legacy aliases resolve cleanly without silent fallback
    alias_res = canonicalize_category_value("Grocery / General Stores")
    assert alias_res["category_id"] == "BIZ-001"
    assert alias_res["display_name"] == "Grocery and general stores"
    assert alias_res["is_legacy_alias"] is True

    with pytest.raises(ValueError, match="Unregistered business_category"):
        canonicalize_category_value("Quantum Space Retail")

    # DataFrame normalization checks category_id vs business_category agreement
    df = pd.DataFrame(
        {
            "category_id": ["BIZ-001", "BIZ-024"],
            "business_category": ["Grocery / General Stores", "it-services-software-digital-agencies"],
        }
    )
    norm_df, rep = normalize_category_columns(df)
    assert list(norm_df["business_category"]) == [
        "Grocery and general stores",
        "IT services, software houses and digital agencies",
    ]
    assert rep["category_count_observed"] == 2

    bad_pair = pd.DataFrame(
        {"category_id": ["BIZ-001"], "business_category": ["IT services, software houses and digital agencies"]}
    )
    with pytest.raises(ValueError, match="mismatch"):
        normalize_category_columns(bad_pair)


def test_dataset_contract_and_legacy_migration_adapter():
    df = _build_punjab_35cat_df(num_rows=140, num_localities=10)
    assert detect_dataset_schema(df.columns) == SCHEMA_VERSION
    report = validate_scenario_dataframe(df, strict_financial_consistency=True)
    assert report["valid"] is True, report["errors"]
    assert report["category_count"] == 35
    assert report["financial_consistency_summary"]["consistent"] is True

    # Invalid locality_id fails closed
    bad_loc = df.copy()
    bad_loc.loc[0, "locality_id"] = "!"
    assert validate_scenario_dataframe(bad_loc)["valid"] is False

    # Legacy 41-col dataset migration adapter produces valid 30-col contract rows
    legacy_df = generate_punjab_feasibility_dataset(num_samples=40, random_seed=12, missing_rate=0.0)
    assert detect_dataset_schema(legacy_df.columns) == LEGACY_FR4_SCHEMA_VERSION
    migrated = adapt_legacy_fr4_to_punjab_contract(legacy_df)
    assert list(migrated.columns) == list(RAW_COLUMNS)
    mig_report = validate_scenario_dataframe(migrated, strict_categories=True)
    assert mig_report["valid"] is True, mig_report["errors"]
    assert mig_report["provenance_summary"]["evidence_classes"] == ["synthetic"]


def test_feature_governance_leakage_and_target_eligibility():
    policy = load_label_policy()
    assert policy["status"] == "BLOCKED"

    elig_nop = evaluate_target_eligibility(
        "net_operating_profit_pkr", {"data_source": "synthetic", "is_sample": True}
    )
    assert elig_nop["target_status"] == "experimental_only"
    assert elig_nop["production_eligible"] is False

    schema = build_feature_schema("net_operating_profit_pkr", list(RAW_COLUMNS))
    for leaked in (
        "scenario_id",
        "source_record_id",
        "evidence_class",
        "monthly_sales_pkr",
        "monthly_cogs_pkr",
        "monthly_rent_pkr",
        "net_operating_profit_pkr",
    ):
        assert leaked not in schema["feature_columns"]

    with pytest.raises(LeakageError):
        assert_no_target_leakage("net_operating_profit_pkr", ["business_category", "monthly_sales_pkr"])

    # Unregistered target rejected for punjab-scenario-v1 training
    df = _build_punjab_35cat_df(num_rows=105, num_localities=10).assign(unregistered_col=1.0)
    with pytest.raises(ValueError, match="not registered"):
        trainer.train_and_compare_models(
            df=df,
            target_col="unregistered_col",
            problem_type="regression",
            candidate_algorithms=["ridge"],
            cv_folds=3,
            artifacts_dir=tempfile.mkdtemp(),
            dataset_info={"is_sample": True, "data_source": "synthetic"},
        )




def test_loader_adapts_legacy_schema_before_target_validation():
    # Legacy FR-4 files do not contain the canonical target until the adapter
    # derives it. Exercise the real loader, not only the adapter function.
    base = _build_punjab_35cat_df(num_rows=70, num_localities=7)
    legacy = pd.DataFrame({
        "district": base["district"],
        "business_category": base["business_category"],
        "shop_area_sqft": base["business_area_sqft"],
        "estimated_monthly_rent_pkr": base["monthly_rent_pkr"],
        "initial_capital_pkr": (
            base["fitout_setup_pkr"] + base["equipment_setup_pkr"]
            + base["opening_inventory_pkr"] + base["licensing_registration_pkr"]
            + base["working_capital_pkr"]
        ),
        "monthly_operating_cost_pkr": (
            base["monthly_rent_pkr"] + base["monthly_payroll_pkr"]
            + base["monthly_utilities_pkr"] + base["monthly_other_opex_pkr"]
        ),
        "expected_monthly_revenue_pkr": base["monthly_sales_pkr"],
        "estimated_monthly_profit_pkr": base["net_operating_profit_pkr"],
        "location_type": base["business_subtype"],
        "city_locality": base["locality_name"],
        "administrative_region": base["division"],
        "data_source": "synthetic",
    })
    with tempfile.TemporaryDirectory() as tmp:
        csv_path = Path(tmp) / "legacy_fr4.csv"
        legacy.to_csv(csv_path, index=False)
        loaded, manifest = load_training_dataframe(
            csv_path,
            target_col="net_operating_profit_pkr",
            group_col="locality_id",
            chunksize=17,
            validate_contract=True,
            adapt_legacy_to_punjab=True,
        )
    assert not loaded.empty
    assert "net_operating_profit_pkr" in loaded.columns
    assert manifest["schema_adapted_from"] == LEGACY_FR4_SCHEMA_VERSION
    assert manifest["detected_schema"] == SCHEMA_VERSION


def test_loader_sampling_keeps_locality_groups_intact_without_validation_report():
    df = _build_punjab_35cat_df(num_rows=400, num_localities=8)
    with tempfile.TemporaryDirectory() as tmp:
        csv_path = Path(tmp) / "group_sample.csv"
        df.to_csv(csv_path, index=False)
        sampled, manifest = load_training_dataframe(
            csv_path,
            target_col="net_operating_profit_pkr",
            group_col="locality_id",
            chunksize=37,
            max_rows=100,
            validate_contract=False,
            random_seed=42,
        )
    assert not sampled.empty
    assert manifest["sampling_applied"] is True
    assert manifest["sampling_strategy"] == "deterministic_complete_locality_groups(max_rows=100)"
    assert sampled["locality_id"].nunique() < df["locality_id"].nunique()
    # Each chosen locality must retain all its original labelled records.
    expected = df[df["locality_id"].isin(sampled["locality_id"].unique())]
    assert len(sampled) == len(expected)



def test_locality_grouped_split_cv_selection_and_holdout_isolation():
    df = _build_punjab_35cat_df(num_rows=280, num_localities=14, seed=42)
    with tempfile.TemporaryDirectory() as tmp1, tempfile.TemporaryDirectory() as tmp2:
        res1 = trainer.train_and_compare_models(
            df=df,
            target_col="net_operating_profit_pkr",
            problem_type="regression",
            candidate_algorithms=["ridge", "lasso", "decision_tree_regressor"],
            validation_strategy="grouped_by_locality",
            group_column="locality_id",
            cv_folds=3,
            test_size=0.2,
            artifacts_dir=tmp1,
            dataset_info={"is_sample": True, "data_source": "synthetic"},
        )
        res2 = trainer.train_and_compare_models(
            df=df,
            target_col="net_operating_profit_pkr",
            problem_type="regression",
            candidate_algorithms=["ridge", "lasso", "decision_tree_regressor"],
            validation_strategy="grouped_by_locality",
            group_column="locality_id",
            cv_folds=3,
            test_size=0.2,
            artifacts_dir=tmp2,
            dataset_info={"is_sample": True, "data_source": "synthetic"},
        )

        # Deterministic reproducibility for fixed seed
        assert res1["best_algorithm"] == res2["best_algorithm"]
        assert res1["leaderboard"][0]["cv_score"] == res2["leaderboard"][0]["cv_score"]

        # Model selection strictly uses CV mean score
        cv_scores = [row["cv_score"] for row in res1["leaderboard"]]
        assert cv_scores == sorted(cv_scores, reverse=True)
        assert res1["comparison_report"]["best_model"]["selection_basis"].startswith("cv_score_mean")

        # Locality disjointness between dev and holdout & inside CV folds
        split_meta = res1["cv_metrics"]["split_metadata"]
        assert split_meta["strategy"] == "grouped_by_locality"
        assert split_meta["group_disjoint_verified"] is True
        train_locs = set(split_meta["train_locality_ids_sample"])
        holdout_locs = set(split_meta["holdout_locality_ids_sample"])
        assert train_locs.isdisjoint(holdout_locs)
        assert len(split_meta["fold_groups"]) == 3
        assert all(fg["disjoint_verified"] for fg in split_meta["fold_groups"])

        # Governed features excluded sales/cogs/rent/opex and identifiers
        assert "monthly_sales_pkr" not in res1["feature_columns"]
        assert "scenario_id" not in res1["feature_columns"]
        assert "locality_id" not in res1["feature_columns"]
        assert "business_category" in res1["feature_columns"]

        # Per-category breakdown and enhanced regression metrics present
        assert "wape_pct" in res1["test_metrics"]
        assert "residual_analysis" in res1["test_metrics"]
        assert len(res1["category_breakdown"]) > 0

        # Artifact manifest & SHA-256 verification
        bundle = load_verified_artifact(Path(res1["artifact_path"]))
        assert bundle["category_registry_version"] == EXPECTED_REGISTRY_VERSION
        assert bundle["training_mode"] == "experimental_sandbox"
        assert bundle["approved_for_production"] is False
        assert artifact_ready_for_serving(bundle) is False

        # Corrupted manifest category_registry_version fails closed
        m_path = Path(res1["artifact_manifest_path"])
        manifest = json.loads(m_path.read_text(encoding="utf-8"))
        manifest["category_registry_version"] = "tampered-version"
        m_path.write_text(json.dumps(manifest), encoding="utf-8")
        with pytest.raises(ValueError, match="category_registry_version mismatch"):
            load_verified_artifact(Path(res1["artifact_path"]))

    # Insufficient locality groups fails closed with informative error
    small_groups = _build_punjab_35cat_df(num_rows=60, num_localities=2)
    with pytest.raises(ValueError, match="Insufficient locality groups"):
        trainer.train_and_compare_models(
            df=small_groups,
            target_col="net_operating_profit_pkr",
            problem_type="regression",
            candidate_algorithms=["ridge"],
            validation_strategy="grouped_by_locality",
            group_column="locality_id",
            cv_folds=5,
            artifacts_dir=tempfile.mkdtemp(),
            dataset_info={"is_sample": True, "data_source": "synthetic"},
        )


class _StubReg:
    def predict(self, df):
        return [0.81]


def test_fastapi_35cat_policy_governance_predict_and_rollback():
    client = TestClient(main.app)
    headers = {"x-api-key": main.ML_SERVICE_API_KEY}

    pol_res = client.get("/training-policy", headers=headers)
    assert pol_res.status_code == 200
    pol = pol_res.json()
    assert pol["category_count"] == 35
    assert pol["category_registry_version"] == EXPECTED_REGISTRY_VERSION
    assert len(pol["canonical_categories"]) == 35
    assert pol["label_policy"]["status"] == "BLOCKED"

    feat_res = client.get("/governance/features?target_column=net_operating_profit_pkr", headers=headers)
    assert feat_res.status_code == 200
    f_gov = feat_res.json()
    assert "monthly_sales_pkr" in f_gov["target_leakage_columns"]
    assert "business_category" in f_gov["feature_columns"]

    # Predict with canonical 35-category entry (BIZ-024) on an explicitly approved fixture bundle
    orig_dir = main.ARTIFACTS_DIR
    orig_active = main.ACTIVE_MODEL_ID
    orig_prev = main.PREVIOUS_ACTIVE_MODEL_ID
    orig_state_path = main.ACTIVE_MODEL_STATE_PATH
    try:
        with tempfile.TemporaryDirectory() as tmp:
            main.ARTIFACTS_DIR = Path(tmp)
            # Activation/rollback persist sandbox state; never write the shared
            # committed active_model.json from a test.
            main.ACTIVE_MODEL_STATE_PATH = Path(tmp) / "active_model.json"
            for mid, ver in (("model-v1", "v1"), ("model-v2", "v2")):
                bundle = {
                    "model_id": mid,
                    "artifact_version": ver,
                    "artifact_schema_version": ARTIFACT_SCHEMA_VERSION,
                    "feature_schema_version": FEATURE_SCHEMA_VERSION,
                    "category_registry_version": EXPECTED_REGISTRY_VERSION,
                    "name": f"Stub {ver}",
                    "algorithm_key": "ridge",
                    "problem_type": "regression",
                    "target_col": "generic_score",
                    "feature_columns": ["business_category", "feature_a"],
                    "feature_names": ["business_category", "feature_a"],
                    "pipeline": _StubReg(),
                    "global_importances": [],
                    "metrics": {"r2": 0.7},
                    "cv_metrics": {"strategy": "grouped_by_locality", "fold_metrics": [{"r2": 0.7}]},
                    "approved_for_production": True,
                    "training_mode": "production",
                    "training_provenance": {"data_source": "observed_outcome"},
                }
                p = Path(tmp) / f"{mid}.joblib"
                joblib.dump(bundle, p)
                write_artifact_manifest(p, bundle)

            main.ACTIVE_MODEL_ID = "model-v1"
            main.PREVIOUS_ACTIVE_MODEL_ID = None
            assert client.post("/models/model-v2/activate", headers=headers).status_code == 200
            assert main.ACTIVE_MODEL_ID == "model-v2"
            assert main.PREVIOUS_ACTIVE_MODEL_ID == "model-v1"

            pred_res = client.post(
                "/predict",
                headers=headers,
                json={
                    "input_features": {
                        "business_category": "IT services, software houses and digital agencies",
                        "feature_a": 2.5,
                    },
                    "feature_schema_version": FEATURE_SCHEMA_VERSION,
                },
            )
            assert pred_res.status_code == 200
            pred_json = pred_res.json()
            assert pred_json["category_resolved"]["category_id"] == "BIZ-024"

            bad_cat_res = client.post(
                "/predict",
                headers=headers,
                json={
                    "input_features": {
                        "business_category": "Unknown Imaginary Store",
                        "feature_a": 2.5,
                    },
                    "feature_schema_version": FEATURE_SCHEMA_VERSION,
                },
            )
            assert bad_cat_res.status_code == 422

            rb_res = client.post("/models/rollback", headers=headers, json={})
            assert rb_res.status_code == 200
            assert rb_res.json()["active_model_id"] == "model-v1"
    finally:
        main.ARTIFACTS_DIR = orig_dir
        main.ACTIVE_MODEL_ID = orig_active
        main.PREVIOUS_ACTIVE_MODEL_ID = orig_prev
        main.ACTIVE_MODEL_STATE_PATH = orig_state_path


def test_representative_scale_streaming_and_colab_artifacts():
    # Representative 20,000-row streaming ingestion + training benchmark (honestly reported size)
    df = _build_punjab_35cat_df(num_rows=20_000, num_localities=40, seed=42)
    with tempfile.TemporaryDirectory() as tmp:
        csv_path = Path(tmp) / "scale_20k.csv"
        df.to_csv(csv_path, index=False)

        loaded_df, manifest = load_training_dataframe(
            csv_path,
            target_col="net_operating_profit_pkr",
            group_col="locality_id",
            chunksize=5_000,
            max_rows=None,
            validate_contract=True,
            execution_mode="local",
        )

        assert manifest["total_rows_in_source"] == 20_000
        assert manifest["loaded_rows"] == 20_000
        assert manifest["sampling_applied"] is False
        assert manifest["validation_summary"]["category_count"] == 35
        assert manifest["peak_traced_memory_mb"] < 250.0

        t0 = time.perf_counter()
        res = trainer.train_and_compare_models(
            df=loaded_df,
            target_col="net_operating_profit_pkr",
            problem_type="regression",
            candidate_algorithms=["ridge", "decision_tree_regressor"],
            validation_strategy="grouped_by_locality",
            group_column="locality_id",
            cv_folds=3,
            test_size=0.2,
            artifacts_dir=Path(tmp) / "artifacts",
            dataset_fingerprint=manifest["dataset_fingerprint"],
            dataset_ref="scale_20k",
            dataset_info={"is_sample": True, "data_source": "synthetic"},
            dataset_manifest=manifest,
        )
        train_sec = round(time.perf_counter() - t0, 3)
        art_kb = round(Path(res["artifact_path"]).stat().st_size / 1024, 2)
        print(
            f"\n[SCALE BENCHMARK 20,000 rows | 40 localities | 35 categories] "
            f"val_sec={manifest['validation_duration_sec']}s, "
            f"throughput={manifest['validation_throughput_rows_per_sec']} rows/s, "
            f"peak_mem={manifest['peak_traced_memory_mb']} MB, "
            f"df_mem={manifest['dataframe_memory_mb']} MB, "
            f"train_sec={train_sec}s, artifact_kb={art_kb} KB"
        )
        assert Path(res["artifact_path"]).exists()

        # Test bounded-memory sampling transparency
        sampled_df, sampled_manifest = load_training_dataframe(
            csv_path,
            target_col="net_operating_profit_pkr",
            group_col="locality_id",
            chunksize=5_000,
            max_rows=3_000,
            validate_contract=False,
            execution_mode="colab",
        )
        assert len(sampled_df) == 3_000
        assert sampled_manifest["sampling_applied"] is True
        assert sampled_manifest["execution_mode"] == "colab"

    # Validate Google Colab deliverables
    colab_dir = ML_SERVICE_DIR / "colab"
    for fname in ("feasibility_training.ipynb", "README.md", "requirements-colab.txt", "training_config.yaml"):
        assert (colab_dir / fname).is_file(), f"Missing Colab deliverable: {fname}"

    cfg = load_training_config(colab_dir / "training_config.yaml")
    assert cfg["contracts"]["dataset_schema_version"] == SCHEMA_VERSION
    assert cfg["contracts"]["category_registry_version"] == EXPECTED_REGISTRY_VERSION
    assert cfg["splitting"]["strategy"] == "grouped_by_locality"
    assert cfg["outputs"]["auto_activate_production"] is False
    assert cfg["supabase"]["auto_promote_active"] is False

    nb_text = (colab_dir / "feasibility_training.ipynb").read_text(encoding="utf-8")
    nb_json = json.loads(nb_text)
    assert len(nb_json["cells"]) >= 8
    assert "N/A (CV-only)" in nb_text
    for forbidden in ("AIzaSy", "sb_secret_", "internal-dev-ml-secret-key-2026"):
        assert forbidden not in nb_text


def test_partitioned_parquet_staging_and_out_of_core_training():
    from datasets.scalable_loader import stage_to_partitioned_parquet
    from models.candidate_models import candidate_catalog

    cat = candidate_catalog("regression")
    assert cat["ridge"]["training_strategy"] == "in_memory_full_matrix"
    assert cat["xgboost_regressor"]["training_strategy"] == "histogram_tree_scalable"

    df = _build_punjab_35cat_df(num_rows=350, num_localities=14, seed=42)
    with tempfile.TemporaryDirectory() as tmp:
        csv_path = Path(tmp) / "src.csv"
        part_dir = Path(tmp) / "staged_parts"
        df.to_csv(csv_path, index=False)

        stage_manifest = stage_to_partitioned_parquet(
            csv_path,
            part_dir,
            target_col="net_operating_profit_pkr",
            group_col="locality_id",
            chunksize=100,
            validate_contract=True,
        )
        assert stage_manifest["materialized_in_memory"] is False
        assert stage_manifest["partition_count"] >= 3
        assert (part_dir / "parquet_manifest.json").is_file()

        # Directory load_training_dataframe works directly on partitioned Parquet dirs
        loaded_from_parts, dir_manifest = load_training_dataframe(
            part_dir,
            target_col="net_operating_profit_pkr",
            group_col="locality_id",
            chunksize=100,
            validate_contract=False,
        )
        assert len(loaded_from_parts) == 350
        assert dir_manifest["materialized_in_memory"] is True

        # Out-of-core SGDRegressor streams partitioned Parquet without materializing full dataset
        ooc_res = trainer.train_incremental_from_parquet(
            part_dir,
            target_col="net_operating_profit_pkr",
            problem_type="regression",
            group_column="locality_id",
            batch_size=100,
            test_size=0.25,
            artifacts_dir=Path(tmp) / "ooc_artifacts",
            dataset_info={"is_sample": True, "data_source": "synthetic"},
        )
        assert ooc_res["training_execution_strategy"] == "out_of_core_parquet_streaming"
        assert ooc_res["materialized_in_memory"] is False
        assert ooc_res["dev_holdout_locality_overlap"] == 0
        assert ooc_res["approved_for_production"] is False
        assert ooc_res["label_approval_status"] == "BLOCKED"
        assert Path(ooc_res["artifact_path"]).is_file()
        assert Path(ooc_res["artifact_manifest_path"]).is_file()

"""Targeted regression tests for ML pipeline correctness hardening.

Focus areas:
- Bounded-memory streaming metrics parity with the in-memory evaluators
- Deterministic, bounded preprocessing/reservoir sampling
- Fail-closed Parquet staging, manifest/checksum integrity and complete validation
- Multi-pass out-of-core training provenance, governance and no-CV truthfulness
- Reproducible benchmark tooling (measured values only; full-scale stays pending)
- Google Colab partitioned Parquet / out-of-core notebook contract
"""

from __future__ import annotations

import copy
import json
import sys
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
import joblib
from sklearn.metrics import roc_auc_score

ML_SERVICE_DIR = Path(__file__).resolve().parent
REPO_ROOT = ML_SERVICE_DIR.parent
if str(ML_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_SERVICE_DIR))

import models.trainer as trainer  # noqa: E402
from config import ARTIFACT_SCHEMA_VERSION, FEATURE_SCHEMA_VERSION  # noqa: E402
from datasets.category_registry import EXPECTED_REGISTRY_VERSION  # noqa: E402
from datasets.contract import (  # noqa: E402
    PUNJAB_35_CATEGORIES,
    RAW_COLUMNS,
    SCHEMA_VERSION,
    validate_scenario_dataframe,
)
from datasets.scalable_loader import (  # noqa: E402
    PARQUET_MANIFEST_NAME,
    _select_localities_within_budget,
    _validate_group_values,
    load_staged_parquet_dataframe,
    load_training_config,
    stage_to_partitioned_parquet,
    validate_parquet_dataset,
    verify_parquet_partitions,
)
from governance.splitting import build_locality_aware_splits  # noqa: E402
from models.artifact_integrity import (  # noqa: E402
    load_verified_artifact,
    write_artifact_manifest,
)
from models.evaluator import (  # noqa: E402
    evaluate_by_category,
    evaluate_classification,
    evaluate_regression,
)
from models.label_policy import artifact_ready_for_serving  # noqa: E402
from models.streaming_metrics import (  # noqa: E402
    StreamingCategoryBreakdown,
    StreamingClassificationEvaluator,
    StreamingRegressionEvaluator,
    _BoundedPriorityReservoir,
)
from models.trainer import _BoundedFrameSample  # noqa: E402


def _make_punjab_df(num_rows: int = 180, num_localities: int = 12, seed: int = 7) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    categories = sorted(PUNJAB_35_CATEGORIES.items())
    districts = ["Lahore", "Rawalpindi", "Faisalabad", "Multan", "Gujranwala", "Sialkot"]
    divisions = ["Lahore", "Rawalpindi", "Faisalabad", "Multan", "Gujranwala", "Gujranwala"]
    size_classes = ["Big", "Medium", "Small"]
    rows = []
    for idx in range(num_rows):
        cid, cname = categories[idx % len(categories)]
        loc_idx = idx % num_localities
        dist_idx = loc_idx % len(districts)
        area = int(220 + (idx % 13) * 45 + rng.integers(0, 25))
        rent = int(80_000 + dist_idx * 22_000 + rng.integers(0, 12_000))
        security = rent * 3
        fitout = int(280_000 + (idx % 5) * 90_000)
        equipment = int(450_000 + (idx % 7) * 120_000)
        inventory = int(350_000 + (idx % 6) * 110_000)
        licensing = int(25_000 + (idx % 4) * 9_000)
        working_capital = int(300_000 + (idx % 5) * 70_000)
        staff = int(2 + (idx % 7))
        payroll = staff * 36_000
        utilities = int(18_000 + (idx % 5) * 3_500)
        other_opex = int(22_000 + (idx % 4) * 5_000)
        sales = int(1_050_000 + equipment * 0.40 + inventory * 0.50 + rng.integers(-45_000, 95_000))
        cogs = int(round(sales * (0.54 + (idx % 5) * 0.035)))
        gross_margin = round(((sales - cogs) / sales) * 100.0, 2)
        net_operating_profit = int(sales - cogs - (rent + payroll + utilities + other_opex))
        rows.append(
            {
                "scenario_id": f"PB-REG-{idx + 1:06d}",
                "category_id": cid,
                "business_category": cname,
                "business_subtype": f"reg-sub-{(idx % 3) + 1}",
                "locality_id": f"PB-REG-{loc_idx + 1:04d}",
                "locality_name": f"{districts[dist_idx]} Locality {loc_idx + 1}",
                "district": districts[dist_idx],
                "division": divisions[dist_idx],
                "locality_size_class": size_classes[loc_idx % 3],
                "observation_date": "2026-12-02",
                "business_area_sqft": area,
                "monthly_rent_pkr": rent,
                "security_advance_pkr": security,
                "fitout_setup_pkr": fitout,
                "equipment_setup_pkr": equipment,
                "opening_inventory_pkr": inventory,
                "licensing_registration_pkr": licensing,
                "working_capital_pkr": working_capital,
                "staff_count": staff,
                "monthly_payroll_pkr": payroll,
                "monthly_utilities_pkr": utilities,
                "monthly_other_opex_pkr": other_opex,
                "monthly_sales_pkr": sales,
                "monthly_cogs_pkr": cogs,
                "gross_margin_pct": gross_margin,
                "net_operating_profit_pkr": net_operating_profit,
                "source_record_id": np.nan,
                "evidence_class": "synthetic",
                "verification_status": "synthetic_not_verified",
                "scenario_generation_note": "Deterministic pipeline correctness test fixture.",
            }
        )
    return pd.DataFrame(rows, columns=list(RAW_COLUMNS))


def _stage_punjab_csv(tmp: Path, df: pd.DataFrame, *, name: str = "source.csv", **kwargs):
    csv_path = tmp / name
    df.to_csv(csv_path, index=False)
    out_dir = tmp / f"{name}_parts"
    manifest = stage_to_partitioned_parquet(
        csv_path,
        out_dir,
        target_col=kwargs.pop("target_col", "net_operating_profit_pkr"),
        group_col=kwargs.pop("group_col", "locality_id"),
        validate_contract=kwargs.pop("validate_contract", True),
        **kwargs,
    )
    return csv_path, out_dir, manifest


def _write_unmanifested_parquet_dir(path: Path, frame: pd.DataFrame, parts: int = 2) -> Path:
    path.mkdir(parents=True, exist_ok=True)
    for idx, row_positions in enumerate(np.array_split(np.arange(len(frame)), parts)):
        frame.iloc[row_positions].to_parquet(path / f"part-{idx:06d}.parquet", index=False)
    return path


# ---------------------------------------------------------------------------
# Streaming metric parity, unseen labels, truncation and boundedness
# ---------------------------------------------------------------------------


def test_streaming_regression_and_category_metrics_match_in_memory():
    rng = np.random.default_rng(123)
    n = 173
    y_true = rng.normal(50_000, 25_000, size=n)
    y_true[:5] = 0.0
    y_pred = y_true + rng.normal(-3_500, 12_000, size=n)
    categories = np.array([f"cat-{idx % 7}" for idx in range(n)], dtype=object)

    expected_metrics = evaluate_regression(y_true, y_pred)
    expected_categories = evaluate_by_category(y_true, y_pred, categories, "regression")

    # Batch-split streaming must be identical to single-batch streaming and in-memory.
    outputs = []
    metadatas = []
    for chunk_size in (n, 37, 5):
        evaluator = StreamingRegressionEvaluator(reservoir_capacity=n, random_seed=42)
        cat_eval = StreamingCategoryBreakdown("regression")
        for start in range(0, n, chunk_size):
            stop = min(start + chunk_size, n)
            evaluator.update(y_true[start:stop], y_pred[start:stop])
            cat_eval.update(y_true[start:stop], y_pred[start:stop], categories[start:stop])
        outputs.append(evaluator.finalize())
        metadatas.append(evaluator.metadata())
        assert cat_eval.finalize() == expected_categories

    assert outputs[0] == expected_metrics
    assert outputs[0] == outputs[1] == outputs[2]
    assert metadatas[0]["evaluation_mode"] == "bounded_memory_streaming"
    assert metadatas[0]["rows"] == n
    assert metadatas[0]["residual_reservoir"]["exact"] is True
    assert metadatas[0]["residual_reservoir"]["seen"] == n
    assert metadatas[0]["abs_error_reservoir"]["retained"] == n


def test_streaming_regression_truncated_reservoir_is_bounded_and_disclosed():
    rng = np.random.default_rng(77)
    n = 211
    y_true = rng.normal(100, 40, size=n)
    y_pred = y_true + rng.normal(0, 25, size=n)
    expected = evaluate_regression(y_true, y_pred)

    truncated_runs = []
    for chunk_size in (n, 29):
        evaluator = StreamingRegressionEvaluator(reservoir_capacity=23, random_seed=99)
        for start in range(0, n, chunk_size):
            stop = min(start + chunk_size, n)
            evaluator.update(y_true[start:stop], y_pred[start:stop])
        result = evaluator.finalize()
        meta = evaluator.metadata()

        # Exact sufficient-statistic metrics stay exact under reservoir truncation.
        for key in (
            "mae",
            "mse",
            "rmse",
            "r2",
            "explained_variance",
            "wape_pct",
            "smape_pct",
            "mape_nonzero_pct",
            "zero_target_count",
        ):
            assert result[key] == expected[key]
        for key in ("mean", "std", "min", "max"):
            assert result["residual_analysis"][key] == expected["residual_analysis"][key]

        reservoir_meta = meta["residual_reservoir"]
        assert reservoir_meta == {
            "capacity": 23,
            "seen": n,
            "retained": 23,
            "exact": False,
        }
        assert meta["abs_error_reservoir"]["retained"] == 23
        assert len(evaluator.residuals.keys) <= 23
        truncated_runs.append((result, meta))

    # Reservoir contents and diagnostics are deterministic and order/batch invariant.
    assert truncated_runs[0][0] == truncated_runs[1][0]
    assert truncated_runs[0][1]["residual_reservoir"] == truncated_runs[1][1]["residual_reservoir"]


def test_streaming_classification_binary_and_multiclass_parity():
    rng = np.random.default_rng(2026)
    n_binary = 120
    y_true = rng.choice(["low", "high"], size=n_binary, p=[0.45, 0.55])
    y_pred = np.where(rng.random(n_binary) < 0.78, y_true, np.where(y_true == "low", "high", "low"))
    raw_scores = rng.normal(0, 1.5, size=n_binary)
    p_high = 1.0 / (1.0 + np.exp(-(raw_scores + np.where(y_true == "high", 0.8, -0.8))))
    y_prob = np.column_stack([1.0 - p_high, p_high])
    labels = ["low", "high"]

    expected = evaluate_classification(y_true, y_pred, y_prob=y_prob, labels=labels)
    for chunk_size in (n_binary, 31):
        ev = StreamingClassificationEvaluator(labels, reservoir_capacity=n_binary, random_seed=42)
        cat_eval = StreamingCategoryBreakdown("classification", class_labels=labels)
        categories = np.array([f"cat-{i % 5}" for i in range(n_binary)], dtype=object)
        for start in range(0, n_binary, chunk_size):
            stop = min(start + chunk_size, n_binary)
            ev.update(y_true[start:stop], y_pred[start:stop], y_prob[start:stop])
            cat_eval.update(y_true[start:stop], y_pred[start:stop], categories[start:stop])
        result = ev.finalize()
        assert result == {
            **expected,
            "unseen_holdout_label_count": 0,
            "unseen_holdout_labels": {},
        }
        assert result["unseen_holdout_label_count"] == 0
        assert ev.metadata()["probability_reservoir"]["exact"] is True
        assert cat_eval.finalize() == evaluate_by_category(
            y_true, y_pred, categories, "classification"
        )

    # Multiclass classification parity across batch sizes.
    n_multi = 141
    labels_multi = ["high", "low", "mid"]
    y_true_m = rng.choice(labels_multi, size=n_multi)
    y_pred_m = rng.choice(labels_multi, size=n_multi)
    logits = rng.normal(size=(n_multi, 3))
    probs = np.exp(logits) / np.exp(logits).sum(axis=1, keepdims=True)
    expected_m = evaluate_classification(
        y_true_m, y_pred_m, y_prob=probs, labels=labels_multi
    )
    for chunk_size in (n_multi, 23):
        ev = StreamingClassificationEvaluator(
            labels_multi, reservoir_capacity=n_multi, random_seed=42
        )
        for start in range(0, n_multi, chunk_size):
            stop = min(start + chunk_size, n_multi)
            ev.update(y_true_m[start:stop], y_pred_m[start:stop], probs[start:stop])
        assert ev.finalize() == {
            **expected_m,
            "unseen_holdout_label_count": 0,
            "unseen_holdout_labels": {},
        }


def test_streaming_classification_truncated_probability_reservoir_metadata():
    rng = np.random.default_rng(11)
    n = 95
    labels = ["neg", "pos"]
    y_true = rng.choice(labels, size=n, p=[0.5, 0.5])
    y_pred = rng.choice(labels, size=n)
    scores = rng.normal(0, 1, size=n)
    p_pos = 1.0 / (1.0 + np.exp(-scores))
    y_prob = np.column_stack([1.0 - p_pos, p_pos])
    expected = evaluate_classification(y_true, y_pred, y_prob=y_prob, labels=labels)

    runs = []
    for chunk_size in (n, 19):
        ev = StreamingClassificationEvaluator(labels, reservoir_capacity=17, random_seed=123)
        for start in range(0, n, chunk_size):
            stop = min(start + chunk_size, n)
            ev.update(y_true[start:stop], y_pred[start:stop], y_prob[start:stop])
        result = ev.finalize()
        meta = ev.metadata()
        assert meta["auc_is_exact"] is False
        assert meta["probability_reservoir"] == {
            "capacity": 17,
            "seen": n,
            "retained": 17,
            "exact": False,
        }
        for key in ("accuracy", "precision", "recall", "f1", "f1_macro", "brier_score", "log_loss"):
            assert result[key] == expected[key]
        runs.append((result, meta))

    assert runs[0][0] == runs[1][0]
    assert runs[0][1]["probability_reservoir"] == runs[1][1]["probability_reservoir"]


def test_streaming_classification_unseen_holdout_labels_are_disclosed_and_scored():
    labels = ["a", "b"]
    y_true = ["a", "b", "a", "c", "b", "a", "c", "b"]
    y_pred = ["a", "b", "b", "a", "b", "a", "b", "b"]
    expected = evaluate_classification(y_true, y_pred, y_prob=None, labels=labels)

    evaluator = StreamingClassificationEvaluator(labels, reservoir_capacity=100, random_seed=42)
    evaluator.update(y_true[:3], y_pred[:3])
    evaluator.update(y_true[3:], y_pred[3:])
    result = evaluator.finalize()
    meta = evaluator.metadata()

    assert result["unseen_holdout_label_count"] == 2
    assert result["unseen_holdout_labels"] == {"c": 2}
    assert result["class_balance"]["c"] == {"count": 2, "proportion": 0.25}
    # Union-of-labels weighted/macro metrics match sklearn semantics; confusion matrix
    # remains restricted to the declared dev vocabulary.
    for key in ("accuracy", "precision", "recall", "f1", "f1_macro", "confusion_matrix"):
        assert result[key] == expected[key]
    assert result["confusion_matrix"] == expected["confusion_matrix"]
    assert set(result["per_class_metrics"]) == {"a", "b"}
    assert result["accuracy"] == round(5 / 8, 4)
    assert meta["unseen_holdout_label_count"] == 2

    # Unseen true labels are misclassifications; unknown predictions still fail closed.
    with pytest.raises(ValueError, match="not present in the dev class vocabulary"):
        StreamingClassificationEvaluator(labels).update(["a"], ["not-a-class"])


def test_bounded_priority_reservoir_and_frame_sample_are_deterministic():
    n = 500
    values = np.arange(n, dtype=float)
    reservoir_results = []
    for chunk_size in (n, 43, 1):
        reservoir = _BoundedPriorityReservoir(capacity=31, seed=5)
        for start in range(0, n, chunk_size):
            stop = min(start + chunk_size, n)
            reservoir.update(np.arange(start, stop, dtype=np.uint64), values[start:stop])
        assert reservoir.metadata() == {
            "capacity": 31,
            "seen": n,
            "retained": 31,
            "exact": False,
        }
        assert len(reservoir.keys) == 31
        reservoir_results.append(reservoir.sorted_values())
    assert np.array_equal(reservoir_results[0], reservoir_results[1])
    assert np.array_equal(reservoir_results[0], reservoir_results[2])

    empty = _BoundedPriorityReservoir(capacity=0, seed=5)
    empty.update(np.arange(10, dtype=np.uint64), np.arange(10, dtype=float))
    assert empty.sorted_values() is None
    assert empty.metadata() == {"capacity": 0, "seen": 10, "retained": 0, "exact": False}

    frame = pd.DataFrame({"value": np.arange(100, dtype=np.int64)})
    sample_results = []
    for chunk_size in (100, 17):
        sampler = _BoundedFrameSample(capacity=13, seed=17)
        for start in range(0, len(frame), chunk_size):
            stop = min(start + chunk_size, len(frame))
            sampler.update(np.arange(start, stop, dtype=np.uint64), frame.iloc[start:stop])
        sampled = sampler.sample_frame()
        assert sampled is not None and len(sampled) == 13
        assert sampler.metadata() == {
            "capacity": 13,
            "seen": 100,
            "retained": 13,
            "truncated": True,
        }
        sample_results.append(sampled)
    pd.testing.assert_frame_equal(sample_results[0], sample_results[1])


# ---------------------------------------------------------------------------
# Parquet staging, manifest/checksum integrity, validation completeness
# ---------------------------------------------------------------------------


def test_staging_atomic_checksums_stale_shards_and_manifest_tamper_fail_closed():
    df = _make_punjab_df(num_rows=140, num_localities=7, seed=11)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        _, out_dir, manifest = _stage_punjab_csv(work, df, chunksize=30)

        assert manifest["manifest_version"] == "punjab-dataset-manifest-v2"
        assert manifest["validation_summary"]["valid"] is True
        assert manifest["contract_validation_performed"] is True
        assert manifest["total_rows_in_source"] == 140
        assert manifest["loaded_rows"] == 140
        assert manifest["sampling_applied"] is False
        assert manifest["partition_count"] == len(manifest["partition_files"])
        assert set(manifest["partition_checksums"]) == set(manifest["partition_files"])
        for part_name, checksum in manifest["partition_checksums"].items():
            assert (out_dir / part_name).is_file()
            assert len(checksum) == 64

        parts, verified_manifest = verify_parquet_partitions(out_dir)
        assert len(parts) == manifest["partition_count"]
        assert verified_manifest["dataset_fingerprint"] == manifest["dataset_fingerprint"]

        # Stale shard is rejected and removed by a subsequent atomic re-stage.
        stale_part = out_dir / "part-999999.parquet"
        stale_part.write_bytes(parts[0].read_bytes())
        with pytest.raises(ValueError, match="stale"):
            verify_parquet_partitions(out_dir)

        _, restaged_dir, restaged_manifest = _stage_punjab_csv(
            work, df, name="source.csv", chunksize=70
        )
        assert restaged_dir == out_dir
        assert not stale_part.exists()
        assert restaged_manifest["partition_count"] < manifest["partition_count"]
        assert set(restaged_manifest["partition_files"]) == {
            p.name for p in out_dir.glob("*.parquet")
        }
        assert not any(
            child.name.startswith(f".{out_dir.name}.staging-")
            or child.name.startswith(f".{out_dir.name}.backup-")
            for child in work.iterdir()
        )
        verify_parquet_partitions(out_dir)

        # Modified shard bytes fail checksum verification.
        first_part = sorted(out_dir.glob("*.parquet"))[0]
        original_bytes = first_part.read_bytes()
        first_part.write_bytes(original_bytes + b"tampered")
        with pytest.raises(ValueError, match="checksum mismatch"):
            verify_parquet_partitions(out_dir)
        first_part.write_bytes(original_bytes)
        verify_parquet_partitions(out_dir)

        # Manifest checksum map tampering fails closed.
        manifest_path = out_dir / PARQUET_MANIFEST_NAME
        manifest_original = json.loads(manifest_path.read_text(encoding="utf-8"))

        missing_checksum = copy.deepcopy(manifest_original)
        missing_checksum["partition_checksums"].pop(manifest_original["partition_files"][0])
        manifest_path.write_text(json.dumps(missing_checksum), encoding="utf-8")
        with pytest.raises(ValueError, match="missing checksum"):
            verify_parquet_partitions(out_dir)

        extra_checksum = copy.deepcopy(manifest_original)
        extra_checksum["partition_checksums"]["ghost.parquet"] = "0" * 64
        manifest_path.write_text(json.dumps(extra_checksum), encoding="utf-8")
        with pytest.raises(ValueError, match="undeclared partition"):
            verify_parquet_partitions(out_dir)

        bad_count = copy.deepcopy(manifest_original)
        bad_count["partition_count"] = len(manifest_original["partition_files"]) + 1
        manifest_path.write_text(json.dumps(bad_count), encoding="utf-8")
        with pytest.raises(ValueError, match="partition_count"):
            verify_parquet_partitions(out_dir)

        manifest_path.write_text("{not-json", encoding="utf-8")
        with pytest.raises(ValueError, match="Invalid Parquet manifest"):
            verify_parquet_partitions(out_dir)

        # Restore manifest then verify missing part fails closed.
        manifest_path.write_text(json.dumps(manifest_original), encoding="utf-8")
        sorted(out_dir.glob("*.parquet"))[0].unlink()
        with pytest.raises(ValueError, match="missing"):
            verify_parquet_partitions(out_dir)


def test_validate_parquet_dataset_streams_complete_report_and_rejects_partial_schema():
    df = _make_punjab_df(num_rows=150, num_localities=10, seed=13)
    with_dupes = pd.concat([df, df.iloc[:2]], ignore_index=True)
    direct_dupe_report = validate_scenario_dataframe(
        with_dupes,
        strict_categories=True,
        target_col="net_operating_profit_pkr",
    )

    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        raw_dupe_dir = _write_unmanifested_parquet_dir(
            work / "raw_parts_with_dupes", with_dupes, parts=3
        )
        dupe_report = validate_parquet_dataset(
            raw_dupe_dir,
            chunksize=23,
            strict_categories=True,
            target_col="net_operating_profit_pkr",
        )
        assert dupe_report["valid"] is False
        assert dupe_report["part_count"] == 3
        assert dupe_report["staging_manifest_verified"] is False
        for key in (
            "valid",
            "total_records",
            "category_count",
            "duplicate_rows",
            "duplicate_scenario_ids",
            "constant_columns",
            "unique_counts",
            "provenance_summary",
            "missing_columns",
        ):
            assert dupe_report[key] == direct_dupe_report[key], key
        assert dupe_report["total_records"] == 152
        assert dupe_report["duplicate_rows"] == 2
        assert dupe_report["duplicate_scenario_ids"] == 2

        # Clean partitioned raw Parquet directory yields a complete valid report.
        raw_dir = _write_unmanifested_parquet_dir(work / "raw_parts", df, parts=3)
        direct_report = validate_scenario_dataframe(
            df,
            strict_categories=True,
            target_col="net_operating_profit_pkr",
        )
        report = validate_parquet_dataset(
            raw_dir,
            chunksize=23,
            strict_categories=True,
            target_col="net_operating_profit_pkr",
        )
        assert report["valid"] is True, report["errors"]
        assert report["part_count"] == 3
        assert report["staging_manifest_verified"] is False
        for key in (
            "total_records",
            "category_count",
            "duplicate_rows",
            "duplicate_scenario_ids",
            "constant_columns",
            "unique_counts",
            "provenance_summary",
            "missing_columns",
        ):
            assert report[key] == direct_report[key], key
        assert report["total_records"] == 150
        assert report["duplicate_rows"] == 0
        assert report["unique_counts"]["scenario_id"] == direct_report["unique_counts"]["scenario_id"]

        # Staging from a partitioned raw Parquet directory validates through the full dataset.
        staged_out = work / "staged_from_parquet_dir"
        staged_manifest = stage_to_partitioned_parquet(
            raw_dir,
            staged_out,
            target_col="net_operating_profit_pkr",
            group_col="locality_id",
            chunksize=31,
            validate_contract=True,
            execution_mode="local",
        )
        assert staged_manifest["contract_validation_performed"] is True
        assert staged_manifest["validation_summary"]["valid"] is True
        assert staged_manifest["validation_summary"]["duplicate_rows"] == 0
        assert staged_manifest["total_rows_in_source"] == 150

        # Partial Punjab schema fails closed under contract validation and out-of-core training.
        partial_df = df.drop(columns=["monthly_other_opex_pkr"])
        partial_csv = work / "partial.csv"
        partial_df.to_csv(partial_csv, index=False)
        with pytest.raises(ValueError, match="partial"):
            stage_to_partitioned_parquet(
                partial_csv,
                work / "partial_staged",
                target_col="net_operating_profit_pkr",
                validate_contract=True,
            )
        partial_dir = _write_unmanifested_parquet_dir(
            work / "partial_parts", partial_df, parts=2
        )
        partial_report = validate_parquet_dataset(partial_dir, chunksize=25)
        assert partial_report["valid"] is False
        assert any("Missing required schema columns" in err for err in partial_report["errors"])
        with pytest.raises(ValueError, match="partial"):
            trainer.train_incremental_from_parquet(
                partial_dir,
                target_col="net_operating_profit_pkr",
                problem_type="regression",
                artifacts_dir=work / "partial_artifacts",
            )


def test_staging_group_validation_and_complete_locality_sampling_fail_closed():
    df = _make_punjab_df(num_rows=120, num_localities=6, seed=17)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        _, out_dir, manifest = _stage_punjab_csv(work, df, chunksize=25, max_rows=80)
        assert manifest["max_rows_limit"] == 80
        assert manifest["loaded_rows"] <= 80
        assert manifest["loaded_rows"] == 80
        assert manifest["sampling_applied"] is True
        assert manifest["sampling_strategy"].startswith("deterministic_complete_locality_groups")
        assert manifest["total_rows_in_source"] == 120

        loaded = pd.concat(
            [pd.read_parquet(p) for p in sorted(out_dir.glob("*.parquet"))],
            ignore_index=True,
        )
        assert len(loaded) == 80
        # Every selected locality must be present with its complete 20-row group.
        per_locality = loaded["locality_id"].value_counts()
        assert set(per_locality.unique().tolist()) == {20}
        assert len(per_locality) == 4

        # A budget smaller than every complete locality group fails closed (no truncation).
        with pytest.raises(ValueError, match="smaller than every complete locality"):
            _stage_punjab_csv(work, df, name="small_budget.csv", chunksize=25, max_rows=15)

        # Null/empty locality fails closed even when the row has a missing target.
        bad = df.copy()
        bad.loc[3, "locality_id"] = np.nan
        bad.loc[3, "net_operating_profit_pkr"] = np.nan
        bad_csv = work / "bad_group.csv"
        bad.to_csv(bad_csv, index=False)
        with pytest.raises(ValueError, match="null"):
            stage_to_partitioned_parquet(
                bad_csv,
                work / "bad_group_parts",
                target_col="net_operating_profit_pkr",
                group_col="locality_id",
                chunksize=20,
                validate_contract=False,
            )

        empty = df.copy()
        empty.loc[4, "locality_id"] = "   "
        empty.loc[4, "net_operating_profit_pkr"] = np.nan
        empty_csv = work / "empty_group.csv"
        empty.to_csv(empty_csv, index=False)
        with pytest.raises(ValueError, match="empty string"):
            stage_to_partitioned_parquet(
                empty_csv,
                work / "empty_group_parts",
                target_col="net_operating_profit_pkr",
                group_col="locality_id",
                chunksize=20,
                validate_contract=False,
            )

    with pytest.raises(ValueError, match="smaller than every complete locality"):
        _select_localities_within_budget({"A": 5, "B": 6}, max_rows=4, random_seed=42)
    selected = _select_localities_within_budget(
        {"A": 3, "B": 5, "C": 2, "D": 4}, max_rows=7, random_seed=42
    )
    assert sum({"A": 3, "B": 5, "C": 2, "D": 4}[loc] for loc in selected) <= 7
    assert selected == _select_localities_within_budget(
        {"A": 3, "B": 5, "C": 2, "D": 4}, max_rows=7, random_seed=42
    )
    with pytest.raises(ValueError, match="null"):
        _validate_group_values(pd.Series(["a", None]), "locality_id")
    with pytest.raises(ValueError, match="empty string"):
        _validate_group_values(pd.Series(["a", "  "]), "locality_id")


# ---------------------------------------------------------------------------
# Out-of-core training: provenance, governance, classification, no-CV truthfulness
# ---------------------------------------------------------------------------


def test_out_of_core_regression_metadata_provenance_determinism_and_serving_gate():
    df = _make_punjab_df(num_rows=250, num_localities=18, seed=21)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        _, staged_dir, staging_manifest = _stage_punjab_csv(work, df, chunksize=40)

        common_kwargs = dict(
            target_col="net_operating_profit_pkr",
            problem_type="regression",
            group_column="locality_id",
            batch_size=40,
            test_size=0.25,
            dataset_ref="out_of_core_regression_fixture",
            dataset_info={"is_sample": True, "data_source": "synthetic"},
            dataset_manifest=staging_manifest,
            preprocessing_sample_size=80,
            evaluation_reservoir_size=50,
        )
        first = trainer.train_incremental_from_parquet(
            staged_dir, artifacts_dir=work / "artifacts_1", **common_kwargs
        )
        second = trainer.train_incremental_from_parquet(
            staged_dir, artifacts_dir=work / "artifacts_2", **common_kwargs
        )

        assert first["training_execution_strategy"] == "out_of_core_parquet_streaming"
        assert first["materialized_in_memory"] is False
        assert first["cv_metrics"] is None
        assert first["cv_metrics_available"] is False
        assert first["training_mode"] == "experimental_sandbox"
        assert first["approved_for_production"] is False
        assert first["label_approval_status"] == "BLOCKED"
        assert first["dataset_production_verified"] is False
        assert first["dev_holdout_locality_overlap"] == 0
        assert first["dev_locality_count"] > 0
        assert first["holdout_locality_count"] > 0
        assert first["train_rows"] + first["holdout_rows"] == 250
        assert first["partitions_processed"] == len(staging_manifest["partition_files"])
        assert first["rows_skipped_missing_target"] == 0

        protocol = first["evaluation_protocol"]
        assert protocol["evaluation_strategy"] == "out_of_core_locality_hashed_holdout"
        assert protocol["cv_metrics_available"] is False
        assert protocol["cv_folds"] is None
        assert protocol["cv_splitter"] is None
        assert protocol["holdout_evaluated_once"] is True
        assert protocol["preprocessing_fit_on_holdout"] is False
        assert protocol["preprocessing"]["fit_partition"] == "dev_only"
        assert protocol["preprocessing"]["rows_used"] <= 80
        assert protocol["preprocessing"]["truncated"] is True
        assert protocol["preprocessing"]["reservoir"]["retained"] == 80
        assert protocol["metrics"]["rows"] == first["holdout_rows"]
        assert protocol["metrics"]["residual_reservoir"]["capacity"] == 50
        assert protocol["dataset_fingerprint_verified"] is True
        assert first["dataset_fingerprint_verified"] is True
        assert first["dataset_fingerprint"] == staging_manifest["dataset_fingerprint"]

        # Governance: target-derived leakage columns and identifiers are excluded.
        for forbidden_feature in (
            "net_operating_profit_pkr",
            "monthly_sales_pkr",
            "monthly_cogs_pkr",
            "gross_margin_pct",
            "monthly_rent_pkr",
            "scenario_id",
            "locality_id",
            "evidence_class",
        ):
            assert forbidden_feature not in first["feature_columns"]
        report = first["feature_selection_report"]
        excluded_map = {
            item["column"]: set(item["reasons"]) for item in report["excluded_columns"]
        }
        assert report["target_col"] == "net_operating_profit_pkr"
        assert report["group_column_for_split"] == "locality_id"
        assert report["included_columns"] == first["feature_columns"]
        assert "target_column" in excluded_map["net_operating_profit_pkr"]
        assert "identifier" in excluded_map["locality_id"]
        # Staging already pruned target-leakage columns from the governed feature payload.
        assert "monthly_sales_pkr" not in first["dataset_manifest"]["columns_loaded"]
        assert "monthly_sales_pkr" not in first["feature_columns"]
        assert first["dataset_eligibility"]["production_eligible"] is False
        assert first["dataset_eligibility"]["supervised_training_eligible"] is False

        # Measured deterministic repeatability under identical batch boundaries.
        assert first["test_metrics"] == second["test_metrics"]
        assert first["feature_columns"] == second["feature_columns"]
        assert first["model_parameters"] == second["model_parameters"]
        assert first["preprocessing_metadata"]["reservoir"] == second["preprocessing_metadata"]["reservoir"]

        # Artifact, manifest and comparison report carry complete, truthful metadata.
        artifact_path = Path(first["artifact_path"])
        bundle = load_verified_artifact(artifact_path)
        assert bundle["cv_metrics"] is None
        assert bundle["evaluation_protocol"]["cv_metrics_available"] is False
        assert bundle["training_execution_strategy"] == "out_of_core_parquet_streaming"
        assert bundle["materialized_in_memory"] is False
        assert bundle["approved_for_production"] is False
        assert bundle["dataset_manifest"]["manifest_version"] == "punjab-dataset-manifest-v2"
        assert bundle["category_breakdown"]
        assert artifact_ready_for_serving(bundle) is False

        manifest_json = json.loads(
            Path(first["artifact_manifest_path"]).read_text(encoding="utf-8")
        )
        assert manifest_json["manifest_version"] == "v2"
        assert manifest_json["cv_metrics_present"] is False
        assert manifest_json["cv_metrics_summary"] is None
        assert manifest_json["training_execution_strategy"] == "out_of_core_parquet_streaming"
        assert manifest_json["dataset_fingerprint"] == staging_manifest["dataset_fingerprint"]
        assert manifest_json["category_breakdown"] == bundle["category_breakdown"]
        assert manifest_json["training_provenance"]["training_execution_strategy"] == (
            "out_of_core_parquet_streaming"
        )

        comparison = json.loads(
            Path(first["comparison_report_path"]).read_text(encoding="utf-8")
        )
        assert comparison["cv_metrics"] is None
        assert comparison["cv_metrics_available"] is False
        assert comparison["evaluation_protocol"]["evaluation_strategy"] == (
            "out_of_core_locality_hashed_holdout"
        )
        assert comparison["leaderboard"][0]["holdout_score"] == round(
            first["test_metrics"]["r2"], 4
        )
        assert comparison["leaderboard"][0]["cv_score"] is None
        assert comparison["dataset_manifest"]["dataset_fingerprint"] == (
            staging_manifest["dataset_fingerprint"]
        )

        # Serving gate rejects out-of-core/no-CV artifacts even if flags are forged.
        forged = {
            "artifact_schema_version": ARTIFACT_SCHEMA_VERSION,
            "feature_schema_version": FEATURE_SCHEMA_VERSION,
            "category_registry_version": EXPECTED_REGISTRY_VERSION,
            "feature_columns": ["x1"],
            "feature_names": ["x1"],
            "target_col": "generic_target",
            "cv_metrics": {"strategy": "grouped_by_locality"},
            "approved_for_production": True,
            "training_mode": "production",
            "evaluation_protocol": {
                "evaluation_strategy": "out_of_core_locality_hashed_holdout",
                "cv_metrics_available": True,
            },
        }
        assert artifact_ready_for_serving(forged) is False
        forged["evaluation_protocol"]["evaluation_strategy"] = "grouped_by_locality"
        forged["evaluation_protocol"]["cv_metrics_available"] = False
        assert artifact_ready_for_serving(forged) is False
        forged["evaluation_protocol"]["cv_metrics_available"] = True
        forged["cv_metrics"] = None
        assert artifact_ready_for_serving(forged) is False

        # Mismatched provenance fingerprints fail closed.
        bad_manifest = dict(staging_manifest)
        bad_manifest["dataset_fingerprint"] = "0" * 64
        with pytest.raises(ValueError, match="does not match the verified Parquet"):
            trainer.train_incremental_from_parquet(
                staged_dir,
                target_col="net_operating_profit_pkr",
                problem_type="regression",
                group_column="locality_id",
                batch_size=40,
                artifacts_dir=work / "artifacts_bad_fp",
                dataset_manifest=bad_manifest,
                dataset_info={"is_sample": True, "data_source": "synthetic"},
            )

        # An unmanifested directory cannot claim a caller-supplied verified fingerprint.
        raw_copy = _write_unmanifested_parquet_dir(work / "unmanifested_copy", df, parts=2)
        with pytest.raises(ValueError, match="computed Parquet partition fingerprint"):
            trainer.train_incremental_from_parquet(
                raw_copy,
                target_col="net_operating_profit_pkr",
                problem_type="regression",
                group_column="locality_id",
                batch_size=40,
                artifacts_dir=work / "artifacts_unmanifested",
                dataset_manifest=staging_manifest,
                dataset_info={"is_sample": True, "data_source": "synthetic"},
            )


def test_out_of_core_classification_dev_only_vocabulary_and_unseen_holdout_labels():
    rng = np.random.default_rng(44)
    rows = 700
    localities = [f"CL-{i:03d}" for i in range(28)]
    holdout_localities = {
        loc
        for loc in localities
        if trainer._is_holdout_locality_hash(loc, test_size=0.25)
    }
    assert holdout_localities and len(holdout_localities) < len(localities)
    rare_locality = sorted(holdout_localities)[0]

    labels = []
    signals = rng.normal(size=rows) * 1.4 + rng.normal(size=rows) * 0.7 + rng.normal(0, 0.25, size=rows)
    for signal in signals:
        labels.append("high" if signal > 0 else "low")
    frame = pd.DataFrame(
        {
            "locality_id": [localities[i % len(localities)] for i in range(rows)],
            "x1": rng.normal(size=rows),
            "x2": rng.normal(size=rows),
            "target_label": labels,
        }
    )
    # Ensure a label that only exists on a holdout locality is never in the dev vocabulary.
    frame.loc[frame["locality_id"] == rare_locality, "target_label"] = "rare_holdout"
    dev_labels = sorted(
        frame.loc[~frame["locality_id"].isin(holdout_localities), "target_label"].unique()
    )
    assert dev_labels == ["high", "low"]

    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        csv_path = work / "classification.csv"
        frame.to_csv(csv_path, index=False)
        staged_dir = work / "classification_parts"
        manifest = stage_to_partitioned_parquet(
            csv_path,
            staged_dir,
            target_col="target_label",
            group_col="locality_id",
            chunksize=90,
            validate_contract=False,
            execution_mode="local",
        )
        result = trainer.train_incremental_from_parquet(
            staged_dir,
            target_col="target_label",
            problem_type="classification",
            group_column="locality_id",
            batch_size=90,
            test_size=0.25,
            artifacts_dir=work / "classification_artifacts",
            dataset_info={"is_sample": True, "data_source": "synthetic"},
            dataset_manifest=manifest,
            preprocessing_sample_size=120,
            evaluation_reservoir_size=90,
        )

        assert result["best_algorithm"] == "sgd_classifier"
        assert result["training_execution_strategy"] == "out_of_core_parquet_streaming"
        assert result["cv_metrics"] is None
        assert result["cv_metrics_available"] is False
        assert result["approved_for_production"] is False
        assert result["label_approval_status"] == "BLOCKED"
        assert result["dev_holdout_locality_overlap"] == 0
        # Dev-only class vocabulary: rare holdout label must not leak into model classes.
        assert result["class_labels"] == ["high", "low"]
        assert "rare_holdout" not in result["class_labels"]
        assert result["test_metrics"]["class_labels"] == ["high", "low"]
        assert result["test_metrics"]["unseen_holdout_label_count"] > 0
        assert "rare_holdout" in result["test_metrics"]["unseen_holdout_labels"]
        assert result["evaluation_metadata"]["unseen_holdout_label_count"] > 0
        assert result["evaluation_metadata"]["unseen_holdout_label_count"] == (
            result["test_metrics"]["unseen_holdout_label_count"]
        )
        assert result["evaluation_protocol"]["class_vocabulary"] == "dev_only"
        assert result["test_metrics"]["f1"] is not None
        assert np.isfinite(result["test_metrics"]["accuracy"])
        assert result["category_breakdown"] == {}

        bundle = load_verified_artifact(result["artifact_path"])
        assert bundle["class_labels"] == ["high", "low"]
        assert bundle["cv_metrics"] is None
        assert bundle["evaluation_protocol"]["class_vocabulary"] == "dev_only"
        assert artifact_ready_for_serving(bundle) is False

        # Missing business_category when category_id is present fails closed even out-of-core.
        bad_category_frame = frame.rename(columns={"target_label": "target_label"}).copy()
        bad_category_frame["category_id"] = "BIZ-001"
        bad_dir = _write_unmanifested_parquet_dir(
            work / "missing_business_category", bad_category_frame, parts=2
        )
        with pytest.raises(ValueError, match="business_category is required"):
            trainer.train_incremental_from_parquet(
                bad_dir,
                target_col="target_label",
                problem_type="classification",
                group_column="locality_id",
                batch_size=90,
                artifacts_dir=work / "bad_category_artifacts",
            )


def test_out_of_core_fail_closed_locality_governance_and_category_errors():
    df = _make_punjab_df(num_rows=140, num_localities=12, seed=29)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)

        # Rejected target identifier fails before reading partitions.
        staged = work / "staged"
        stage_to_partitioned_parquet(
            _write_source_csv(work, df),
            staged,
            target_col="net_operating_profit_pkr",
            group_col="locality_id",
            chunksize=50,
            validate_contract=True,
        )
        with pytest.raises(ValueError, match="forbidden"):
            trainer.train_incremental_from_parquet(
                staged,
                target_col="scenario_id",
                problem_type="regression",
                artifacts_dir=work / "rejected_target_artifacts",
            )

        # Explicit locality group is required and must exist.
        with pytest.raises(ValueError, match="explicit locality group column"):
            trainer.train_incremental_from_parquet(
                staged,
                target_col="net_operating_profit_pkr",
                problem_type="regression",
                group_column=" ",
                artifacts_dir=work / "no_group_artifacts",
            )
        with pytest.raises(ValueError, match="group_column 'missing_locality' is not present"):
            trainer.train_incremental_from_parquet(
                staged,
                target_col="net_operating_profit_pkr",
                problem_type="regression",
                group_column="missing_locality",
                artifacts_dir=work / "missing_group_artifacts",
            )

        # A custom unmanifested Parquet dir exercises fail-closed row-level validation.
        base = pd.DataFrame(
            {
                "locality_id": [f"L-{i % 10:02d}" for i in range(80)],
                "x1": np.linspace(0.0, 10.0, 80),
                "x2": np.linspace(10.0, 0.0, 80),
                "target_value": np.linspace(1.0, 20.0, 80),
            }
        )

        null_group = base.copy()
        null_group.loc[5, "locality_id"] = np.nan
        null_group.loc[5, "target_value"] = np.nan
        null_dir = _write_unmanifested_parquet_dir(work / "null_group", null_group)
        with pytest.raises(ValueError, match="null"):
            trainer.train_incremental_from_parquet(
                null_dir,
                target_col="target_value",
                problem_type="regression",
                group_column="locality_id",
                artifacts_dir=work / "null_group_artifacts",
            )

        empty_group = base.copy()
        empty_group.loc[7, "locality_id"] = ""
        empty_group.loc[7, "target_value"] = np.nan
        empty_dir = _write_unmanifested_parquet_dir(work / "empty_group", empty_group)
        with pytest.raises(ValueError, match="empty string"):
            trainer.train_incremental_from_parquet(
                empty_dir,
                target_col="target_value",
                problem_type="regression",
                group_column="locality_id",
                artifacts_dir=work / "empty_group_artifacts",
            )

        single_group = base.copy()
        single_group["locality_id"] = "SAME-LOCALITY"
        single_dir = _write_unmanifested_parquet_dir(work / "single_group", single_group)
        with pytest.raises(ValueError, match="Insufficient locality groups"):
            trainer.train_incremental_from_parquet(
                single_dir,
                target_col="target_value",
                problem_type="regression",
                group_column="locality_id",
                artifacts_dir=work / "single_group_artifacts",
            )

        # Unregistered targets on punjab-scenario datasets fail closed.
        unregistered = df.copy()
        unregistered["mystery_target"] = np.linspace(1.0, 5.0, len(unregistered))
        unreg_dir = _write_unmanifested_parquet_dir(work / "unregistered", unregistered)
        with pytest.raises(ValueError, match="not registered in the governed target registry"):
            trainer.train_incremental_from_parquet(
                unreg_dir,
                target_col="mystery_target",
                problem_type="regression",
                group_column="locality_id",
                artifacts_dir=work / "unregistered_artifacts",
            )

        # Invalid category values fail closed in out-of-core training and staging.
        bad_cat = df.copy()
        bad_cat.loc[10, "business_category"] = "Quantum Space Retail"
        bad_cat.loc[10, "category_id"] = "BIZ-001"
        bad_cat_csv = work / "bad_cat.csv"
        bad_cat.to_csv(bad_cat_csv, index=False)
        with pytest.raises(ValueError, match="unregistered categories"):
            stage_to_partitioned_parquet(
                bad_cat_csv,
                work / "bad_cat_parts",
                target_col="net_operating_profit_pkr",
                group_col="locality_id",
                chunksize=30,
                validate_contract=False,
            )
        bad_cat_dir = _write_unmanifested_parquet_dir(work / "bad_cat", bad_cat)
        with pytest.raises(ValueError, match="unregistered categories"):
            trainer.train_incremental_from_parquet(
                bad_cat_dir,
                target_col="net_operating_profit_pkr",
                problem_type="regression",
                group_column="locality_id",
                artifacts_dir=work / "bad_cat_artifacts",
            )

        # Non-finite regression targets fail closed.
        nonfinite = base.copy()
        nonfinite.loc[0, "target_value"] = np.inf
        nonfinite_dir = _write_unmanifested_parquet_dir(work / "nonfinite", nonfinite)
        with pytest.raises(ValueError, match="non-finite"):
            trainer.train_incremental_from_parquet(
                nonfinite_dir,
                target_col="target_value",
                problem_type="regression",
                group_column="locality_id",
                artifacts_dir=work / "nonfinite_artifacts",
            )


def _write_source_csv(work: Path, df: pd.DataFrame) -> Path:
    path = work / "punjab_source.csv"
    df.to_csv(path, index=False)
    return path


# ---------------------------------------------------------------------------
# Benchmark tooling and Colab notebook contract
# ---------------------------------------------------------------------------


def test_benchmark_smoke_is_measured_and_full_scale_fails_closed_when_pending():
    from benchmarks.benchmark_pipeline import (
        generate_synthetic_punjab_scenario_csv,
        load_benchmark_config,
        run_benchmark,
    )

    config = load_benchmark_config()
    assert "smoke_synthetic" in config["profiles"]
    assert "full_1748000" in config["profiles"]
    assert config["profiles"]["full_1748000"]["expected_rows"] == 1_748_000
    assert config["profiles"]["full_1748000"]["fail_closed_if_missing"] is True

    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        output_path = work / "smoke_result.json"
        result = run_benchmark(
            "smoke_synthetic",
            work_dir=work / "smoke_run",
            output_path=output_path,
        )
        assert output_path.is_file()
        assert result["benchmark_status"] == "completed"
        assert result["dataset_origin"] == "synthetic_generated"
        assert result["rows_measured"] == 1500
        assert result["expected_rows"] == 1500
        assert result["staging"]["partition_count"] >= 1
        assert result["staging"]["duration_sec"] > 0
        assert result["training"]["training_execution_strategy"] == (
            "out_of_core_parquet_streaming"
        )
        assert result["training"]["materialized_in_memory"] is False
        assert result["training"]["cv_metrics_available"] is False
        assert result["training"]["holdout_metrics"]["r2"] is not None
        assert result["runtime"]["total_sec"] > 0
        assert result["runtime"]["throughput_rows_per_sec"] > 0
        assert result["runtime"]["process_peak_traced_memory_mb"] >= 0
        assert result["rss"]["rss_samples"] >= 1
        assert result["rss"]["sampling_method"] in {
            "psutil",
            "win32_GetProcessMemoryInfo",
            "resource_rusage",
        }
        assert result["hardware"]["platform"]
        assert result["hardware"]["cpu_count"] >= 1
        assert result["library_versions"]["python"]
        assert result["library_versions"]["pandas"]
        assert result["library_versions"]["scikit_learn"]
        assert result["library_versions"]["pyarrow"]
        assert json.loads(output_path.read_text(encoding="utf-8")) == result

        # Missing full-scale dataset stays explicitly pending and writes nothing.
        missing_output = work / "full_missing.json"
        with pytest.raises(FileNotFoundError, match="BENCHMARK PENDING"):
            run_benchmark(
                "full_1748000",
                dataset_path=work / "absent_full_dataset.csv",
                output_path=missing_output,
                work_dir=work / "full_missing_run",
            )
        assert not missing_output.exists()

        # A supplied file with the wrong row count cannot be mislabeled as 1,748,000.
        tiny_csv = generate_synthetic_punjab_scenario_csv(
            work / "tiny_full.csv", rows=90, num_localities=4, random_seed=1
        )
        wrong_size_output = work / "full_wrong_size.json"
        with pytest.raises(ValueError, match="row-count mismatch"):
            run_benchmark(
                "full_1748000",
                dataset_path=tiny_csv,
                output_path=wrong_size_output,
                work_dir=work / "full_wrong_size_run",
            )
        assert not wrong_size_output.exists()


def test_colab_notebook_cells_are_multiline_partitioned_and_truthful():
    colab_dir = ML_SERVICE_DIR / "colab"
    config = load_training_config(colab_dir / "training_config.yaml")
    assert config["training"]["execution_strategy"] == "in_memory"
    assert config["training"]["out_of_core"]["batch_size"] >= 1
    assert config["training"]["out_of_core"]["preprocessing_sample_size"] >= 1
    assert config["training"]["out_of_core"]["evaluation_reservoir_size"] >= 1
    assert config["dataset"]["staged_parquet_dir"]
    # No dataset is bundled: an unconfigured path must fail closed, not point at a ghost file.
    assert config["dataset"]["path"] is None
    assert config["contracts"]["dataset_schema_version"] == SCHEMA_VERSION
    assert config["outputs"]["auto_activate_production"] is False
    assert config["supabase"]["auto_promote_active"] is False

    nb_text = (colab_dir / "feasibility_training.ipynb").read_text(encoding="utf-8")
    notebook = json.loads(nb_text)
    cells = notebook["cells"]
    assert len(cells) >= 8
    assert "N/A (CV-only)" in nb_text
    assert "validate_parquet_dataset" in nb_text
    assert "stage_to_partitioned_parquet" in nb_text
    assert "train_incremental_from_parquet" in nb_text
    assert "load_staged_parquet_dataframe" in nb_text
    assert "load_training_dataframe" not in nb_text
    assert "No dataset configured" in nb_text
    assert "expected_target_col=target_col" in nb_text
    assert "out_of_core" in nb_text
    assert "cv_metrics_available" in nb_text
    for forbidden in ("AIzaSy", "sb_secret_", "internal-dev-ml-secret-key-2026"):
        assert forbidden not in nb_text

    code_cells = [cell for cell in cells if cell["cell_type"] == "code"]
    assert len(code_cells) >= 6
    for idx, cell in enumerate(cells):
        if cell["cell_type"] != "code":
            continue
        source = "".join(cell["source"])
        compile(source, f"colab_cell_{idx}", "exec")
        # Previous malformed cells collapsed every statement into a single comment line.
        non_empty_lines = [line for line in source.splitlines() if line.strip()]
        assert len(non_empty_lines) >= 3, f"Cell {idx} appears malformed/collapsed"


# ---------------------------------------------------------------------------
# Defense-in-depth regressions: holdout isolation, provenance honesty,
# atomic/consistent artifacts, manifest cross-checks and staged loading
# ---------------------------------------------------------------------------


def test_in_memory_trainer_ignores_holdout_for_feature_stats_and_class_vocabulary():
    rng = np.random.default_rng(77)
    categories = sorted(PUNJAB_35_CATEGORIES.items())
    category_name = categories[0][1]
    localities = [f"IM-{idx:02d}" for idx in range(15)]
    rows = []
    for idx in range(180):
        rows.append(
            {
                "locality_id": localities[idx % len(localities)],
                "business_category": category_name,
                "x1": float(rng.normal()),
                "x2": float(rng.normal()),
                "target_label": "high" if rng.normal() > 0 else "mid",
            }
        )
    df = pd.DataFrame(rows)
    placeholder = pd.DataFrame({"p": np.zeros(len(df), dtype=np.uint8)})
    # A single-occurrence class forces the group-only holdout splitter
    # (GroupShuffleSplit); stratified splitting would otherwise depend on labels.
    seed_original_label = str(df.loc[0, "target_label"])
    df.loc[0, "target_label"] = "seed_rare"
    base_plan = build_locality_aware_splits(
        placeholder,
        df["target_label"],
        problem_type="classification",
        groups_series=df["locality_id"],
        group_col="locality_id",
        validation_strategy="grouped_by_locality",
        cv_folds=2,
        test_size=0.25,
        random_seed=42,
    )
    assert base_plan["metadata"]["holdout_splitter"] == "GroupShuffleSplit"
    df.loc[0, "target_label"] = seed_original_label
    train_locs = df.iloc[base_plan["train_idx"]]["locality_id"].unique().tolist()
    holdout_locs = df.iloc[base_plan["test_idx"]]["locality_id"].unique().tolist()
    dev_locality = sorted(train_locs)[0]
    holdout_locality = sorted(holdout_locs)[0]
    # Rare dev-only and holdout-only classes keep the group-only holdout split stable.
    df.loc[df.index[df["locality_id"] == dev_locality][0], "target_label"] = "low"
    df.loc[df.index[df["locality_id"] == holdout_locality][0], "target_label"] = "holdout_only"

    final_plan = build_locality_aware_splits(
        placeholder,
        df["target_label"],
        problem_type="classification",
        groups_series=df["locality_id"],
        group_col="locality_id",
        validation_strategy="grouped_by_locality",
        cv_folds=2,
        test_size=0.25,
        random_seed=42,
    )
    train_idx = final_plan["train_idx"]
    test_idx = final_plan["test_idx"]
    assert set(train_idx) == set(base_plan["train_idx"])
    assert set(test_idx) == set(base_plan["test_idx"])

    # Column is constant on dev rows but varies only on holdout rows.
    df["holdout_only_variation"] = 1.0
    df.loc[test_idx, "holdout_only_variation"] = np.where(
        np.arange(len(test_idx)) % 2 == 0, 0.0, 1.0
    )
    assert df.iloc[train_idx]["holdout_only_variation"].nunique() == 1
    assert df.iloc[test_idx]["holdout_only_variation"].nunique() > 1

    with tempfile.TemporaryDirectory() as tmp:
        result = trainer.train_and_compare_models(
            df=df,
            target_col="target_label",
            problem_type="classification",
            candidate_algorithms=["decision_tree", "xgboost"],
            validation_strategy="grouped_by_locality",
            group_column="locality_id",
            cv_folds=2,
            test_size=0.25,
            artifacts_dir=tmp,
            dataset_info={"is_sample": True, "data_source": "synthetic"},
        )
        assert "holdout_only_variation" not in result["feature_columns"]
        assert result["comparison_report"]["validation"]["imbalance_handling"][
            "holdout_unseen_classes"
        ] == ["holdout_only"]
        xgb_rows = [row for row in result["leaderboard"] if row["algorithm_key"] == "xgboost"]
        if xgb_rows:
            assert np.isfinite(xgb_rows[0]["cv_score"])
        bundle = load_verified_artifact(Path(result["artifact_path"]))
        assert bundle["class_labels"] == ["high", "low", "mid"]
        assert "holdout_only" not in bundle["class_labels"]


def test_out_of_core_feature_stats_ignore_holdout_rows():
    rng = np.random.default_rng(55)
    localities = [f"OS-{idx:03d}" for idx in range(24)]
    holdout = {
        loc for loc in localities if trainer._is_holdout_locality_hash(loc, test_size=0.25)
    }
    assert holdout and len(holdout) < len(localities)
    rows = []
    for idx in range(360):
        rows.append(
            {
                "locality_id": localities[idx % len(localities)],
                "x1": float(rng.normal()),
                "x2": float(rng.integers(1, 10)),
                "holdout_only_variation": 1.0,
                "target_value": float(rng.normal() * 100 + 500),
            }
        )
    base = pd.DataFrame(rows)
    variant = base.copy()
    hold_mask = variant["locality_id"].isin(holdout)
    assert base.loc[~hold_mask, "holdout_only_variation"].nunique() == 1
    variant.loc[hold_mask, "holdout_only_variation"] = np.where(
        np.arange(int(hold_mask.sum())) % 2 == 0, 0.0, 1.0
    )
    assert variant.loc[hold_mask, "holdout_only_variation"].nunique() > 1

    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        results = []
        for label, frame in (("base", base), ("variant", variant)):
            csv_path = work / f"{label}.csv"
            staged_dir = work / f"{label}_parts"
            frame.to_csv(csv_path, index=False)
            manifest = stage_to_partitioned_parquet(
                csv_path,
                staged_dir,
                target_col="target_value",
                group_col="locality_id",
                chunksize=45,
                validate_contract=False,
            )
            results.append(
                trainer.train_incremental_from_parquet(
                    staged_dir,
                    target_col="target_value",
                    problem_type="regression",
                    group_column="locality_id",
                    batch_size=45,
                    test_size=0.25,
                    artifacts_dir=work / f"{label}_artifacts",
                    dataset_info={"is_sample": True, "data_source": "synthetic"},
                    dataset_manifest=manifest,
                    preprocessing_sample_size=80,
                    evaluation_reservoir_size=80,
                )
            )
        res_base, res_variant = results
        assert "holdout_only_variation" not in res_base["feature_columns"]
        assert "holdout_only_variation" not in res_variant["feature_columns"]
        assert res_base["feature_columns"] == res_variant["feature_columns"]
        assert res_base["train_rows"] + res_base["holdout_rows"] == len(base)
        assert res_variant["train_rows"] + res_variant["holdout_rows"] == len(variant)


def test_dataset_production_verification_requires_verified_evidence():
    custom_df = pd.DataFrame(
        {
            "locality_id": [f"PV-{idx % 20:02d}" for idx in range(240)],
            "x1": np.linspace(1.0, 50.0, 240),
            "x2": ((np.arange(240) % 7) + 1).astype(float),
            "generic_score": np.linspace(10.0, 100.0, 240),
        }
    )
    claimed_verified = {
        "data_source": "verified_market",
        "provenance_status": "verified",
        "approved_for_production": True,
        "dataset_fingerprint_verified": True,
    }
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        in_memory = trainer.train_and_compare_models(
            df=custom_df,
            target_col="generic_score",
            problem_type="regression",
            candidate_algorithms=["ridge"],
            validation_strategy="grouped_by_locality",
            group_column="locality_id",
            cv_folds=2,
            test_size=0.2,
            artifacts_dir=work / "in_memory_artifacts",
            dataset_info=claimed_verified,
        )
        assert in_memory["dataset_fingerprint_verified"] is False
        assert in_memory["dataset_production_verified"] is False
        assert in_memory["approved_for_production"] is False
        assert in_memory["training_mode"] == "experimental_sandbox"

        csv_path = work / "custom_claims.csv"
        staged_dir = work / "custom_claims_parts"
        custom_df.to_csv(csv_path, index=False)
        manifest = stage_to_partitioned_parquet(
            csv_path,
            staged_dir,
            target_col="generic_score",
            group_col="locality_id",
            chunksize=60,
            validate_contract=False,
        )
        out_of_core = trainer.train_incremental_from_parquet(
            staged_dir,
            target_col="generic_score",
            problem_type="regression",
            group_column="locality_id",
            batch_size=60,
            test_size=0.25,
            artifacts_dir=work / "ooc_artifacts",
            dataset_info=claimed_verified,
            dataset_manifest=manifest,
        )
        assert out_of_core["training_mode"] == "experimental_sandbox"
        assert out_of_core["approved_for_production"] is False
        assert out_of_core["dataset_production_verified"] is False
        assert out_of_core["test_metrics"] is not None


def test_artifact_write_is_atomic_and_manifest_bundle_mismatches_fail_closed():
    bundle = {
        "model_id": "m-atomic",
        "artifact_version": "v1",
        "artifact_schema_version": ARTIFACT_SCHEMA_VERSION,
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "feature_policy_version": "punjab-feature-policy-v1",
        "feature_contract_version": "v2.0-fr4",
        "category_registry_version": EXPECTED_REGISTRY_VERSION,
        "target_definition_version": "punjab-target-governance-v1",
        "algorithm_key": "ridge",
        "problem_type": "regression",
        "target_col": "generic_score",
        "feature_columns": ["x1"],
        "feature_names": ["x1"],
        "training_mode": "experimental_sandbox",
        "approved_for_production": False,
        "dataset_production_verified": False,
        "label_approval_status": "BLOCKED",
        "cv_metrics": {"strategy": "grouped_by_locality"},
        "metrics": {"r2": 0.25},
    }
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        artifact_path = work / "model_atomic.joblib"
        joblib.dump(bundle, artifact_path)
        manifest_path = write_artifact_manifest(artifact_path, bundle)
        assert manifest_path.is_file()
        assert {child.name for child in work.iterdir()} == {
            artifact_path.name,
            artifact_path.name + ".manifest.json",
        }
        assert load_verified_artifact(artifact_path)["model_id"] == "m-atomic"

        original_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        tampered = copy.deepcopy(original_manifest)
        tampered["feature_columns"] = ["x1", "injected_leak"]
        manifest_path.write_text(json.dumps(tampered), encoding="utf-8")
        with pytest.raises(ValueError, match="feature_columns mismatch"):
            load_verified_artifact(artifact_path)

        tampered = copy.deepcopy(original_manifest)
        tampered["training_mode"] = "production"
        manifest_path.write_text(json.dumps(tampered), encoding="utf-8")
        with pytest.raises(ValueError, match="training_mode mismatch"):
            load_verified_artifact(artifact_path)


def test_staged_manifest_integrity_cross_checks_and_staged_loader():
    df = _make_punjab_df(num_rows=240, num_localities=12, seed=23)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        _, out_dir, manifest = _stage_punjab_csv(work, df, chunksize=40)
        manifest_path = out_dir / PARQUET_MANIFEST_NAME
        original_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

        loaded, loaded_manifest = load_staged_parquet_dataframe(
            out_dir,
            expected_target_col="net_operating_profit_pkr",
            expected_group_col="locality_id",
        )
        assert len(loaded) == manifest["loaded_rows"] == len(df)
        assert loaded_manifest["materialized_in_memory"] is True
        assert loaded_manifest["manifest_version"] == "punjab-dataset-manifest-v2"
        assert loaded_manifest["dataset_fingerprint"] == manifest["dataset_fingerprint"]
        assert loaded_manifest["validation_summary"]["valid"] is True
        assert loaded_manifest["partition_checksums"] == manifest["partition_checksums"]

        with pytest.raises(ValueError, match="target_col"):
            load_staged_parquet_dataframe(out_dir, expected_target_col="gross_margin_pct")
        with pytest.raises(ValueError, match="group_column"):
            load_staged_parquet_dataframe(out_dir, expected_group_col="district")
        unmanifested = _write_unmanifested_parquet_dir(work / "raw_parts", df, parts=2)
        with pytest.raises(ValueError, match="missing parquet_manifest.json"):
            load_staged_parquet_dataframe(unmanifested)

        # Manifest loaded_rows and columns_loaded tampering fails closed.
        tampered = copy.deepcopy(original_manifest)
        tampered["loaded_rows"] = int(original_manifest["loaded_rows"]) + 1
        manifest_path.write_text(json.dumps(tampered), encoding="utf-8")
        with pytest.raises(ValueError, match="loaded_rows"):
            verify_parquet_partitions(out_dir)

        tampered = copy.deepcopy(original_manifest)
        tampered["columns_loaded"] = list(original_manifest["columns_loaded"]) + ["ghost"]
        manifest_path.write_text(json.dumps(tampered), encoding="utf-8")
        with pytest.raises(ValueError, match="columns_loaded"):
            verify_parquet_partitions(out_dir)

        # Staging manifest target_col/group_column/schema-validation mismatches fail closed.
        tampered = copy.deepcopy(original_manifest)
        tampered["target_col"] = "some_other_target"
        manifest_path.write_text(json.dumps(tampered), encoding="utf-8")
        with pytest.raises(ValueError, match="target_col"):
            trainer.train_incremental_from_parquet(
                out_dir,
                target_col="net_operating_profit_pkr",
                problem_type="regression",
                group_column="locality_id",
                batch_size=40,
                artifacts_dir=work / "target_mismatch_artifacts",
                dataset_info={"is_sample": True, "data_source": "synthetic"},
            )

        tampered = copy.deepcopy(original_manifest)
        tampered["group_column"] = "district"
        manifest_path.write_text(json.dumps(tampered), encoding="utf-8")
        with pytest.raises(ValueError, match="group_column"):
            trainer.train_incremental_from_parquet(
                out_dir,
                target_col="net_operating_profit_pkr",
                problem_type="regression",
                group_column="locality_id",
                batch_size=40,
                artifacts_dir=work / "group_mismatch_artifacts",
                dataset_info={"is_sample": True, "data_source": "synthetic"},
            )

        tampered = copy.deepcopy(original_manifest)
        tampered["validation_summary"] = dict(original_manifest["validation_summary"])
        tampered["validation_summary"]["valid"] = False
        manifest_path.write_text(json.dumps(tampered), encoding="utf-8")
        with pytest.raises(ValueError, match="contract validation_summary"):
            trainer.train_incremental_from_parquet(
                out_dir,
                target_col="net_operating_profit_pkr",
                problem_type="regression",
                group_column="locality_id",
                batch_size=40,
                artifacts_dir=work / "validation_mismatch_artifacts",
                dataset_info={"is_sample": True, "data_source": "synthetic"},
            )

        manifest_path.write_text(json.dumps(original_manifest), encoding="utf-8")
        parts, verified = verify_parquet_partitions(out_dir)
        assert len(parts) == manifest["partition_count"]
        assert verified["dataset_fingerprint"] == manifest["dataset_fingerprint"]


def test_probability_alignment_and_binary_metrics_with_partial_label_list():
    aligned = trainer._align_probabilities_to_labels(
        np.array([[0.1, 0.9], [0.8, 0.2]]), ["a", "c"], ["a", "b", "c"]
    )
    assert aligned.shape == (2, 3)
    np.testing.assert_allclose(aligned[:, 0], [0.1, 0.8])
    np.testing.assert_allclose(aligned[:, 1], [0.0, 0.0])
    np.testing.assert_allclose(aligned[:, 2], [0.9, 0.2])

    y_true = np.array(["a", "c", "c", "a"])
    y_pred = np.array(["a", "c", "c", "a"])
    probs = np.array(
        [
            [0.9, 0.0, 0.1],
            [0.1, 0.0, 0.9],
            [0.2, 0.0, 0.8],
            [0.7, 0.0, 0.3],
        ]
    )
    metrics = evaluate_classification(y_true, y_pred, probs, labels=["a", "b", "c"])
    expected_auc = float(roc_auc_score([0, 1, 1, 0], [0.1, 0.9, 0.8, 0.3]))
    assert metrics["roc_auc"] == round(expected_auc, 4)

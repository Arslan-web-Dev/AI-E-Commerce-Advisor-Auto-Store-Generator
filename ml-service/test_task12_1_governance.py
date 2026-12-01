"""Task 12.1 ML governance and security regression tests.

Run with: python ml-service/test_task12_1_governance.py
"""

import json
import math
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent))

import joblib
import pandas as pd
from fastapi.testclient import TestClient

import main
import models.trainer as trainer
from config import FEATURE_SCHEMA_VERSION
from datasets.sample_dataset_generator import (
    generate_punjab_feasibility_dataset,
    metadata_path_for,
    save_sample_dataset,
)
from models.artifact_integrity import write_artifact_manifest, load_verified_artifact
from models.label_policy import (
    evaluate_label_policy,
    is_rule_generated_target,
    assert_production_approval,
    LabelApprovalBlocked,
)
from models.preprocessor import validate_input_schema
from test_pipeline import _servable_bundle, generate_punjab_feasibility_dataset


def check(label, condition, detail=""):
    assert condition, f"FAIL: {label}{(' — ' + detail) if detail else ''}"
    print(f"PASS: {label}")


def test_feature_schema_contract():
    try:
        validate_input_schema(
            pd.DataFrame([{"feature_a": 1}]),
            ["feature_a"],
            FEATURE_SCHEMA_VERSION,
            None,
        )
        raise AssertionError("FAIL: missing schema version accepted")
    except ValueError:
        check("missing feature schema version is rejected", True)

    try:
        validate_input_schema(
            pd.DataFrame([{"feature_a": 1}]),
            ["feature_a"],
            FEATURE_SCHEMA_VERSION,
            "unsupported-version",
        )
        raise AssertionError("FAIL: unsupported schema version accepted")
    except ValueError:
        check("unsupported feature schema version is rejected", True)

    result = validate_input_schema(
        pd.DataFrame([{"feature_a": 1}]),
        ["feature_a"],
        FEATURE_SCHEMA_VERSION,
        FEATURE_SCHEMA_VERSION,
    )
    check("valid feature schema version is accepted", result["column_count"] == 1)

    try:
        validate_input_schema(
            pd.DataFrame([{"feature_a": 1, "unexpected": 2}]),
            ["feature_a"],
            FEATURE_SCHEMA_VERSION,
            FEATURE_SCHEMA_VERSION,
        )
        raise AssertionError("FAIL: unexpected feature accepted")
    except ValueError:
        check("unexpected prediction feature is rejected", True)


def test_numeric_input_safety():
    try:
        main.validate_prediction_features({"initial_capital_pkr": float("nan")})
        raise AssertionError("FAIL: NaN accepted")
    except Exception:
        check("NaN numeric input is rejected", True)
    try:
        main.validate_prediction_features({"initial_capital_pkr": float("inf")})
        raise AssertionError("FAIL: Infinity accepted")
    except Exception:
        check("infinite numeric input is rejected", True)
    try:
        main.validate_prediction_features({"initial_capital_pkr": 1e13})
        raise AssertionError("FAIL: out-of-bounds value accepted")
    except Exception:
        check("extreme out-of-bounds numeric input is rejected", True)


def test_dataset_provenance_tampering():
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "synthetic.csv"
        save_sample_dataset(path, num_samples=20, random_seed=3)
        clean = main.inspect_dataset(path)
        check("clean synthetic dataset is verified", clean["dataset_fingerprint_verified"] is True)

        sidecar = json.loads(metadata_path_for(path).read_text(encoding="utf-8"))
        sidecar["dataset_fingerprint"] = "0" * 64
        metadata_path_for(path).write_text(json.dumps(sidecar), encoding="utf-8")
        tampered = main.inspect_dataset(path)
        check("sidecar fingerprint mismatch downgrades provenance", tampered["dataset_fingerprint_verified"] is False)
        check("tampered dataset is not production-labelled", tampered["is_production_labelled"] is False)


def test_invalid_business_category():
    frame = generate_punjab_feasibility_dataset(num_samples=40, random_seed=9)
    altered = frame.assign(business_category="Fashion & Apparel")
    try:
        trainer.train_and_compare_models(
            altered,
            target_col="feasibility_score",
            problem_type="regression",
            candidate_algorithms=["ridge"],
            cv_folds=2,
            artifacts_dir=tempfile.mkdtemp(),
            dataset_info={"is_sample": True, "data_source": "synthetic"},
        )
        raise AssertionError("FAIL: unapproved category accepted")
    except ValueError:
        check("unapproved business category is rejected", True)

    missing = frame.drop(columns=["business_category"])
    try:
        trainer.train_and_compare_models(
            missing,
            target_col="feasibility_score",
            problem_type="regression",
            candidate_algorithms=["ridge"],
            cv_folds=2,
            artifacts_dir=tempfile.mkdtemp(),
            dataset_info={"is_sample": True, "data_source": "synthetic"},
        )
        raise AssertionError("FAIL: missing business category accepted")
    except ValueError:
        check("missing business category is rejected", True)


def test_oi6_authorization():
    complete = {
        "status": "APPROVED",
        "approved_by": "Named Supervisor",
        "approved_at": "2026-11-01T09:30:00Z",
        "evidence_reference": "signed-approval-oi6-001",
        "target_scope": ["feasibility_class", "feasibility_score"],
    }
    check("complete approval validates", evaluate_label_policy(complete, "feasibility_class")["approved"] is True)

    for field in ("status", "approved_by", "approved_at", "evidence_reference"):
        incomplete = dict(complete)
        incomplete[field] = None if field != "status" else "PENDING"
        check(f"missing {field} is rejected", evaluate_label_policy(incomplete, "feasibility_class")["approved"] is False)

    placeholder = dict(complete, approved_by="TBD", evidence_reference="n/a")
    check("placeholder approval is rejected", evaluate_label_policy(placeholder, "feasibility_class")["approved"] is False)

    short_evidence = dict(complete, evidence_reference="short")
    check("short evidence is rejected", evaluate_label_policy(short_evidence, "feasibility_class")["approved"] is False)

    assert is_rule_generated_target("feasibility_score") is True
    try:
        assert_production_approval("feasibility_score")
        raise AssertionError("FAIL: unapproved production activation allowed")
    except LabelApprovalBlocked:
        check("OI-6 remains blocked without genuine approval", True)


def test_artifact_integrity():
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "fixture.joblib"
        bundle = _servable_bundle()
        joblib.dump(bundle, path)

        try:
            load_verified_artifact(path)
            raise AssertionError("FAIL: missing manifest accepted")
        except ValueError:
            check("missing artifact manifest is rejected", True)

        write_artifact_manifest(path, bundle)
        loaded = load_verified_artifact(path)
        check("valid manifest loads the artifact", loaded["model_id"] == bundle["model_id"])

        original = path.read_bytes()
        path.write_bytes(original + b"x")
        try:
            load_verified_artifact(path)
            raise AssertionError("FAIL: tampered artifact accepted")
        except ValueError:
            check("tampered artifact is rejected", True)
        path.write_bytes(original)

        manifest_path = Path(str(path) + ".manifest.json")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["feature_schema_version"] = "wrong-version"
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        try:
            load_verified_artifact(path)
            raise AssertionError("FAIL: schema mismatch accepted")
        except ValueError:
            check("incompatible schema version is rejected", True)


def test_job_restart_recovery():
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "jobs.json"
        path.write_text(json.dumps({
            "jobs": [{
                "job_id": "legacy-job",
                "status": "running",
                "dataset_id": "legacy-ds",
                "target_column": "generic_score",
                "problem_type": "regression",
            }]
        }), encoding="utf-8")
        original_jobs = dict(main.TRAINING_JOBS)
        original_path = main.JOBS_STATE_PATH
        try:
            main.JOBS_STATE_PATH = path
            main._load_jobs_state()
            job = main.TRAINING_JOBS.get("legacy-job")
            check("interrupted running job fails closed after restart", bool(job) and job["status"] == "failed")
        finally:
            main.JOBS_STATE_PATH = original_path
            main.TRAINING_JOBS.clear()
            main.TRAINING_JOBS.update(original_jobs)


def test_api_key_only_activation_is_blocked():
    client = TestClient(main.app)
    headers = {"x-api-key": main.ML_SERVICE_API_KEY}
    with tempfile.TemporaryDirectory() as tmp:
        artifact_dir = Path(tmp)
        original_dir = main.ARTIFACTS_DIR
        original_active = main.ACTIVE_MODEL_ID
        try:
            main.ARTIFACTS_DIR = artifact_dir
            main.ACTIVE_MODEL_ID = None
            path = artifact_dir / "fixture.joblib"
            bundle = _servable_bundle(
                target_col="feasibility_class",
                feature_names=["feature_a"],
                feature_columns=["feature_a"],
                label_approval_status="APPROVED",
                training_provenance={"data_source": "uploaded_unverified", "dataset_production_verified": True, "dataset_fingerprint_verified": True},
            )
            joblib.dump(bundle, path)
            write_artifact_manifest(path, bundle)
            response = client.post(f"/models/{bundle['model_id']}/activate", headers=headers)
            check("API-key-only activation is blocked", response.status_code in {404, 422})
        finally:
            main.ARTIFACTS_DIR = original_dir
            main.ACTIVE_MODEL_ID = original_active


def run_test():
    print("\n================ TASK 12.1 ML GOVERNANCE REGRESSION TESTS ================")
    test_feature_schema_contract()
    test_numeric_input_safety()
    test_dataset_provenance_tampering()
    test_invalid_business_category()
    test_oi6_authorization()
    test_artifact_integrity()
    test_job_restart_recovery()
    test_api_key_only_activation_is_blocked()
    print("================ ALL TASK 12.1 ML GOVERNANCE TESTS PASSED ================\n")


if __name__ == "__main__":
    run_test()

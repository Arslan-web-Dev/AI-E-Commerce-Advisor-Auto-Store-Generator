"""Versioned model/preprocessing configuration registry (Phase 4).

This wraps the existing candidate catalogue and scoring contract instead of
duplicating hyperparameters or threshold formulas. It also states the split and
preprocessing policy in one machine-readable place so the Colab notebook and the
FastAPI service describe the same experiment.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from config import (
    ARTIFACT_SCHEMA_VERSION,
    DATASET_SCHEMA_VERSION,
    FEATURE_SCHEMA_VERSION,
    SCORING_CONFIG,
    SYNTHETIC_DATA_SOURCE,
    TRAINING_RANDOM_SEED,
)
from models.candidate_models import (
    CLASSIFICATION_CANDIDATES,
    INELIGIBLE_CANDIDATES,
    REGRESSION_CANDIDATES,
    XGBOOST_AVAILABLE,
    XGBOOST_VERSION,
    candidate_catalog,
)

MODEL_CONFIG_REGISTRY_VERSION = "punjab-model-config-registry-v1"

PREPROCESSING_CONTRACT: Dict[str, Any] = {
    "version": "punjab-preprocessing-v1",
    "fit_scope": "per_cv_fold_training_rows_only",
    "numeric": {
        "imputer": "median",
        "missing_indicator": True,
        "scaler": "standard",
    },
    "categorical": {
        "imputer": "most_frequent",
        "missing_indicator": True,
        "encoder": "one_hot",
        "handle_unknown": "ignore",
    },
    "leakage_guard": "target companions, aliases and identifiers are excluded before fitting",
    "no_global_statistics": True,
}

SPLIT_POLICY: Dict[str, Any] = {
    "version": "punjab-split-policy-v1",
    "holdout_test_size": 0.2,
    "cv_folds": 5,
    "random_seed": TRAINING_RANDOM_SEED,
    "locality_aware_groups": True,
    "group_column": "locality_id",
    "required_split_strategy": "grouped_by_locality",
    "fallback_split_strategy": "stratified_kfold_for_classification_else_kfold",
    "leakage_resistant": True,
    "note": (
        "Rows from one locality must not appear in both train and validation when "
        "locality_id is available; the fallback is explicitly recorded."
    ),
}

ACTIVATION_POLICY: Dict[str, Any] = {
    "version": "punjab-activation-policy-v1",
    "lifecycle": ["candidate", "approved", "active", "deprecated"],
    "automatic_activation": False,
    "admin_only_transitions": True,
    "production_requires": [
        "approved target with observed or human-reviewed evidence",
        "genuine label approval record",
        "verified non-synthetic outcome dataset",
        "complete artifact and schema metadata",
        "explicit admin approval and activation",
    ],
}


def _candidate_summary(catalog: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    return {
        key: {
            "name": spec.get("name"),
            "family": spec.get("family"),
            "library": spec.get("library"),
            "library_version": spec.get("library_version"),
            "params": dict(spec.get("params") or {}),
            "random_state": spec.get("random_state"),
            "eligible": bool(spec.get("eligible")),
            "ineligibility_reason": spec.get("ineligibility_reason"),
            "supports_class_weight": bool(spec.get("supports_class_weight")),
            "uses_scale_pos_weight": bool(spec.get("uses_scale_pos_weight")),
            "needs_label_encoding": bool(spec.get("needs_label_encoding")),
        }
        for key, spec in catalog.items()
    }


def get_model_config_registry() -> Dict[str, Any]:
    """Return the complete, read-only experiment configuration registry."""
    return {
        "registry_version": MODEL_CONFIG_REGISTRY_VERSION,
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "artifact_schema_version": ARTIFACT_SCHEMA_VERSION,
        "dataset_schema_version": DATASET_SCHEMA_VERSION,
        "synthetic_data_source": SYNTHETIC_DATA_SOURCE,
        "random_seed": TRAINING_RANDOM_SEED,
        "risk_thresholds": {
            "version": SCORING_CONFIG["version"],
            "low_risk_min": SCORING_CONFIG["low_risk_min"],
            "moderate_risk_min": SCORING_CONFIG["moderate_risk_min"],
            "high_risk_min": SCORING_CONFIG["high_risk_min"],
            "status": "provisional",
        },
        "classification_candidates": _candidate_summary(CLASSIFICATION_CANDIDATES),
        "regression_candidates": _candidate_summary(REGRESSION_CANDIDATES),
        "expected_candidate_counts": {"classification": 8, "regression": 8},
        "ineligible_candidates": dict(INELIGIBLE_CANDIDATES),
        "xgboost": {
            "available": XGBOOST_AVAILABLE,
            "version": XGBOOST_VERSION,
            "required_by": "FR-4.5 (8 classification + 8 regression)",
        },
        "preprocessing": dict(PREPROCESSING_CONTRACT),
        "split_policy": dict(SPLIT_POLICY),
        "activation_policy": dict(ACTIVATION_POLICY),
    }


def get_model_config(problem_type: str, key: str) -> Optional[Dict[str, Any]]:
    """Return one candidate configuration without exposing its factory callable."""
    catalog = (
        CLASSIFICATION_CANDIDATES
        if problem_type == "classification"
        else REGRESSION_CANDIDATES
    )
    spec = catalog.get(str(key))
    if not spec:
        return None
    return {
        "problem_type": problem_type,
        "algorithm_key": key,
        "name": spec.get("name"),
        "family": spec.get("family"),
        "library": spec.get("library"),
        "library_version": spec.get("library_version"),
        "params": dict(spec.get("params") or {}),
        "random_state": spec.get("random_state"),
        "eligible": bool(spec.get("eligible")),
        "ineligibility_reason": spec.get("ineligibility_reason"),
    }


def list_model_configs(problem_type: str) -> List[Dict[str, Any]]:
    """List candidate configs in catalogue order for admin/report consumers."""
    catalog = (
        CLASSIFICATION_CANDIDATES
        if problem_type == "classification"
        else REGRESSION_CANDIDATES
    )
    return [get_model_config(problem_type, key) for key in catalog]


def validate_model_config_registry() -> Dict[str, Any]:
    """Fail closed when the 8+8 catalogue or deterministic seeds drift."""
    problems: List[str] = []
    if len(CLASSIFICATION_CANDIDATES) != 8:
        problems.append(
            f"classification candidate count is {len(CLASSIFICATION_CANDIDATES)}, expected 8"
        )
    if len(REGRESSION_CANDIDATES) != 8:
        problems.append(
            f"regression candidate count is {len(REGRESSION_CANDIDATES)}, expected 8"
        )
    for problem_type, catalog in (
        ("classification", CLASSIFICATION_CANDIDATES),
        ("regression", REGRESSION_CANDIDATES),
    ):
        for key, spec in catalog.items():
            if spec.get("random_state") != TRAINING_RANDOM_SEED:
                problems.append(
                    f"{problem_type}/{key} random_state is not {TRAINING_RANDOM_SEED}"
                )
            if spec.get("library") == "xgboost" and not XGBOOST_AVAILABLE:
                # Reported as ineligible rather than silently dropped.
                if spec.get("eligible"):
                    problems.append(
                        f"{problem_type}/{key} is xgboost but marked eligible while unavailable"
                    )
    return {
        "registry_version": MODEL_CONFIG_REGISTRY_VERSION,
        "valid": not problems,
        "problems": problems,
        "candidate_catalog_exposed": {
            "classification": sorted(candidate_catalog("classification")),
            "regression": sorted(candidate_catalog("regression")),
        },
    }

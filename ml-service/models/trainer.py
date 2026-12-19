"""Reconciled, governed ML training, locality-aware evaluation, and comparison engine.

Integrates:
- Canonical 35-category Punjab registry (`datasets.category_registry`)
- Governed feature schema & target-specific leakage prevention (`governance.feature_schema`, `governance.leakage`)
- Target eligibility & OI-6 production gating (`governance.targets`, `models.label_policy`)
- Locality-aware group splitting (`governance.splitting`)
- CV-based model selection with single post-selection holdout evaluation
- Versioned artifact manifests & SHA-256 integrity (`models.artifact_integrity`)
"""

import datetime
import hashlib
import json
import os
import platform
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.pipeline import Pipeline

from config import (
    ARTIFACTS_DIR,
    ARTIFACT_SCHEMA_VERSION,
    FEATURE_SCHEMA_VERSION,
    SCORING_CONFIG,
    TRAINING_RANDOM_SEED,
)
from datasets.category_registry import (
    EXPECTED_REGISTRY_VERSION,
    normalize_category_columns,
)
from datasets.contract import (
    ALLOWED_EVIDENCE_CLASSES,
    ALLOWED_LOCALITY_SIZE_CLASSES,
    ALLOWED_VERIFICATION_STATUSES,
    FEATURE_CONTRACT_VERSION,
    RAW_COLUMNS,
    SCHEMA_VERSION,
    detect_dataset_schema,
    is_punjab_scenario_columns,
)
from datasets.sample_dataset_generator import compute_dataset_fingerprint
from governance.eligibility import build_dataset_eligibility_report
from governance.feature_schema import (
    FEATURE_POLICY_VERSION,
    build_feature_schema,
    build_feature_selection_report,
    prepare_feature_frame,
)
from governance.leakage import assert_no_target_leakage
from governance.splitting import build_locality_aware_splits, resolve_group_column
from governance.targets import (
    GOVERNANCE_VERSION,
    REJECTED_COLUMNS,
    evaluate_target_eligibility,
)
from models.artifact_integrity import atomic_write_text, write_artifact_manifest
from models.candidate_models import (
    INELIGIBLE_CANDIDATES,
    XGBOOST_AVAILABLE,
    XGBOOST_VERSION,
    candidate_catalog,
    candidate_spec,
    get_candidate_models,
)
from models.evaluator import (
    evaluate_by_category,
    evaluate_classification,
    evaluate_regression,
)
from models.explainability import compute_global_feature_importances
from models.label_policy import (
    is_rule_generated_target,
    load_label_policy,
)
from models.preprocessor import build_preprocessor, get_transformed_feature_names
from models.streaming_metrics import (
    StreamingCategoryBreakdown,
    StreamingClassificationEvaluator,
    StreamingRegressionEvaluator,
    _splitmix64,
)


def _aggregate_fold_metrics(metric_rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Aggregate every numeric metric across CV folds."""
    if not metric_rows:
        return {}
    aggregated: Dict[str, Any] = {}
    for key in metric_rows[0].keys():
        values = [row.get(key) for row in metric_rows]
        numeric = [
            float(value) for value in values
            if isinstance(value, (int, float)) and not isinstance(value, bool)
        ]
        if numeric:
            aggregated[key] = {
                "mean": round(float(np.mean(numeric)), 4),
                "std": round(float(np.std(numeric)), 4),
            }
    return aggregated


def _production_dataset_eligible(dataset_info: Dict[str, Any]) -> bool:
    """Only an explicitly verified, non-synthetic outcome dataset can be production evidence."""
    return (
        str(dataset_info.get("data_source", "")).strip().lower() == "verified_market"
        and dataset_info.get("provenance_status") == "verified"
        and dataset_info.get("approved_for_production") is True
        and dataset_info.get("dataset_fingerprint_verified") is True
    )


def _resolve_dataset_fingerprint(
    dataset_info: Dict[str, Any], provided: Optional[str]
) -> tuple:
    """Re-hash the actual file when a path is available; never trust a sidecar."""
    file_path = dataset_info.get("file_path")
    if file_path:
        try:
            return compute_dataset_fingerprint(Path(file_path)), True
        except OSError:
            return provided, False
    return provided, False


class _DecodedClassifier:
    """Maps XGBoost's integer classes back to the original label vocabulary."""

    def __init__(self, estimator: Any, classes: List[str]):
        self.estimator = estimator
        self.classes_ = np.asarray(classes, dtype=object)

    def predict(self, X: Any) -> np.ndarray:
        encoded = np.asarray(self.estimator.predict(X)).astype(int)
        return np.asarray([self.classes_[index] for index in encoded], dtype=object)

    def predict_proba(self, X: Any) -> np.ndarray:
        return self.estimator.predict_proba(X)

    def __getattr__(self, name: str) -> Any:
        if name.startswith("__"):
            raise AttributeError(name)
        return getattr(self.estimator, name)


def _fit_model(
    model: Any,
    X: Any,
    y: pd.Series,
    spec: Optional[Dict[str, Any]] = None,
    classes: Optional[List[str]] = None,
) -> None:
    """Fit with the imbalance strategy declared by the candidate contract."""
    if spec and spec.get("needs_label_encoding") and classes:
        label_map = {label: index for index, label in enumerate(classes)}
        encoded = y.map(label_map).astype(int)
        if spec.get("uses_scale_pos_weight") and len(classes) == 2:
            counts = encoded.value_counts().sort_index()
            negative, positive = float(counts.get(0, 0)), float(counts.get(1, 0))
            if positive > 0:
                model.set_params(scale_pos_weight=round(negative / positive, 6))
        model.fit(X, encoded)
    else:
        model.fit(X, y)


def _extract_model_parameters(model: Any) -> Dict[str, Any]:
    """Extract JSON-safe fitted/configured hyperparameters for experiment manifests."""
    try:
        raw_params = model.get_params()
        safe: Dict[str, Any] = {}
        for k, v in raw_params.items():
            if isinstance(v, (str, int, float, bool)) or v is None:
                safe[str(k)] = v
            else:
                safe[str(k)] = str(v)
        return safe
    except Exception:
        return {}


def _atomic_joblib_dump(bundle: Dict[str, Any], artifact_path: Path) -> None:
    """Serialize a joblib bundle atomically via a sibling temp file + ``os.replace``."""
    artifact_path = Path(artifact_path)
    tmp_path = artifact_path.with_name(
        f".{artifact_path.name}.{uuid.uuid4().hex}.tmp"
    )
    try:
        joblib.dump(bundle, tmp_path)
        os.replace(tmp_path, artifact_path)
    except Exception:
        try:
            tmp_path.unlink()
        except OSError:
            pass
        raise


def _align_probabilities_to_labels(
    probs: Any,
    model_classes: Optional[Sequence[Any]],
    target_labels: Optional[Sequence[Any]],
) -> Any:
    """Re-index probability columns from model class order into target label order."""
    if probs is None or model_classes is None or target_labels is None:
        return probs
    probs_arr = np.asarray(probs, dtype=float)
    model_list = [str(label) for label in model_classes]
    target_list = [str(label) for label in target_labels]
    if probs_arr.ndim != 2 or probs_arr.shape[1] != len(model_list):
        return probs
    if model_list == target_list:
        return probs_arr
    aligned = np.zeros((probs_arr.shape[0], len(target_list)), dtype=float)
    index_map = {label: idx for idx, label in enumerate(target_list)}
    for source_idx, label in enumerate(model_list):
        target_idx = index_map.get(label)
        if target_idx is not None:
            aligned[:, target_idx] = probs_arr[:, source_idx]
    return aligned


def train_and_compare_models(
    df: pd.DataFrame,
    target_col: str,
    problem_type: str,
    candidate_algorithms: Optional[List[str]] = None,
    validation_strategy: Optional[str] = None,
    group_column: Optional[str] = None,
    cv_folds: int = 5,
    test_size: float = 0.2,
    progress_callback=None,
    artifacts_dir: Optional[Any] = None,
    dataset_fingerprint: Optional[str] = None,
    dataset_ref: Optional[str] = None,
    dataset_info: Optional[Dict[str, Any]] = None,
    training_provenance: Optional[Dict[str, Any]] = None,
    dataset_manifest: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Train governed candidates with locality-aware splitting & CV model selection."""
    if problem_type not in {"classification", "regression"}:
        raise ValueError("problem_type must be 'classification' or 'regression'.")
    if not 0 < test_size < 1:
        raise ValueError("test_size must be between 0 and 1.")
    if cv_folds < 2:
        raise ValueError("cv_folds must be at least 2.")
    if target_col not in df.columns:
        raise ValueError(f"Target column '{target_col}' not found in dataset.")
    if target_col in REJECTED_COLUMNS:
        raise ValueError(
            f"Target column '{target_col}' is forbidden: {REJECTED_COLUMNS[target_col]}"
        )

    policy_decision = load_label_policy()
    oi6 = policy_decision["oi6_validation"]
    dataset_info = dict(dataset_info or {})
    dataset_fingerprint, dataset_fingerprint_verified = _resolve_dataset_fingerprint(
        dataset_info, dataset_fingerprint
    )
    # Never trust a caller's claim of verification: production eligibility
    # requires the fingerprint to be re-derived from the actual dataset file.
    dataset_info["dataset_fingerprint_verified"] = bool(
        dataset_info.get("dataset_fingerprint_verified") is True
        and dataset_fingerprint_verified
    )

    # Governed target eligibility inspection (never modifies OI-6).
    target_eligibility = evaluate_target_eligibility(target_col, dataset_info)
    if is_punjab_scenario_columns(df.columns) and not target_eligibility["registered"]:
        raise ValueError(
            f"Target column '{target_col}' is not registered in the governed target registry "
            f"({GOVERNANCE_VERSION}) for punjab-scenario-v1 datasets."
        )

    label_approval_status = "APPROVED" if oi6["approved"] else "BLOCKED"
    synthetic_training = (
        dataset_info.get("is_sample") is True
        or str(dataset_info.get("data_source") or "").lower() == "synthetic"
        or target_eligibility["evidence_class"] == "synthetic"
    )
    dataset_production_verified = _production_dataset_eligible(dataset_info)
    approved_for_production = (
        bool(oi6["approved"])
        and not synthetic_training
        and dataset_production_verified
        and (is_rule_generated_target(target_col) or bool(target_eligibility.get("production_eligible")))
    )
    training_mode = "production" if approved_for_production else "experimental_sandbox"

    clean_df = df.dropna(subset=[target_col]).copy()
    if clean_df.empty:
        raise ValueError("No labelled rows remain after dropping missing targets.")

    # Phase B: canonical 35-category normalization & fail-closed validation.
    category_normalization: Optional[Dict[str, Any]] = None
    requires_category = is_rule_generated_target(target_col) or is_punjab_scenario_columns(clean_df.columns)
    if requires_category and "business_category" not in clean_df.columns:
        raise ValueError("business_category is required for feasibility training.")
    if "business_category" in clean_df.columns or "category_id" in clean_df.columns:
        clean_df, category_normalization = normalize_category_columns(
            clean_df,
            category_col="business_category",
            category_id_col="category_id",
            allow_legacy_aliases=True,
            inplace=True,
        )

    # Phase E: resolve locality split group column BEFORE selecting governed features.
    active_group_col = resolve_group_column(
        clean_df,
        requested_group_col=group_column,
        validation_strategy=validation_strategy,
    )

    y = clean_df[target_col].reset_index(drop=True)
    groups_series = clean_df[active_group_col].reset_index(drop=True) if active_group_col else None

    # Phase E: locality-aware holdout + CV splitting (or audited fallback when no group column).
    # Split BEFORE computing feature statistics so holdout rows can never influence
    # zero-variance detection, cardinality ratios, or the class vocabulary.
    split_placeholder = pd.DataFrame(
        {"__split_placeholder__": np.zeros(len(clean_df), dtype=np.uint8)}
    )
    split_plan = build_locality_aware_splits(
        split_placeholder,
        y,
        problem_type=problem_type,
        groups_series=groups_series,
        group_col=active_group_col,
        validation_strategy=validation_strategy,
        cv_folds=cv_folds,
        test_size=test_size,
        random_seed=TRAINING_RANDOM_SEED,
    )
    train_idx = split_plan["train_idx"]
    test_idx = split_plan["test_idx"]
    cv_splits = split_plan["cv_splits"]
    actual_validation_strategy = split_plan["validation_strategy"]
    split_metadata = split_plan["metadata"]

    train_partition = clean_df.iloc[train_idx]

    # Detect zero-variance constant columns on the development/training partition
    # only (holdout values are never inspected for feature selection).
    constant_cols = [
        str(col)
        for col in clean_df.columns
        if str(col) not in {target_col, active_group_col}
        and train_partition[col].nunique(dropna=True) <= 1
    ]

    # Phase D: build authoritative governed feature schema + fail-closed leakage assertion.
    feature_schema = build_feature_schema(
        target_col=target_col,
        available_columns=[str(c) for c in clean_df.columns],
        constant_columns=constant_cols,
        row_count=len(train_partition),
    )
    governed_feature_cols = [
        str(col)
        for col in feature_schema["feature_columns"]
        if str(col) != str(active_group_col or "")
    ]
    if not governed_feature_cols:
        raise ValueError(
            "No eligible predictive features remain after applying feature & leakage governance "
            f"for target '{target_col}'."
        )

    assert_no_target_leakage(target_col, governed_feature_cols)

    governed_schema_effective = dict(feature_schema)
    governed_schema_effective["feature_columns"] = governed_feature_cols

    feature_selection_report = build_feature_selection_report(
        governed_schema_effective,
        group_column_used_for_split=active_group_col,
        category_normalization=category_normalization,
    )

    X = prepare_feature_frame(clean_df, governed_schema_effective, downcast=True)
    X = X.reset_index(drop=True)
    X_train = X.iloc[train_idx].reset_index(drop=True)
    X_test = X.iloc[test_idx].reset_index(drop=True)
    y_train = y.iloc[train_idx].reset_index(drop=True)
    y_test = y.iloc[test_idx].reset_index(drop=True)

    unique_classes: Optional[List[str]] = None
    if problem_type == "classification":
        # Class vocabulary is derived from the training partition only; labels
        # that exist exclusively in holdout remain unseen during evaluation.
        unique_classes = sorted([str(value) for value in y_train.unique()])
        if len(unique_classes) < 2:
            raise ValueError(
                "Classification requires at least two target classes in the training partition."
            )
        holdout_unseen_classes = sorted(
            {str(value) for value in y_test.unique()} - set(unique_classes)
        )
        imbalance = {
            "handled": True,
            "strategy": (
                "locality_grouped_stratified_split_plus_balanced_class_weights_or_xgboost_scale_pos_weight"
                if active_group_col
                else "stratified_split_and_stratified_cv_plus_balanced_class_weights_or_xgboost_scale_pos_weight"
            ),
            "class_counts": {str(key): int(value) for key, value in y_train.value_counts().items()},
            "holdout_unseen_classes": holdout_unseen_classes,
        }
    else:
        imbalance = {"handled": False, "strategy": "not_applicable_to_regression", "class_counts": {}}
    holdout_categories = (
        clean_df["business_category"].iloc[test_idx].astype(str).tolist()
        if "business_category" in clean_df.columns
        else None
    )

    candidates = get_candidate_models(problem_type, candidate_algorithms)
    if not candidates:
        raise ValueError(f"No valid candidate algorithms selected for problem type '{problem_type}'.")

    leaderboard: List[Dict[str, Any]] = []
    trained_candidates: Dict[str, Dict[str, Any]] = {}
    total_candidates = len(candidates)

    for idx, alg_key in enumerate(candidates):
        spec = candidate_spec(problem_type, alg_key) or {}
        model_factory = spec["factory"]
        if progress_callback:
            progress = round(((idx + 0.1) / total_candidates) * 100, 1)
            progress_callback(progress, f"Training candidate {idx + 1}/{total_candidates}: {spec.get('name', alg_key)}")

        fold_metric_rows: List[Dict[str, Any]] = []
        primary = "f1" if problem_type == "classification" else "r2"
        for train_f_idx, val_f_idx in cv_splits:
            X_cv_train = X_train.iloc[train_f_idx]
            X_cv_val = X_train.iloc[val_f_idx]
            y_cv_train = y_train.iloc[train_f_idx]
            y_cv_val = y_train.iloc[val_f_idx]

            # Preprocessor fitted inside each CV training fold only.
            fold_preprocessor, _, _ = build_preprocessor(X_cv_train, target_col="")
            X_cv_train_trans = fold_preprocessor.fit_transform(X_cv_train)
            X_cv_val_trans = fold_preprocessor.transform(X_cv_val)

            fold_model = model_factory()
            fold_classes: Optional[List[str]] = None
            if problem_type == "classification":
                # Fold-local class vocabulary: a CV training fold may legitimately
                # miss a global class, which must not shift encoded label indices.
                fold_classes = sorted({str(value) for value in y_cv_train.unique()})
            _fit_model(fold_model, X_cv_train_trans, y_cv_train, spec, fold_classes)
            val_preds = fold_model.predict(X_cv_val_trans)
            if spec.get("needs_label_encoding") and fold_classes:
                val_preds = np.asarray(
                    [fold_classes[int(value)] for value in np.asarray(val_preds).astype(int)],
                    dtype=object,
                )
            val_probs = (
                fold_model.predict_proba(X_cv_val_trans)
                if problem_type == "classification" and hasattr(fold_model, "predict_proba")
                else None
            )
            if problem_type == "classification" and val_probs is not None:
                prob_classes = (
                    fold_classes
                    if spec.get("needs_label_encoding")
                    else [str(label) for label in getattr(fold_model, "classes_", fold_classes or [])]
                )
                val_probs = _align_probabilities_to_labels(
                    val_probs, prob_classes, unique_classes
                )

            if problem_type == "classification":
                fold_metrics = evaluate_classification(y_cv_val, val_preds, val_probs, labels=unique_classes)
            else:
                fold_metrics = evaluate_regression(y_cv_val, val_preds)
            fold_metric_rows.append(fold_metrics)

        aggregated = _aggregate_fold_metrics(fold_metric_rows)
        cv_mean = float(aggregated[primary]["mean"])
        cv_std = float(aggregated[primary]["std"])

        cv_payload = {
            "strategy": actual_validation_strategy,
            "locality_aware": split_plan["locality_aware"],
            "cv_folds": cv_folds,
            "cv_splitter": split_metadata.get("cv_splitter"),
            "holdout_splitter": split_metadata.get("holdout_splitter"),
            "primary_metric": primary,
            "mean_cv_score": round(cv_mean, 4),
            "std_cv_score": round(cv_std, 4),
            "std_cv_score_ddof": 0,
            "fold_metrics": fold_metric_rows,
            "aggregated_metrics": aggregated,
            "split_metadata": split_metadata,
            "shuffle_seed": TRAINING_RANDOM_SEED,
        }
        trained_candidates[alg_key] = {
            "spec": spec,
            "cv_metrics": cv_payload,
            "cv_score": round(cv_mean, 4),
            "cv_std": round(cv_std, 4),
        }

        leaderboard.append({
            "algorithm_key": alg_key,
            "name": spec.get("name", alg_key),
            "description": spec.get("description", ""),
            "rank_score": round(cv_mean, 4),
            "cv_score": round(cv_mean, 4),
            "cv_std": round(cv_std, 4),
            "holdout_score": None,
            "selection_basis": "cv_score_mean; holdout reserved for the selected candidate",
            "primary_metric": primary,
            "test_metrics": None,
            "cv_metrics": cv_payload,
            "category_breakdown": {},
            "hyperparameters": spec.get("params", {}),
            "model_parameters": {},
            "library": spec.get("library", "scikit-learn"),
            "library_version": spec.get("library_version"),
            "training_strategy": spec.get("training_strategy", "in_memory_full_matrix"),
            "global_importances": [],
            "training_mode": training_mode,
        })

    # Rank and select strictly by Cross-Validation score (tie-broken by lower CV std).
    leaderboard.sort(key=lambda item: (item["cv_score"], -item["cv_std"]), reverse=True)
    best_key = leaderboard[0]["algorithm_key"]
    best_candidate = trained_candidates[best_key]

    # The untouched holdout is evaluated exactly once, after CV-only candidate selection.
    best_spec = best_candidate["spec"]
    preprocessor, num_cols, cat_cols = build_preprocessor(X_train, target_col="")
    X_train_trans = preprocessor.fit_transform(X_train)
    X_test_trans = preprocessor.transform(X_test)
    feature_names = get_transformed_feature_names(preprocessor, num_cols, cat_cols)
    best_model = best_spec["factory"]()
    _fit_model(best_model, X_train_trans, y_train, best_spec, unique_classes)
    test_preds = best_model.predict(X_test_trans)
    if best_spec.get("needs_label_encoding") and unique_classes:
        test_preds = np.asarray(
            [unique_classes[int(value)] for value in np.asarray(test_preds).astype(int)],
            dtype=object,
        )
    test_probs = (
        best_model.predict_proba(X_test_trans)
        if problem_type == "classification" and hasattr(best_model, "predict_proba")
        else None
    )
    if problem_type == "classification" and test_probs is not None:
        holdout_prob_classes = (
            unique_classes
            if best_spec.get("needs_label_encoding")
            else [str(label) for label in getattr(best_model, "classes_", unique_classes or [])]
        )
        test_probs = _align_probabilities_to_labels(
            test_probs, holdout_prob_classes, unique_classes
        )
    if problem_type == "classification":
        test_metrics = evaluate_classification(y_test, test_preds, test_probs, labels=unique_classes)
        holdout_primary_score = float(test_metrics["f1"])
    else:
        test_metrics = evaluate_regression(y_test, test_preds)
        holdout_primary_score = float(test_metrics["r2"])
    category_breakdown = (
        evaluate_by_category(y_test.tolist(), test_preds.tolist(), holdout_categories, problem_type)
        if holdout_categories is not None
        else {}
    )
    # Feature importance is derived from the training partition, never the holdout.
    importances = compute_global_feature_importances(best_model, feature_names, X_train_trans, y_train)
    serving_model = (
        _DecodedClassifier(best_model, unique_classes)
        if best_spec.get("needs_label_encoding") and unique_classes
        else best_model
    )
    full_pipeline = Pipeline([("preprocessor", preprocessor), ("model", serving_model)])
    best_candidate.update({
        "pipeline": full_pipeline,
        "model": best_model,
        "model_parameters": _extract_model_parameters(best_model),
        "metrics": test_metrics,
        "category_breakdown": category_breakdown,
        "importances": importances,
        "holdout_score": round(holdout_primary_score, 4),
        "feature_names": feature_names,
    })
    leaderboard[0].update({
        "holdout_score": round(holdout_primary_score, 4),
        "test_metrics": test_metrics,
        "category_breakdown": category_breakdown,
        "model_parameters": best_candidate["model_parameters"],
        "global_importances": importances[:15],
    })

    model_id = str(uuid.uuid4())
    created_at = datetime.datetime.now(datetime.timezone.utc).isoformat()
    artifact_version = (
        f"{best_key}-v2.0-{created_at.replace(':', '').replace('-', '')}-{model_id[:8]}"
    )
    output_dir = Path(artifacts_dir) if artifacts_dir is not None else ARTIFACTS_DIR
    output_dir.mkdir(parents=True, exist_ok=True)
    artifact_path = output_dir / f"model_{best_key}_{model_id[:8]}.joblib"
    comparison_path = output_dir / f"comparison_{model_id[:8]}.json"

    feature_columns = [str(column) for column in X_train.columns]
    provenance = dict(training_provenance or {})
    resolved_data_source = (
        dataset_info.get("data_source")
        or provenance.get("data_source")
        or "uploaded_unverified"
    )
    provenance.update({
        "data_source": resolved_data_source,
        "dataset_is_sample": bool(dataset_info.get("is_sample", False)),
        "dataset_fingerprint": dataset_fingerprint,
        "dataset_fingerprint_source": "raw_file_bytes" if dataset_fingerprint_verified else "caller_provided",
        "dataset_fingerprint_verified": dataset_fingerprint_verified,
        "dataset_ref": dataset_ref,
        "provenance_status": dataset_info.get("provenance_status", "unverified"),
        "dataset_production_verified": dataset_production_verified,
        "problem_type": problem_type,
        "target_col": target_col,
        "random_seed": TRAINING_RANDOM_SEED,
        "category_registry_version": EXPECTED_REGISTRY_VERSION,
        "feature_policy_version": FEATURE_POLICY_VERSION,
        "feature_contract_version": FEATURE_CONTRACT_VERSION,
        "target_definition_version": GOVERNANCE_VERSION,
    })

    dataset_eligibility = build_dataset_eligibility_report(
        dataset_info=dataset_info,
        target_col=target_col,
    )

    training_execution_strategy = (
        "in_memory_locality_sampled"
        if (dataset_manifest or {}).get("sampling_applied")
        else "in_memory_full_dataset"
    )
    evaluation_protocol = {
        "evaluation_strategy": actual_validation_strategy,
        "cv_metrics_available": True,
        "cv_folds": cv_folds,
        "cv_splitter": split_metadata.get("cv_splitter"),
        "holdout_splitter": split_metadata.get("holdout_splitter"),
        "holdout_test_size": test_size,
        "holdout_evaluated_once": True,
        "selection_basis": "cv_score_mean",
        "selection_metric": "f1" if problem_type == "classification" else "r2",
        "locality_aware": split_plan["locality_aware"],
        "training_execution_strategy": training_execution_strategy,
        "materialized_in_memory": True,
        "random_seed": TRAINING_RANDOM_SEED,
    }

    comparison_report = {
        "report_version": "v2.1-reconciled",
        "generated_at": created_at,
        "training_job_model_id": model_id,
        "problem_type": problem_type,
        "target_col": target_col,
        "dataset_fingerprint": dataset_fingerprint,
        "dataset_ref": dataset_ref,
        "dataset_info": dataset_info,
        "dataset_manifest": dataset_manifest,
        "training_provenance": provenance,
        "evaluation_protocol": evaluation_protocol,
        "cv_metrics_available": True,
        "category_registry_version": EXPECTED_REGISTRY_VERSION,
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "feature_policy_version": FEATURE_POLICY_VERSION,
        "target_definition_version": GOVERNANCE_VERSION,
        "feature_selection_report": feature_selection_report,
        "target_eligibility": target_eligibility,
        "dataset_eligibility": dataset_eligibility,
        "candidate_count": len(leaderboard),
        "expected_candidate_count": 8,
        "completed_candidates": [row["algorithm_key"] for row in leaderboard],
        "candidate_catalog": candidate_catalog(problem_type),
        "ineligible_candidates": {
            key: spec for key, spec in INELIGIBLE_CANDIDATES.items()
            if spec["problem_type"] in {problem_type, "both"}
        },
        "xgboost": {
            "available": XGBOOST_AVAILABLE,
            "version": XGBOOST_VERSION,
            "classification_key": "xgboost",
            "regression_key": "xgboost_regressor",
        },
        "validation": {
            "strategy": actual_validation_strategy,
            "evaluation_strategy": actual_validation_strategy,
            "training_execution_strategy": training_execution_strategy,
            "materialized_in_memory": True,
            "locality_aware": split_plan["locality_aware"],
            "cv_metrics_available": True,
            "cv_splitter": split_metadata.get("cv_splitter"),
            "holdout_splitter": split_metadata.get("holdout_splitter"),
            "holdout_evaluated_once": True,
            "split_metadata": split_metadata,
            "cv_folds": cv_folds,
            "holdout_test_size": test_size,
            "random_seed": TRAINING_RANDOM_SEED,
            "imbalance_handling": imbalance,
            "fold_local_preprocessing": True,
            "missing_indicators": True,
        },
        "sample_split": {
            "train_size": int(len(X_train)),
            "test_size": int(len(X_test)),
            "total_records": int(len(clean_df)),
        },
        "results": leaderboard,
        "best_model": {
            "algorithm_key": best_key,
            "name": best_candidate["spec"].get("name", best_key),
            "selection_metric": "f1" if problem_type == "classification" else "r2",
            "selection_cv_score": best_candidate["cv_score"],
            "selection_cv_std": best_candidate["cv_std"],
            "final_holdout_score": best_candidate["holdout_score"],
            "selection_score": best_candidate["cv_score"],
            "selection_basis": "cv_score_mean (holdout evaluated once after CV selection)",
        },
        "label_approval": {
            "oi6_status": label_approval_status,
            "training_mode": training_mode,
            "approved_for_production": approved_for_production,
            "dataset_production_verified": dataset_production_verified,
            "production_eligibility_basis": (
                "live OI-6 approval plus verified non-synthetic outcome dataset"
                if approved_for_production
                else "experimental sandbox; no verified outcome dataset or incomplete approval"
            ),
            "reasons": [] if oi6["approved"] else oi6["reasons"],
        },
        "disclaimer": SCORING_CONFIG["limited_data_disclaimer"],
    }
    atomic_write_text(
        comparison_path, json.dumps(comparison_report, indent=2)
    )

    artifact_bundle = {
        "artifact_version": artifact_version,
        "artifact_schema_version": ARTIFACT_SCHEMA_VERSION,
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "feature_policy_version": FEATURE_POLICY_VERSION,
        "feature_contract_version": FEATURE_CONTRACT_VERSION,
        "category_registry_version": EXPECTED_REGISTRY_VERSION,
        "target_definition_version": GOVERNANCE_VERSION,
        "created_at": created_at,
        "model_id": model_id,
        "algorithm_key": best_key,
        "name": best_candidate["spec"].get("name", best_key),
        "problem_type": problem_type,
        "target_col": target_col,
        "feature_columns": feature_columns,
        "feature_names": best_candidate["feature_names"],
        "raw_numeric_cols": num_cols,
        "raw_categorical_cols": cat_cols,
        "feature_selection_report": feature_selection_report,
        "pipeline": best_candidate["pipeline"],
        "model_parameters": best_candidate["model_parameters"],
        "global_importances": best_candidate["importances"],
        "metrics": best_candidate["metrics"],
        "cv_metrics": best_candidate["cv_metrics"],
        "evaluation_protocol": evaluation_protocol,
        "materialized_in_memory": True,
        "training_execution_strategy": training_execution_strategy,
        "category_breakdown": best_candidate["category_breakdown"],
        "class_labels": unique_classes,
        "dataset_fingerprint": dataset_fingerprint,
        "dataset_ref": dataset_ref,
        "dataset_manifest": dataset_manifest,
        "target_eligibility": target_eligibility,
        "label_approval_status": label_approval_status,
        "label_approval_snapshot": policy_decision,
        "training_mode": training_mode,
        "approved_for_production": approved_for_production,
        "dataset_production_verified": dataset_production_verified,
        "production_eligibility_basis": (
            "live OI-6 approval plus verified non-synthetic outcome dataset"
            if approved_for_production
            else "experimental sandbox; no verified outcome dataset or incomplete approval"
        ),
        "training_provenance": provenance,
        "comparison_report_path": str(comparison_path),
        "comparison_report": comparison_report,
        "risk_threshold_version": SCORING_CONFIG["version"],
        "risk_thresholds": dict(SCORING_CONFIG),
        "disclaimer": SCORING_CONFIG["limited_data_disclaimer"],
        "library_versions": {
            "python": platform.python_version(),
            "scikit_learn": sklearn.__version__,
            "xgboost": XGBOOST_VERSION,
            "pandas": pd.__version__,
            "numpy": np.__version__,
            "joblib": joblib.__version__,
        },
    }
    live_policy = load_label_policy()
    live_oi6 = live_policy["oi6_validation"]
    if (
        oi6.get("approved") != live_oi6.get("approved")
        or oi6.get("approved_by") != live_oi6.get("approved_by")
        or oi6.get("approved_at") != live_oi6.get("approved_at")
        or oi6.get("evidence_reference") != live_oi6.get("evidence_reference")
    ):
        raise ValueError("OI-6 approval changed during training; artifact promotion aborted.")

    artifact_bundle["artifact_manifest_path"] = str(Path(str(artifact_path) + ".manifest.json"))
    _atomic_joblib_dump(artifact_bundle, artifact_path)
    write_artifact_manifest(artifact_path, artifact_bundle)

    if progress_callback:
        progress_callback(100.0, f"Completed. Best model: {best_candidate['spec'].get('name', best_key)}")

    return {
        "best_model_id": model_id,
        "artifact_version": artifact_version,
        "best_algorithm": best_key,
        "best_model_name": best_candidate["spec"].get("name", best_key),
        "artifact_path": str(artifact_path),
        "artifact_manifest_path": artifact_bundle["artifact_manifest_path"],
        "comparison_report_path": str(comparison_path),
        "feature_columns": feature_columns,
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "feature_policy_version": FEATURE_POLICY_VERSION,
        "category_registry_version": EXPECTED_REGISTRY_VERSION,
        "feature_names": best_candidate["feature_names"],
        "feature_selection_report": feature_selection_report,
        "global_importances": best_candidate["importances"],
        "test_metrics": best_candidate["metrics"],
        "cv_metrics": best_candidate["cv_metrics"],
        "evaluation_protocol": evaluation_protocol,
        "training_execution_strategy": training_execution_strategy,
        "materialized_in_memory": True,
        "cv_metrics_available": True,
        "category_breakdown": best_candidate["category_breakdown"],
        "leaderboard": leaderboard,
        "comparison_report": comparison_report,
        "dataset_fingerprint": dataset_fingerprint,
        "dataset_manifest": dataset_manifest,
        "dataset_eligibility": dataset_eligibility,
        "target_eligibility": target_eligibility,
        "label_approval_status": label_approval_status,
        "training_mode": training_mode,
        "approved_for_production": approved_for_production,
        "dataset_production_verified": dataset_production_verified,
        "dataset_fingerprint_verified": dataset_fingerprint_verified,
        "training_provenance": provenance,
        "sample_split": {
            "train_size": int(len(X_train)),
            "test_size": int(len(X_test)),
            "total_records": int(len(clean_df)),
        },
    }


class _BoundedFrameSample:
    """Deterministic bounded-memory priority sample of a pandas feature frame.

    Rows are retained by the smallest stable 64-bit hash of their global row
    index, so the sample is independent of batching order and bounded by
    ``capacity`` rows regardless of dataset size.
    """

    def __init__(self, capacity: int, seed: int):
        self.capacity = max(0, int(capacity))
        self.seed = int(seed)
        self.keys = np.empty(0, dtype=np.uint64)
        self.indices = np.empty(0, dtype=np.uint64)
        self.frame: Optional[pd.DataFrame] = None
        self.seen = 0

    @property
    def truncated(self) -> bool:
        return self.seen > self.capacity

    def update(self, global_indices: np.ndarray, frame: pd.DataFrame) -> None:
        n = int(len(frame))
        if n == 0:
            return
        self.seen += n
        if self.capacity <= 0:
            return
        new_indices = np.asarray(global_indices, dtype=np.uint64)
        new_keys = _splitmix64(new_indices, self.seed)
        if self.frame is not None:
            keys = np.concatenate([self.keys, new_keys])
            indices = np.concatenate([self.indices, new_indices])
            combined = pd.concat([self.frame, frame], ignore_index=True)
        else:
            keys = new_keys
            indices = new_indices
            combined = frame.reset_index(drop=True)
        if len(keys) > self.capacity:
            order = np.lexsort((indices, keys))[: self.capacity]
            keys = keys[order]
            indices = indices[order]
            combined = combined.iloc[order].reset_index(drop=True)
        self.keys = keys
        self.indices = indices
        self.frame = combined

    def sample_frame(self) -> Optional[pd.DataFrame]:
        if self.frame is None or len(self.frame) == 0:
            return None
        order = np.lexsort((self.indices, self.keys))
        return self.frame.iloc[order].reset_index(drop=True)

    def metadata(self) -> Dict[str, Any]:
        return {
            "capacity": self.capacity,
            "seen": self.seen,
            "retained": int(len(self.frame)) if self.frame is not None else 0,
            "truncated": self.truncated,
        }


def _is_holdout_locality_hash(
    locality: str,
    *,
    test_size: float,
    seed: int = TRAINING_RANDOM_SEED,
) -> bool:
    """Deterministic locality-level holdout assignment independent of row order."""
    digest = hashlib.blake2b(
        f"{seed}:{locality}".encode("utf-8"), digest_size=4
    ).digest()
    bucket = int.from_bytes(digest, "big") / float(2**32)
    return bucket < test_size


def train_incremental_from_parquet(
    parquet_dir: Path | str,
    target_col: str,
    problem_type: str,
    *,
    group_column: str = "locality_id",
    batch_size: int = 10_000,
    test_size: float = 0.2,
    artifacts_dir: Optional[Any] = None,
    dataset_info: Optional[Dict[str, Any]] = None,
    dataset_ref: Optional[str] = None,
    training_provenance: Optional[Dict[str, Any]] = None,
    dataset_manifest: Optional[Dict[str, Any]] = None,
    preprocessing_sample_size: int = 20_000,
    evaluation_reservoir_size: int = 20_000,
) -> Dict[str, Any]:
    """Out-of-core incremental training over a partitioned Parquet directory.

    Streams partitions multiple times without concatenating the dataset in RAM:

    * Pass 0 verifies manifest/checksum/partition integrity, validates the target,
      category registry, and group column fail-closed, and gathers bounded schema
      statistics and dev-only class/locality vocabularies.
    * Pass 1 fits the preprocessing pipeline once on a deterministic bounded sample
      drawn from the dev partition across all batches (never holdout rows).
    * Pass 2 streams dev rows through ``partial_fit`` for SGD models.
    * Pass 3 streams the disjoint holdout partition through bounded-memory metric
      evaluators. No cross-validation is performed on this path, so artifacts
      truthfully record ``cv_metrics=None`` and ``cv_metrics_available=False``.
    """
    import pyarrow as pa
    import pyarrow.parquet as pq
    import tracemalloc
    from sklearn.linear_model import SGDClassifier, SGDRegressor
    from datasets.scalable_loader import (
        _validate_group_values,
        verify_parquet_partitions,
    )

    if problem_type not in {"classification", "regression"}:
        raise ValueError("problem_type must be 'classification' or 'regression'.")
    if target_col in REJECTED_COLUMNS:
        raise ValueError(
            f"Target column '{target_col}' is forbidden: {REJECTED_COLUMNS[target_col]}"
        )
    if not 0 < test_size < 1:
        raise ValueError("test_size must be between 0 and 1.")
    if batch_size < 1:
        raise ValueError("batch_size must be >= 1.")
    if preprocessing_sample_size < 1:
        raise ValueError("preprocessing_sample_size must be >= 1.")
    if evaluation_reservoir_size < 1:
        raise ValueError("evaluation_reservoir_size must be >= 1.")
    if not group_column or not str(group_column).strip():
        raise ValueError(
            "Out-of-core training requires an explicit locality group column; refusing ungrouped holdout."
        )
    group_col = str(group_column).strip()

    policy_decision = load_label_policy()
    oi6 = policy_decision["oi6_validation"]
    dataset_info = dict(dataset_info or {})
    target_eligibility = evaluate_target_eligibility(target_col, dataset_info)

    part_files, verified_staging_manifest = verify_parquet_partitions(parquet_dir)
    header_columns = [
        str(name) for name in pq.ParquetFile(part_files[0]).schema.names
    ]
    detected_schema = detect_dataset_schema(header_columns)
    if detected_schema == f"{SCHEMA_VERSION}-partial":
        missing_required = [
            column for column in RAW_COLUMNS if column not in header_columns
        ]
        raise ValueError(
            f"Parquet dataset exposes a partial {SCHEMA_VERSION} schema; out-of-core "
            f"training fails closed. Missing required columns: {missing_required}."
        )
    if target_col not in header_columns:
        raise ValueError(f"Target column '{target_col}' not found in Parquet partitions.")
    if group_col not in header_columns:
        raise ValueError(
            f"Requested group_column '{group_col}' is not present in Parquet partitions; "
            "out-of-core locality-aware training fails closed."
        )
    if is_punjab_scenario_columns(header_columns) and not target_eligibility["registered"]:
        raise ValueError(
            f"Target column '{target_col}' is not registered in the governed target registry "
            f"({GOVERNANCE_VERSION}) for punjab-scenario-v1 datasets."
        )

    requires_category = is_rule_generated_target(target_col) or is_punjab_scenario_columns(
        header_columns
    )
    has_business_category = "business_category" in header_columns
    has_category_columns = (
        has_business_category or "category_id" in header_columns
    )
    if requires_category and not has_business_category:
        raise ValueError("business_category is required for feasibility training.")
    if has_category_columns and not has_business_category:
        raise ValueError(
            "business_category is required and must match the 35-category Punjab registry."
        )

    # Fingerprint the exact staged partitions, or reuse the verified staging
    # manifest's source fingerprint when manifest/checksum integrity was verified.
    file_hasher = hashlib.sha256()
    for part in part_files:
        file_hasher.update(part.name.encode("utf-8"))
        file_hasher.update(compute_dataset_fingerprint(part).encode("utf-8"))
    computed_partition_fingerprint = file_hasher.hexdigest()
    staging_manifest = (
        verified_staging_manifest if isinstance(verified_staging_manifest, dict) else None
    )
    manifest_fingerprint = (
        str(staging_manifest.get("dataset_fingerprint") or "").strip()
        if staging_manifest is not None
        else ""
    )
    if (
        staging_manifest is not None
        and isinstance(dataset_manifest, dict)
        and dataset_manifest.get("dataset_fingerprint")
        and manifest_fingerprint
        and str(dataset_manifest["dataset_fingerprint"]) != manifest_fingerprint
    ):
        raise ValueError(
            "Provided dataset_manifest fingerprint does not match the verified Parquet "
            "staging manifest; refusing to train on inconsistent provenance."
        )
    if (
        staging_manifest is None
        and isinstance(dataset_manifest, dict)
        and dataset_manifest.get("dataset_fingerprint")
        and str(dataset_manifest["dataset_fingerprint"])
        != computed_partition_fingerprint
    ):
        raise ValueError(
            "Provided dataset_manifest fingerprint does not match the computed Parquet "
            "partition fingerprint for an unmanifested directory; refusing to train on "
            "unverified provenance."
        )
    dataset_fingerprint = manifest_fingerprint or computed_partition_fingerprint
    dataset_manifest_resolved = dict(dataset_manifest or {})
    if staging_manifest is not None:
        dataset_manifest_resolved.update(staging_manifest)
    dataset_manifest_resolved["dataset_fingerprint"] = dataset_fingerprint
    dataset_manifest_resolved = dataset_manifest_resolved or None
    fingerprint_from_verified_manifest = bool(
        staging_manifest is not None
        and manifest_fingerprint
        and staging_manifest.get("partition_checksums")
    )
    staging_validation_summary = (
        staging_manifest.get("validation_summary")
        if isinstance(staging_manifest, dict)
        and isinstance(staging_manifest.get("validation_summary"), dict)
        else None
    )
    manifest_detected_schema = (
        str(staging_manifest.get("detected_schema") or "")
        if staging_manifest is not None
        else ""
    )
    effective_detected_schema = detected_schema
    if staging_manifest is not None:
        manifest_target = staging_manifest.get("target_col")
        if manifest_target is not None and str(manifest_target) != target_col:
            raise ValueError(
                f"Parquet staging manifest target_col '{manifest_target}' does not "
                f"match requested target '{target_col}'."
            )
        manifest_group = staging_manifest.get("group_column")
        if "group_column" in staging_manifest and manifest_group != group_col:
            raise ValueError(
                f"Parquet staging manifest group_column '{manifest_group}' does not "
                f"match requested group_column '{group_col}'."
            )
        if manifest_detected_schema == SCHEMA_VERSION:
            if detected_schema != SCHEMA_VERSION:
                # Staged payloads prune provenance markers; trust the verified
                # staging manifest's schema only after its validation summary is checked.
                effective_detected_schema = SCHEMA_VERSION
            if not staging_manifest.get("schema_adapted_from"):
                if (
                    not isinstance(staging_validation_summary, dict)
                    or staging_validation_summary.get("valid") is not True
                    or staging_manifest.get("contract_validation_performed") is not True
                ):
                    raise ValueError(
                        f"Staged {SCHEMA_VERSION} Parquet manifest lacks a successful "
                        "contract validation_summary; refusing out-of-core training on "
                        "unvalidated data."
                    )
    dataset_info["dataset_fingerprint_verified"] = bool(
        dataset_info.get("dataset_fingerprint_verified") is True
        and fingerprint_from_verified_manifest
    )
    target_eligibility = evaluate_target_eligibility(target_col, dataset_info)

    def _canonicalize_categories(frame: pd.DataFrame) -> pd.DataFrame:
        if not has_category_columns:
            return frame
        normalized, _ = normalize_category_columns(
            frame,
            category_col="business_category",
            category_id_col="category_id",
            allow_legacy_aliases=True,
            inplace=False,
        )
        return normalized

    def _assign_holdout_mask(frame: pd.DataFrame) -> Tuple[pd.Series, pd.Series]:
        _validate_group_values(frame[group_col], group_col)
        groups_str = frame[group_col].astype(str).str.strip()
        is_hold = groups_str.map(
            lambda value: _is_holdout_locality_hash(
                str(value), test_size=test_size, seed=TRAINING_RANDOM_SEED
            )
        )
        return groups_str, is_hold

    t_start = time.perf_counter()
    tracemalloc.start()
    try:
        # ---------------- Pass 0: validation, schema stats, split vocabularies ----------------
        total_labelled_rows = 0
        dev_row_count = 0
        holdout_row_count = 0
        rows_skipped_missing_target = 0
        dev_localities: set[str] = set()
        holdout_localities: set[str] = set()
        dev_classes: set[str] = set()
        seen_first: Dict[str, Any] = {}
        varied_columns: set[str] = set()
        string_unique_sets: Dict[str, set[Any]] = {}
        unique_overflow: set[str] = set()
        UNIQUE_TRACK_CAP = 10_000
        evidence_classes: set[str] = set()
        verification_statuses: set[str] = set()
        categories_present: set[str] = set()
        category_row_counts: Dict[str, int] = {}
        category_ids_seen: set[str] = set()
        legacy_aliases_mapped: Dict[str, str] = {}
        partition_rows_processed: List[int] = []

        for part_path in part_files:
            pf = pq.ParquetFile(part_path)
            part_labelled = 0
            for batch in pf.iter_batches(batch_size=batch_size):
                raw_df = batch.to_pandas()
                if len(raw_df):
                    # Validate the split group on every row (including rows later
                    # dropped for a missing target) so null/empty localities can
                    # never silently bypass the holdout assignment.
                    _validate_group_values(raw_df[group_col], group_col)
                if detected_schema == SCHEMA_VERSION:
                    for provenance_col, allowed_values in (
                        ("evidence_class", ALLOWED_EVIDENCE_CLASSES),
                        ("verification_status", ALLOWED_VERIFICATION_STATUSES),
                        ("locality_size_class", ALLOWED_LOCALITY_SIZE_CLASSES),
                    ):
                        if provenance_col not in raw_df.columns:
                            raise ValueError(
                                f"Required {SCHEMA_VERSION} column '{provenance_col}' is missing "
                                "from an out-of-core Parquet partition."
                            )
                        col_series = raw_df[provenance_col]
                        if col_series.isna().any():
                            raise ValueError(
                                f"Required column '{provenance_col}' contains "
                                f"{int(col_series.isna().sum())} null value(s); "
                                "out-of-core contract governance fails closed."
                            )
                        observed = set(col_series.astype(str).unique().tolist())
                        invalid = sorted(observed - set(allowed_values))
                        if invalid:
                            raise ValueError(
                                f"Column '{provenance_col}' contains invalid value(s) "
                                f"{invalid}; allowed={sorted(allowed_values)}."
                            )
                if "evidence_class" in raw_df.columns:
                    evidence_classes.update(
                        raw_df["evidence_class"].dropna().astype(str).unique().tolist()
                    )
                if "verification_status" in raw_df.columns:
                    verification_statuses.update(
                        raw_df["verification_status"].dropna().astype(str).unique().tolist()
                    )
                missing_target = int(raw_df[target_col].isna().sum())
                rows_skipped_missing_target += missing_target
                bdf = raw_df.dropna(subset=[target_col])
                if bdf.empty:
                    continue
                groups_str, is_hold = _assign_holdout_mask(bdf)
                is_hold_np = is_hold.to_numpy(dtype=bool)
                dev_mask = ~is_hold_np
                dev_df = bdf.iloc[dev_mask]
                hold_df = bdf.iloc[is_hold_np]
                dev_row_count += int(len(dev_df))
                holdout_row_count += int(len(hold_df))
                total_labelled_rows += int(len(bdf))
                part_labelled += int(len(bdf))
                if len(dev_df):
                    dev_localities.update(
                        groups_str.to_numpy()[dev_mask].tolist()
                    )
                if len(hold_df):
                    holdout_localities.update(
                        groups_str.to_numpy()[is_hold_np].tolist()
                    )
                if problem_type == "classification":
                    # Dev-only class vocabulary: holdout-only labels must not leak
                    # into the model's classes or feature/preprocessor vocabulary.
                    if len(dev_df):
                        dev_classes.update(dev_df[target_col].astype(str).unique().tolist())
                else:
                    y_numeric = pd.to_numeric(bdf[target_col], errors="raise")
                    if not np.isfinite(y_numeric.to_numpy(dtype=float)).all():
                        raise ValueError("Regression target contains non-finite values.")

                if has_category_columns:
                    cat_cols_present = ["business_category"] + (
                        ["category_id"] if "category_id" in bdf.columns else []
                    )
                    canonical_cats, cat_report = normalize_category_columns(
                        bdf[cat_cols_present],
                        category_col="business_category",
                        category_id_col="category_id",
                        allow_legacy_aliases=True,
                        inplace=False,
                    )
                    category_ids_seen.update(cat_report["categories_observed"])
                    legacy_aliases_mapped.update(cat_report["legacy_aliases_mapped"])
                    vc = canonical_cats["business_category"].value_counts()
                    for name, count in vc.items():
                        key = str(name)
                        categories_present.add(key)
                        category_row_counts[key] = (
                            category_row_counts.get(key, 0) + int(count)
                        )

                # Bounded constant-column + string-cardinality tracking. Stats are
                # gathered from the dev partition only so holdout values can never
                # influence feature selection or encoding decisions.
                for column in dev_df.columns:
                    if column in {target_col, group_col}:
                        continue
                    series = dev_df[column]
                    non_null = series.dropna()
                    if len(non_null):
                        uniques = non_null.unique()
                        if column not in seen_first:
                            seen_first[column] = uniques[0]
                        if len(uniques) > 1 or uniques[0] != seen_first[column]:
                            varied_columns.add(column)
                        is_string_like = bool(
                            pd.api.types.is_object_dtype(series)
                            or pd.api.types.is_string_dtype(series)
                        )
                        if is_string_like and column not in unique_overflow:
                            tracker = string_unique_sets.setdefault(column, set())
                            tracker.update(uniques.tolist())
                            if len(tracker) > UNIQUE_TRACK_CAP:
                                string_unique_sets.pop(column, None)
                                unique_overflow.add(column)
            partition_rows_processed.append(part_labelled)

        if not dev_localities or not holdout_localities:
            raise ValueError(
                "Insufficient locality groups to form disjoint dev/holdout partitions "
                f"for '{group_col}'; dev_localities={len(dev_localities)}, "
                f"holdout_localities={len(holdout_localities)}."
            )
        overlap_locality_count = len(dev_localities & holdout_localities)
        if overlap_locality_count:
            raise ValueError(
                "Locality group leakage detected between dev and holdout partitions: "
                f"{overlap_locality_count} overlapping group(s)."
            )
        if dev_row_count <= 0 or holdout_row_count <= 0:
            raise ValueError(
                "Insufficient labelled rows in dev/holdout partitions for out-of-core training."
            )
        if problem_type == "classification":
            unique_classes: Optional[List[str]] = sorted(dev_classes)
            if len(unique_classes) < 2:
                raise ValueError(
                    "Dev partition requires at least two target classes for classification."
                )
        else:
            unique_classes = None

        constant_columns = sorted(
            column
            for column in header_columns
            if column not in {target_col, group_col} and column not in varied_columns
        )
        unique_counts: Dict[str, int] = {}
        for column in header_columns:
            if column in unique_overflow:
                # Conservative fail-closed count: treat overflowed string columns
                # as high-cardinality so they are never one-hot encoded.
                unique_counts[column] = int(dev_row_count)
            elif column in string_unique_sets:
                unique_counts[column] = int(len(string_unique_sets[column]))
            elif column in varied_columns:
                unique_counts[column] = 2
            elif column in seen_first:
                unique_counts[column] = 1
            else:
                unique_counts[column] = 0

        category_normalization: Optional[Dict[str, Any]] = None
        if has_category_columns:
            category_normalization = {
                "registry_version": EXPECTED_REGISTRY_VERSION,
                "categories_observed": sorted(category_ids_seen),
                "category_count_observed": len(category_ids_seen),
                "category_row_counts": {
                    key: category_row_counts[key] for key in sorted(category_row_counts)
                },
                "legacy_aliases_mapped": dict(sorted(legacy_aliases_mapped.items())),
            }

        feature_schema = build_feature_schema(
            target_col=target_col,
            available_columns=header_columns,
            constant_columns=constant_columns,
            unique_counts=unique_counts,
            row_count=int(dev_row_count),
        )
        governed_feature_cols = [
            str(column)
            for column in feature_schema["feature_columns"]
            if str(column) != group_col
        ]
        if not governed_feature_cols:
            raise ValueError(
                "No eligible predictive features remain after applying feature & leakage governance "
                f"for target '{target_col}'."
            )
        assert_no_target_leakage(target_col, governed_feature_cols)
        governed_schema = dict(feature_schema)
        governed_schema["feature_columns"] = governed_feature_cols
        feature_selection_report = build_feature_selection_report(
            governed_schema,
            group_column_used_for_split=group_col,
            category_normalization=category_normalization,
        )

        dataset_report_summary = {
            "dataset_version": (
                SCHEMA_VERSION
                if effective_detected_schema == SCHEMA_VERSION
                else (
                    "custom-parquet"
                    if effective_detected_schema == "unknown"
                    else effective_detected_schema
                )
            ),
            "valid": bool(staging_validation_summary.get("valid"))
            if staging_validation_summary is not None
            else False,
            "contract_validation_performed": staging_validation_summary is not None,
            "total_records": int(total_labelled_rows),
            "total_columns": len(header_columns),
            "category_count": len(categories_present),
            "duplicate_rows": int(staging_validation_summary.get("duplicate_rows", 0))
            if staging_validation_summary is not None
            else 0,
            "provenance_summary": {
                "evidence_classes": sorted(evidence_classes),
                "verification_statuses": sorted(verification_statuses),
            },
            "warnings": (
                [f"{int(staging_validation_summary.get('warnings_count', 0))} staging validation warning(s)"]
                if staging_validation_summary is not None
                and int(staging_validation_summary.get("warnings_count", 0)) > 0
                else []
            ),
        }
        dataset_eligibility = build_dataset_eligibility_report(
            dataset_report=dataset_report_summary,
            dataset_info=dataset_info,
            target_col=target_col,
        )

        stream_columns = list(
            dict.fromkeys(
                [
                    *governed_feature_cols,
                    group_col,
                    target_col,
                    *[
                        column
                        for column in ("business_category", "category_id")
                        if column in header_columns
                    ],
                ]
            )
        )

        # ---------------- Pass 1: deterministic bounded dev-only preprocessing fit ----------------
        sample = _BoundedFrameSample(
            preprocessing_sample_size, TRAINING_RANDOM_SEED + 11
        )
        dev_sample_offset = 0
        for part_path in part_files:
            pf = pq.ParquetFile(part_path)
            for batch in pf.iter_batches(batch_size=batch_size, columns=stream_columns):
                bdf = batch.to_pandas().dropna(subset=[target_col])
                if bdf.empty:
                    continue
                _, is_hold = _assign_holdout_mask(bdf)
                dev_df = bdf.iloc[~is_hold.to_numpy(dtype=bool)]
                if dev_df.empty:
                    continue
                dev_df = _canonicalize_categories(dev_df)
                X_chunk = prepare_feature_frame(dev_df, governed_schema, downcast=True)
                indices = np.arange(
                    dev_sample_offset,
                    dev_sample_offset + len(X_chunk),
                    dtype=np.uint64,
                )
                dev_sample_offset += len(X_chunk)
                sample.update(indices, X_chunk)
        preprocessor_sample = sample.sample_frame()
        if preprocessor_sample is None or preprocessor_sample.empty:
            raise ValueError("No dev rows available to fit the preprocessing pipeline.")
        preprocessor, num_cols, cat_cols = build_preprocessor(
            preprocessor_sample, target_col=""
        )
        preprocessor.fit(preprocessor_sample)
        preprocessing_metadata = {
            "strategy": "deterministic_bounded_dev_reservoir",
            "fit_partition": "dev_only",
            "dev_rows_available": int(dev_row_count),
            "rows_used": int(len(preprocessor_sample)),
            "truncated": bool(dev_row_count > len(preprocessor_sample)),
            "random_seed": TRAINING_RANDOM_SEED + 11,
            "reservoir": sample.metadata(),
        }

        # ---------------- Pass 2: streaming dev partial_fit ----------------
        if problem_type == "classification":
            estimator: Any = SGDClassifier(
                loss="log_loss", random_state=TRAINING_RANDOM_SEED
            )
            alg_key = "sgd_classifier"
            classes_array = np.asarray(unique_classes or [], dtype=object)
        else:
            estimator = SGDRegressor(random_state=TRAINING_RANDOM_SEED)
            alg_key = "sgd_regressor"
            classes_array = None

        train_rows = 0
        for part_path in part_files:
            pf = pq.ParquetFile(part_path)
            for batch in pf.iter_batches(batch_size=batch_size, columns=stream_columns):
                bdf = batch.to_pandas().dropna(subset=[target_col])
                if bdf.empty:
                    continue
                _, is_hold = _assign_holdout_mask(bdf)
                dev_df = bdf.iloc[~is_hold.to_numpy(dtype=bool)]
                if dev_df.empty:
                    continue
                dev_df = _canonicalize_categories(dev_df)
                X_b = preprocessor.transform(
                    prepare_feature_frame(dev_df, governed_schema, downcast=True)
                )
                if problem_type == "classification":
                    y_b = dev_df[target_col].astype(str).to_numpy()
                    estimator.partial_fit(X_b, y_b, classes=classes_array)
                else:
                    y_b = dev_df[target_col].astype(float).to_numpy()
                    estimator.partial_fit(X_b, y_b)
                train_rows += int(len(dev_df))
        if train_rows != dev_row_count:
            raise ValueError(
                f"Streaming training pass processed {train_rows} dev rows but pass 0 found "
                f"{dev_row_count}; partitions changed or manifest integrity failed."
            )

        resolved_classes: Optional[List[str]] = None
        if problem_type == "classification":
            resolved_classes = [str(label) for label in estimator.classes_]
            if resolved_classes != unique_classes:
                raise ValueError(
                    "Fitted classifier classes do not match the dev-only class vocabulary."
                )

        # ---------------- Pass 3: bounded-memory streaming holdout evaluation ----------------
        if problem_type == "classification":
            evaluator: Any = StreamingClassificationEvaluator(
                resolved_classes or [],
                reservoir_capacity=evaluation_reservoir_size,
                random_seed=TRAINING_RANDOM_SEED,
            )
        else:
            evaluator = StreamingRegressionEvaluator(
                reservoir_capacity=evaluation_reservoir_size,
                random_seed=TRAINING_RANDOM_SEED,
            )
        category_breakdown_eval = StreamingCategoryBreakdown(
            problem_type, class_labels=resolved_classes
        )
        holdout_rows_seen = 0
        for part_path in part_files:
            pf = pq.ParquetFile(part_path)
            for batch in pf.iter_batches(batch_size=batch_size, columns=stream_columns):
                bdf = batch.to_pandas().dropna(subset=[target_col])
                if bdf.empty:
                    continue
                _, is_hold = _assign_holdout_mask(bdf)
                hdf = bdf.iloc[is_hold.to_numpy(dtype=bool)]
                if hdf.empty:
                    continue
                hdf = _canonicalize_categories(hdf)
                X_h = preprocessor.transform(
                    prepare_feature_frame(hdf, governed_schema, downcast=True)
                )
                y_true_batch = (
                    hdf[target_col].astype(str).to_numpy()
                    if problem_type == "classification"
                    else hdf[target_col].astype(float).to_numpy()
                )
                y_pred_batch = estimator.predict(X_h)
                if problem_type == "classification":
                    y_prob_batch = (
                        estimator.predict_proba(X_h)
                        if hasattr(estimator, "predict_proba")
                        else None
                    )
                    evaluator.update(y_true_batch, y_pred_batch, y_prob_batch)
                else:
                    y_pred_batch = np.asarray(y_pred_batch, dtype=float)
                    evaluator.update(y_true_batch, y_pred_batch)
                if "business_category" in hdf.columns:
                    category_breakdown_eval.update(
                        y_true_batch,
                        y_pred_batch,
                        hdf["business_category"].astype(str).to_numpy(),
                    )
                holdout_rows_seen += int(len(hdf))
        if holdout_rows_seen != holdout_row_count:
            raise ValueError(
                f"Streaming holdout pass processed {holdout_rows_seen} rows but pass 0 found "
                f"{holdout_row_count}; partitions changed or manifest integrity failed."
            )
        if holdout_rows_seen <= 0:
            raise ValueError("No holdout rows available for out-of-core evaluation.")
        holdout_metrics = evaluator.finalize()
        evaluation_metadata = evaluator.metadata()
        category_breakdown = category_breakdown_eval.finalize()

        _, peak_bytes = tracemalloc.get_traced_memory()
    finally:
        if tracemalloc.is_tracing():
            tracemalloc.stop()

    total_runtime_sec = round(time.perf_counter() - t_start, 4)
    model_id = str(uuid.uuid4())
    created_at = datetime.datetime.now(datetime.timezone.utc).isoformat()
    output_dir = Path(artifacts_dir) if artifacts_dir is not None else ARTIFACTS_DIR
    output_dir.mkdir(parents=True, exist_ok=True)
    artifact_path = output_dir / f"model_{alg_key}_{model_id[:8]}.joblib"
    comparison_path = output_dir / f"comparison_{model_id[:8]}.json"
    feature_names = get_transformed_feature_names(preprocessor, num_cols, cat_cols)
    full_pipeline = Pipeline([("preprocessor", preprocessor), ("model", estimator)])
    importances = compute_global_feature_importances(estimator, feature_names)
    model_parameters = _extract_model_parameters(estimator)

    provenance = dict(training_provenance or {})
    resolved_data_source = (
        dataset_info.get("data_source")
        or provenance.get("data_source")
        or "uploaded_unverified"
    )
    dataset_production_verified = bool(
        _production_dataset_eligible(dataset_info)
        and fingerprint_from_verified_manifest
        and isinstance(staging_validation_summary, dict)
        and staging_validation_summary.get("valid") is True
    )
    provenance.update(
        {
            "data_source": resolved_data_source,
            "dataset_is_sample": bool(dataset_info.get("is_sample", False)),
            "dataset_fingerprint": dataset_fingerprint,
            "dataset_fingerprint_source": (
                "verified_staging_manifest"
                if fingerprint_from_verified_manifest
                else "computed_staged_partition_hash"
            ),
            "dataset_fingerprint_verified": fingerprint_from_verified_manifest,
            "dataset_ref": dataset_ref,
            "provenance_status": dataset_info.get("provenance_status", "unverified"),
            "dataset_production_verified": dataset_production_verified,
            "problem_type": problem_type,
            "target_col": target_col,
            "random_seed": TRAINING_RANDOM_SEED,
            "category_registry_version": EXPECTED_REGISTRY_VERSION,
            "feature_policy_version": FEATURE_POLICY_VERSION,
            "feature_contract_version": FEATURE_CONTRACT_VERSION,
            "target_definition_version": GOVERNANCE_VERSION,
            "training_execution_strategy": "out_of_core_parquet_streaming",
            "materialized_in_memory": False,
        }
    )

    label_approval_status = "APPROVED" if oi6["approved"] else "BLOCKED"
    evaluation_protocol = {
        "evaluation_strategy": "out_of_core_locality_hashed_holdout",
        "validation_strategy": "out_of_core_locality_hashed_holdout",
        "cv_metrics_available": False,
        "cv_folds": None,
        "cv_splitter": None,
        "holdout_splitter": "deterministic_locality_hashed_partition",
        "holdout_test_size": test_size,
        "holdout_evaluated_once": True,
        "selection_basis": "single_streaming_sgd_candidate_no_cv",
        "selection_metric": None,
        "locality_aware": True,
        "group_column": group_col,
        "hash_seed": TRAINING_RANDOM_SEED,
        "hash_function": "blake2b_32bit_bucket",
        "dev_locality_count": len(dev_localities),
        "holdout_locality_count": len(holdout_localities),
        "dev_holdout_locality_overlap": overlap_locality_count,
        "class_vocabulary": "dev_only" if problem_type == "classification" else None,
        "preprocessing": preprocessing_metadata,
        "metrics": evaluation_metadata,
        "training_execution_strategy": "out_of_core_parquet_streaming",
        "materialized_in_memory": False,
        "random_seed": TRAINING_RANDOM_SEED,
        "preprocessing_fit_on_holdout": False,
        "detected_schema": detected_schema,
        "staged_source_detected_schema": manifest_detected_schema or None,
        "effective_detected_schema": effective_detected_schema,
        "partition_count": len(part_files),
        "rows_skipped_missing_target": int(rows_skipped_missing_target),
        "dataset_fingerprint_verified": fingerprint_from_verified_manifest,
    }

    production_basis = (
        "Out-of-core streaming experiment is experimental_sandbox only: no CV metrics "
        "were computed and promotion remains gated by OI-6 and verified outcomes."
    )
    primary_metric = "f1" if problem_type == "classification" else "r2"
    holdout_primary_score = round(float(holdout_metrics[primary_metric]), 4)
    comparison_report = {
        "report_version": "v2.1-out-of-core-experimental",
        "generated_at": created_at,
        "training_job_model_id": model_id,
        "problem_type": problem_type,
        "target_col": target_col,
        "dataset_fingerprint": dataset_fingerprint,
        "dataset_ref": dataset_ref,
        "dataset_info": dataset_info,
        "dataset_manifest": dataset_manifest_resolved,
        "training_provenance": provenance,
        "evaluation_protocol": evaluation_protocol,
        "cv_metrics": None,
        "cv_metrics_available": False,
        "category_registry_version": EXPECTED_REGISTRY_VERSION,
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "feature_policy_version": FEATURE_POLICY_VERSION,
        "target_definition_version": GOVERNANCE_VERSION,
        "feature_selection_report": feature_selection_report,
        "category_normalization": category_normalization,
        "target_eligibility": target_eligibility,
        "dataset_eligibility": dataset_eligibility,
        "validation": {
            "strategy": "out_of_core_locality_hashed_holdout",
            "evaluation_strategy": "out_of_core_locality_hashed_holdout",
            "training_execution_strategy": "out_of_core_parquet_streaming",
            "materialized_in_memory": False,
            "locality_aware": True,
            "cv_metrics_available": False,
            "cv_folds": None,
            "cv_splitter": None,
            "holdout_splitter": "deterministic_locality_hashed_partition",
            "holdout_test_size": test_size,
            "holdout_evaluated_once": True,
            "random_seed": TRAINING_RANDOM_SEED,
            "preprocessing": preprocessing_metadata,
            "streaming_metrics": evaluation_metadata,
        },
        "best_model": {
            "algorithm_key": alg_key,
            "name": f"Out-of-Core {alg_key}",
            "selection_metric": primary_metric,
            "selection_cv_score": None,
            "selection_cv_std": None,
            "final_holdout_score": holdout_primary_score,
            "selection_basis": "single_streaming_sgd_candidate_no_cv",
        },
        "leaderboard": [
            {
                "algorithm_key": alg_key,
                "name": f"Out-of-Core {alg_key}",
                "rank_score": None,
                "cv_score": None,
                "cv_std": None,
                "holdout_score": holdout_primary_score,
                "primary_metric": primary_metric,
                "selection_basis": "single_streaming_sgd_candidate_no_cv",
                "test_metrics": holdout_metrics,
                "category_breakdown": category_breakdown,
                "model_parameters": model_parameters,
                "training_execution_strategy": "out_of_core_parquet_streaming",
            }
        ],
        "label_approval": {
            "oi6_status": label_approval_status,
            "training_mode": "experimental_sandbox",
            "approved_for_production": False,
            "dataset_production_verified": dataset_production_verified,
            "production_eligibility_basis": production_basis,
            "reasons": [] if oi6["approved"] else oi6["reasons"],
        },
        "disclaimer": SCORING_CONFIG["limited_data_disclaimer"],
    }
    atomic_write_text(
        comparison_path, json.dumps(comparison_report, indent=2)
    )

    library_versions = {
        "python": platform.python_version(),
        "scikit_learn": sklearn.__version__,
        "xgboost": XGBOOST_VERSION,
        "pandas": pd.__version__,
        "numpy": np.__version__,
        "joblib": joblib.__version__,
        "pyarrow": getattr(pa, "__version__", None),
    }
    bundle = {
        "artifact_version": f"{alg_key}-v2.0-out-of-core-{model_id[:8]}",
        "artifact_schema_version": ARTIFACT_SCHEMA_VERSION,
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "feature_policy_version": FEATURE_POLICY_VERSION,
        "feature_contract_version": FEATURE_CONTRACT_VERSION,
        "category_registry_version": EXPECTED_REGISTRY_VERSION,
        "target_definition_version": GOVERNANCE_VERSION,
        "created_at": created_at,
        "model_id": model_id,
        "algorithm_key": alg_key,
        "name": f"Out-of-Core {alg_key}",
        "problem_type": problem_type,
        "target_col": target_col,
        "feature_columns": governed_feature_cols,
        "feature_names": feature_names,
        "raw_numeric_cols": num_cols,
        "raw_categorical_cols": cat_cols,
        "feature_selection_report": feature_selection_report,
        "category_normalization": category_normalization,
        "pipeline": full_pipeline,
        "model_parameters": model_parameters,
        "global_importances": importances,
        "metrics": holdout_metrics,
        "cv_metrics": None,
        "evaluation_protocol": evaluation_protocol,
        "materialized_in_memory": False,
        "training_execution_strategy": "out_of_core_parquet_streaming",
        "category_breakdown": category_breakdown,
        "class_labels": resolved_classes,
        "dataset_fingerprint": dataset_fingerprint,
        "dataset_ref": dataset_ref,
        "dataset_manifest": dataset_manifest_resolved,
        "dataset_eligibility": dataset_eligibility,
        "target_eligibility": target_eligibility,
        "label_approval_status": label_approval_status,
        "label_approval_snapshot": policy_decision,
        "training_mode": "experimental_sandbox",
        "approved_for_production": False,
        "dataset_production_verified": dataset_production_verified,
        "production_eligibility_basis": production_basis,
        "training_provenance": provenance,
        "comparison_report_path": str(comparison_path),
        "comparison_report": comparison_report,
        "risk_threshold_version": SCORING_CONFIG["version"],
        "risk_thresholds": dict(SCORING_CONFIG),
        "disclaimer": SCORING_CONFIG["limited_data_disclaimer"],
        "library_versions": library_versions,
    }

    live_policy = load_label_policy()
    live_oi6 = live_policy["oi6_validation"]
    if (
        oi6.get("approved") != live_oi6.get("approved")
        or oi6.get("approved_by") != live_oi6.get("approved_by")
        or oi6.get("approved_at") != live_oi6.get("approved_at")
        or oi6.get("evidence_reference") != live_oi6.get("evidence_reference")
    ):
        raise ValueError("OI-6 approval changed during out-of-core training; artifact promotion aborted.")

    artifact_manifest_path = str(Path(str(artifact_path) + ".manifest.json"))
    bundle["artifact_manifest_path"] = artifact_manifest_path
    _atomic_joblib_dump(bundle, artifact_path)
    write_artifact_manifest(artifact_path, bundle)

    return {
        "best_model_id": model_id,
        "artifact_version": bundle["artifact_version"],
        "best_algorithm": alg_key,
        "algorithm_key": alg_key,
        "best_model_name": bundle["name"],
        "artifact_path": str(artifact_path),
        "artifact_manifest_path": artifact_manifest_path,
        "comparison_report_path": str(comparison_path),
        "feature_columns": governed_feature_cols,
        "feature_names": feature_names,
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "feature_policy_version": FEATURE_POLICY_VERSION,
        "category_registry_version": EXPECTED_REGISTRY_VERSION,
        "feature_selection_report": feature_selection_report,
        "global_importances": importances,
        "training_execution_strategy": "out_of_core_parquet_streaming",
        "materialized_in_memory": False,
        "training_mode": "experimental_sandbox",
        "approved_for_production": False,
        "label_approval_status": label_approval_status,
        "cv_metrics": None,
        "cv_metrics_available": False,
        "evaluation_protocol": evaluation_protocol,
        "preprocessing_metadata": preprocessing_metadata,
        "evaluation_metadata": evaluation_metadata,
        "train_rows": int(train_rows),
        "holdout_rows": int(holdout_rows_seen),
        "dev_holdout_locality_overlap": overlap_locality_count,
        "dev_locality_count": len(dev_localities),
        "holdout_locality_count": len(holdout_localities),
        "test_metrics": holdout_metrics,
        "category_breakdown": category_breakdown,
        "class_labels": resolved_classes,
        "model_parameters": model_parameters,
        "dataset_fingerprint": dataset_fingerprint,
        "dataset_fingerprint_verified": fingerprint_from_verified_manifest,
        "dataset_production_verified": dataset_production_verified,
        "dataset_manifest": dataset_manifest_resolved,
        "dataset_ref": dataset_ref,
        "dataset_eligibility": dataset_eligibility,
        "target_eligibility": target_eligibility,
        "training_provenance": provenance,
        "comparison_report": comparison_report,
        "leaderboard": comparison_report["leaderboard"],
        "rows_skipped_missing_target": int(rows_skipped_missing_target),
        "partitions_processed": len(part_files),
        "library_versions": library_versions,
        "peak_traced_memory_mb": round(peak_bytes / (1024 * 1024), 3),
        "total_runtime_sec": total_runtime_sec,
    }

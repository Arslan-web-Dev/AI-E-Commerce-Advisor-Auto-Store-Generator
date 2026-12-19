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
import json
import platform
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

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
    FEATURE_CONTRACT_VERSION,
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
from models.artifact_integrity import write_artifact_manifest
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

    dataset_fingerprint, dataset_fingerprint_verified = _resolve_dataset_fingerprint(
        dataset_info, dataset_fingerprint
    )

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

    # Detect zero-variance constant columns (never drop category if single-slice explicit test,
    # unless genuinely zero-variance in contract metadata/setup columns).
    constant_cols = [
        str(col)
        for col in clean_df.columns
        if str(col) not in {target_col, active_group_col}
        and clean_df[col].nunique(dropna=True) <= 1
    ]

    # Phase D: build authoritative governed feature schema + fail-closed leakage assertion.
    feature_schema = build_feature_schema(
        target_col=target_col,
        available_columns=[str(c) for c in clean_df.columns],
        constant_columns=constant_cols,
        row_count=len(clean_df),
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
    y = clean_df[target_col].reset_index(drop=True)
    X = X.reset_index(drop=True)

    unique_classes: Optional[List[str]] = None
    if problem_type == "classification":
        unique_classes = sorted([str(value) for value in y.unique()])
        if len(unique_classes) < 2:
            raise ValueError("Classification requires at least two target classes.")
        imbalance = {
            "handled": True,
            "strategy": (
                "locality_grouped_stratified_split_plus_balanced_class_weights_or_xgboost_scale_pos_weight"
                if active_group_col
                else "stratified_split_and_stratified_cv_plus_balanced_class_weights_or_xgboost_scale_pos_weight"
            ),
            "class_counts": {str(key): int(value) for key, value in y.value_counts().items()},
        }
    else:
        imbalance = {"handled": False, "strategy": "not_applicable_to_regression", "class_counts": {}}

    # Phase E: locality-aware holdout + CV splitting (or audited fallback when no group column).
    groups_series = clean_df[active_group_col].reset_index(drop=True) if active_group_col else None
    split_plan = build_locality_aware_splits(
        X,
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

    X_train, X_test = X.iloc[train_idx], X.iloc[test_idx]
    y_train, y_test = y.iloc[train_idx], y.iloc[test_idx]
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
            _fit_model(fold_model, X_cv_train_trans, y_cv_train, spec, unique_classes)
            val_preds = fold_model.predict(X_cv_val_trans)
            if spec.get("needs_label_encoding") and unique_classes:
                val_preds = np.asarray(
                    [unique_classes[int(value)] for value in np.asarray(val_preds).astype(int)],
                    dtype=object,
                )
            val_probs = (
                fold_model.predict_proba(X_cv_val_trans)
                if problem_type == "classification" and hasattr(fold_model, "predict_proba")
                else None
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
            "primary_metric": primary,
            "mean_cv_score": round(cv_mean, 4),
            "std_cv_score": round(cv_std, 4),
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
    provenance.update({
        "data_source": dataset_info.get("data_source", provenance.get("data_source", "uploaded_unverified")),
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
            "training_execution_strategy": (
                "in_memory_locality_sampled"
                if (dataset_manifest or {}).get("sampling_applied")
                else "in_memory_full_dataset"
            ),
            "materialized_in_memory": True,
            "locality_aware": split_plan["locality_aware"],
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
    comparison_path.write_text(json.dumps(comparison_report, indent=2), encoding="utf-8")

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
    joblib.dump(artifact_bundle, artifact_path)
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
        "category_breakdown": best_candidate["category_breakdown"],
        "leaderboard": leaderboard,
        "comparison_report": comparison_report,
        "dataset_fingerprint": dataset_fingerprint,
        "dataset_manifest": dataset_manifest,
        "target_eligibility": target_eligibility,
        "label_approval_status": label_approval_status,
        "training_mode": training_mode,
        "approved_for_production": approved_for_production,
        "dataset_production_verified": dataset_production_verified,
        "dataset_fingerprint_verified": dataset_fingerprint_verified,
        "sample_split": {
            "train_size": int(len(X_train)),
            "test_size": int(len(X_test)),
            "total_records": int(len(clean_df)),
        },
    }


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
) -> Dict[str, Any]:
    """Out-of-core incremental training over a partitioned Parquet directory.

    Streams partitions batch-by-batch without concatenating the dataset in RAM,
    assigning every ``locality_id`` deterministically to either dev or holdout.
    Supports ``SGDRegressor`` / ``SGDClassifier`` via ``partial_fit``.
    """
    import hashlib
    import tracemalloc
    import pyarrow.parquet as pq
    from sklearn.linear_model import SGDClassifier, SGDRegressor
    from datasets.scalable_loader import _dataset_size_and_fingerprint, _parquet_part_files

    if problem_type not in {"classification", "regression"}:
        raise ValueError("problem_type must be 'classification' or 'regression'.")
    if target_col in REJECTED_COLUMNS:
        raise ValueError(f"Target column '{target_col}' is forbidden: {REJECTED_COLUMNS[target_col]}")

    policy_decision = load_label_policy()
    oi6 = policy_decision["oi6_validation"]
    dataset_info = dict(dataset_info or {})
    target_eligibility = evaluate_target_eligibility(target_col, dataset_info)

    part_dir = Path(parquet_dir)
    part_files = _parquet_part_files(part_dir)
    _, dataset_fingerprint = _dataset_size_and_fingerprint(part_dir)

    tracemalloc.start()
    try:
        first_table = pq.ParquetFile(part_files[0]).read_row_group(0)
        sample_df = first_table.to_pandas()
        if target_col not in sample_df.columns:
            raise ValueError(f"Target column '{target_col}' not found in Parquet partitions.")

        feature_schema = build_feature_schema(
            target_col=target_col,
            available_columns=[str(c) for c in sample_df.columns],
            row_count=None,
        )
        governed_feature_cols = [
            str(c) for c in feature_schema["feature_columns"] if str(c) != str(group_column)
        ]
        assert_no_target_leakage(target_col, governed_feature_cols)
        governed_schema = dict(feature_schema)
        governed_schema["feature_columns"] = governed_feature_cols

        def _is_holdout_locality(val: Any) -> bool:
            digest = hashlib.blake2b(
                f"{TRAINING_RANDOM_SEED}:{val}".encode("utf-8"), digest_size=4
            ).digest()
            bucket = int.from_bytes(digest, "big") / float(2**32)
            return bucket < test_size

        # Pass 1: fit bounded preprocessor on the first non-empty training batch (and collect classes).
        preprocessor = None
        num_cols: List[str] = []
        cat_cols: List[str] = []
        unique_classes: List[str] = []
        dev_localities, holdout_localities = set(), set()

        for part_path in part_files:
            pf = pq.ParquetFile(part_path)
            for batch in pf.iter_batches(batch_size=batch_size):
                bdf = batch.to_pandas().dropna(subset=[target_col])
                if bdf.empty:
                    continue
                if group_column in bdf.columns:
                    is_hold = bdf[group_column].astype(str).map(_is_holdout_locality)
                    holdout_localities.update(bdf.loc[is_hold, group_column].astype(str).unique())
                    dev_df = bdf.loc[~is_hold]
                    dev_localities.update(dev_df[group_column].astype(str).unique())
                else:
                    dev_df = bdf
                if problem_type == "classification":
                    unique_classes = sorted(set(unique_classes) | set(bdf[target_col].astype(str).unique()))
                if preprocessor is None and not dev_df.empty:
                    X_init = prepare_feature_frame(dev_df, governed_schema, downcast=True)
                    preprocessor, num_cols, cat_cols = build_preprocessor(X_init, target_col="")
                    preprocessor.fit(X_init)

        if preprocessor is None:
            raise ValueError("No non-empty training partitions found for out-of-core training.")
        if group_column in sample_df.columns and (not dev_localities or not holdout_localities):
            raise ValueError("Insufficient locality groups to form disjoint dev/holdout partitions.")
        if problem_type == "classification" and len(unique_classes) < 2:
            raise ValueError("Classification requires at least two target classes.")

        estimator: Any = (
            SGDClassifier(loss="log_loss", random_state=TRAINING_RANDOM_SEED)
            if problem_type == "classification"
            else SGDRegressor(random_state=TRAINING_RANDOM_SEED)
        )
        alg_key = "sgd_classifier" if problem_type == "classification" else "sgd_regressor"

        # Pass 2: stream training batches via partial_fit without materializing full dataset.
        train_rows = 0
        for part_path in part_files:
            pf = pq.ParquetFile(part_path)
            for batch in pf.iter_batches(batch_size=batch_size):
                bdf = batch.to_pandas().dropna(subset=[target_col])
                if bdf.empty:
                    continue
                if group_column in bdf.columns:
                    is_hold = bdf[group_column].astype(str).map(_is_holdout_locality)
                    bdf = bdf.loc[~is_hold]
                if bdf.empty:
                    continue
                X_b = preprocessor.transform(prepare_feature_frame(bdf, governed_schema, downcast=True))
                y_b = bdf[target_col].astype(str) if problem_type == "classification" else bdf[target_col].astype(float)
                if problem_type == "classification":
                    estimator.partial_fit(X_b, y_b, classes=np.asarray(unique_classes, dtype=object))
                else:
                    estimator.partial_fit(X_b, y_b)
                train_rows += len(bdf)

        # Pass 3: stream holdout evaluation once.
        y_hold_true: List[Any] = []
        y_hold_pred: List[Any] = []
        y_hold_prob: List[np.ndarray] = []
        for part_path in part_files:
            pf = pq.ParquetFile(part_path)
            for batch in pf.iter_batches(batch_size=batch_size):
                bdf = batch.to_pandas().dropna(subset=[target_col])
                if bdf.empty or group_column not in bdf.columns:
                    continue
                is_hold = bdf[group_column].astype(str).map(_is_holdout_locality)
                hdf = bdf.loc[is_hold]
                if hdf.empty:
                    continue
                X_h = preprocessor.transform(prepare_feature_frame(hdf, governed_schema, downcast=True))
                y_hold_true.extend(hdf[target_col].astype(str).tolist() if problem_type == "classification" else hdf[target_col].astype(float).tolist())
                y_hold_pred.extend(estimator.predict(X_h).tolist())
                if problem_type == "classification" and hasattr(estimator, "predict_proba"):
                    y_hold_prob.append(estimator.predict_proba(X_h))

        if problem_type == "classification":
            probs = np.vstack(y_hold_prob) if y_hold_prob else None
            holdout_metrics = evaluate_classification(pd.Series(y_hold_true), np.asarray(y_hold_pred, dtype=object), probs, labels=unique_classes)
        else:
            holdout_metrics = evaluate_regression(pd.Series(y_hold_true), np.asarray(y_hold_pred, dtype=float))

        _, peak_bytes = tracemalloc.get_traced_memory()
    finally:
        if tracemalloc.is_tracing():
            tracemalloc.stop()

    model_id = str(uuid.uuid4())
    created_at = datetime.datetime.now(datetime.timezone.utc).isoformat()
    output_dir = Path(artifacts_dir) if artifacts_dir is not None else ARTIFACTS_DIR
    output_dir.mkdir(parents=True, exist_ok=True)
    artifact_path = output_dir / f"model_{alg_key}_{model_id[:8]}.joblib"
    feature_names = get_transformed_feature_names(preprocessor, num_cols, cat_cols)
    full_pipeline = Pipeline([("preprocessor", preprocessor), ("model", estimator)])

    bundle = {
        "artifact_version": f"{alg_key}-v2.0-{model_id[:8]}",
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
        "pipeline": full_pipeline,
        "metrics": holdout_metrics,
        "cv_metrics": {
            "strategy": "out_of_core_locality_hashed_holdout",
            "locality_aware": True,
            "materialized_in_memory": False,
        },
        "dataset_fingerprint": dataset_fingerprint,
        "target_eligibility": target_eligibility,
        "label_approval_status": "APPROVED" if oi6["approved"] else "BLOCKED",
        "training_mode": "experimental_sandbox",
        "approved_for_production": False,
        "training_execution_strategy": "out_of_core_parquet_streaming",
        "training_provenance": {
            "data_source": dataset_info.get("data_source", "synthetic"),
            "training_execution_strategy": "out_of_core_parquet_streaming",
            "materialized_in_memory": False,
        },
        "disclaimer": SCORING_CONFIG["limited_data_disclaimer"],
    }
    joblib.dump(bundle, artifact_path)
    write_artifact_manifest(artifact_path, bundle)

    return {
        "best_model_id": model_id,
        "algorithm_key": alg_key,
        "artifact_path": str(artifact_path),
        "artifact_manifest_path": str(Path(str(artifact_path) + ".manifest.json")),
        "training_execution_strategy": "out_of_core_parquet_streaming",
        "materialized_in_memory": False,
        "training_mode": "experimental_sandbox",
        "approved_for_production": False,
        "label_approval_status": "APPROVED" if oi6["approved"] else "BLOCKED",
        "train_rows": train_rows,
        "holdout_rows": len(y_hold_true),
        "dev_holdout_locality_overlap": len(dev_localities & holdout_localities),
        "test_metrics": holdout_metrics,
        "peak_traced_memory_mb": round(peak_bytes / (1024 * 1024), 3),
    }

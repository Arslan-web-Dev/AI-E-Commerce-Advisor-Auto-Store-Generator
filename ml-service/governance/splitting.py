"""Locality-aware data splitting and leakage-free CV / holdout construction.

Ensures that when a geographic locality group column (default ``locality_id``)
is present, all rows from a given locality are confined strictly to either the
development partition or the final holdout partition, and never appear in both
training and validation folds of cross-validation.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd
from sklearn.model_selection import (
    GroupKFold,
    GroupShuffleSplit,
    KFold,
    StratifiedGroupKFold,
    StratifiedKFold,
    train_test_split,
)

from config import TRAINING_RANDOM_SEED

GROUPED_STRATEGY_NAME = "grouped_by_locality"
SUPPORTED_GROUP_COLUMNS = ("locality_id", "district")


def resolve_group_column(
    df: pd.DataFrame,
    requested_group_col: Optional[str] = None,
    *,
    validation_strategy: Optional[str] = None,
) -> Optional[str]:
    """Resolve the active locality group column, or fail closed if requested and missing."""
    if requested_group_col:
        col = str(requested_group_col).strip()
        if col not in df.columns:
            raise ValueError(
                f"Requested group_column '{col}' is not present in dataset columns."
            )
        return col

    if "locality_id" in df.columns:
        return "locality_id"

    if validation_strategy == GROUPED_STRATEGY_NAME:
        if "district" in df.columns:
            return "district"
        raise ValueError(
            "validation_strategy='grouped_by_locality' requires a locality group "
            "column ('locality_id' or 'district'), which is absent from the dataset."
        )
    return None


def _verify_disjoint_indices(
    groups: pd.Series,
    train_idx: np.ndarray,
    val_idx: np.ndarray,
    context_label: str,
) -> Tuple[int, int]:
    train_set = set(groups.iloc[train_idx].astype(str).tolist())
    val_set = set(groups.iloc[val_idx].astype(str).tolist())
    overlap = train_set & val_set
    if overlap:
        raise ValueError(
            f"Locality group leakage detected in {context_label}: "
            f"{len(overlap)} overlapping group(s), sample={sorted(overlap)[:5]}."
        )
    return len(train_set), len(val_set)


def build_locality_aware_splits(
    X: pd.DataFrame,
    y: pd.Series,
    *,
    problem_type: str,
    groups_series: Optional[pd.Series] = None,
    group_col: Optional[str] = None,
    validation_strategy: Optional[str] = None,
    cv_folds: int = 5,
    test_size: float = 0.2,
    random_seed: int = TRAINING_RANDOM_SEED,
) -> Dict[str, Any]:
    """Create disjoint dev/holdout and CV splits, preferring locality-grouped splitting.

    Returns a dictionary containing:
    - ``train_idx``, ``test_idx`` (integer positional indices into ``X`` / ``y``)
    - ``cv_splits``: list of ``(fold_train_idx, fold_val_idx)`` positional indices into ``train_idx``
    - ``validation_strategy``: executed strategy name
    - ``locality_aware``: bool
    - ``metadata``: complete group disjointness audit payload
    """
    n_samples = len(X)
    if n_samples < 4:
        raise ValueError(f"Dataset too small ({n_samples} rows) for holdout + cross-validation.")

    use_grouped = groups_series is not None or validation_strategy == GROUPED_STRATEGY_NAME
    if use_grouped:
        if groups_series is None:
            raise ValueError(
                f"Grouped splitting requires non-null group series for '{group_col or 'locality_id'}'."
            )
        if len(groups_series) != n_samples:
            raise ValueError("Group series length does not match feature frame length.")
        if groups_series.isna().any():
            missing_groups = int(groups_series.isna().sum())
            raise ValueError(
                f"Locality group column '{group_col}' contains {missing_groups} null value(s); "
                "cannot perform locality-aware splitting."
            )

        groups_str = groups_series.astype(str).str.strip()
        if (groups_str == "").any():
            raise ValueError(
                f"Locality group column '{group_col}' contains empty string(s)."
            )

        unique_groups = sorted(groups_str.unique().tolist())
        min_groups_required = cv_folds + 1
        if len(unique_groups) < min_groups_required:
            raise ValueError(
                f"Insufficient locality groups in '{group_col}' for {cv_folds}-fold grouped CV "
                f"plus holdout: found {len(unique_groups)} unique groups, need at least {min_groups_required}."
            )

        # Holdout split: prefer StratifiedGroupKFold when classification has >=2 classes
        # in multiple groups so class distribution stays balanced while keeping groups disjoint.
        holdout_strategy = "GroupShuffleSplit"
        train_idx: Optional[np.ndarray] = None
        test_idx: Optional[np.ndarray] = None

        if problem_type == "classification" and y.nunique() >= 2:
            n_holdout_folds = max(2, int(round(1.0 / test_size)))
            if len(unique_groups) >= n_holdout_folds and int(y.value_counts().min()) >= n_holdout_folds:
                try:
                    sgkf_holdout = StratifiedGroupKFold(
                        n_splits=n_holdout_folds,
                        shuffle=True,
                        random_state=random_seed,
                    )
                    candidate_splits = list(sgkf_holdout.split(X, y, groups_str))
                    best_split = min(
                        candidate_splits,
                        key=lambda pair: abs((len(pair[1]) / n_samples) - test_size),
                    )
                    tr_c, te_c = best_split
                    # Ensure training split still has enough groups for cv_folds and all classes
                    if (
                        groups_str.iloc[tr_c].nunique() >= cv_folds
                        and y.iloc[tr_c].nunique() == y.nunique()
                        and y.iloc[te_c].nunique() >= 2
                    ):
                        train_idx, test_idx = tr_c, te_c
                        holdout_strategy = f"StratifiedGroupKFold(n_splits={n_holdout_folds})"
                except Exception:
                    train_idx = None
                    test_idx = None

        if train_idx is None or test_idx is None:
            gss = GroupShuffleSplit(n_splits=1, test_size=test_size, random_state=random_seed)
            train_idx, test_idx = next(gss.split(X, y, groups_str))
            holdout_strategy = "GroupShuffleSplit"

        dev_groups = groups_str.iloc[train_idx].reset_index(drop=True)
        dev_unique_count = int(dev_groups.nunique())
        if dev_unique_count < cv_folds:
            raise ValueError(
                f"After reserving holdout localities, only {dev_unique_count} locality groups "
                f"remain for {cv_folds}-fold CV. Reduce cv_folds or supply more localities."
            )

        train_g_count, test_g_count = _verify_disjoint_indices(
            groups_str, train_idx, test_idx, "dev_vs_holdout"
        )

        # Verify classification classes in training partition.
        y_dev = y.iloc[train_idx]
        if problem_type == "classification" and y_dev.nunique() < 2:
            raise ValueError(
                "Grouped holdout split produced a training partition with fewer than 2 target classes."
            )

        if validation_strategy is not None and validation_strategy not in {
            GROUPED_STRATEGY_NAME,
            "stratified_group_kfold",
            "group_kfold",
        }:
            raise ValueError(
                f"validation_strategy '{validation_strategy}' is not compatible with locality-grouped "
                f"splitting; expected '{GROUPED_STRATEGY_NAME}'."
            )

        cv_splits: List[Tuple[np.ndarray, np.ndarray]] = []
        cv_splitter_name = "GroupKFold"
        if (
            problem_type == "classification"
            and validation_strategy != "group_kfold"
            and y_dev.nunique() >= 2
            and int(y_dev.value_counts().min()) >= cv_folds
        ):
            try:
                sgkf = StratifiedGroupKFold(
                    n_splits=cv_folds, shuffle=True, random_state=random_seed
                )
                raw_splits = list(sgkf.split(X.iloc[train_idx], y_dev, dev_groups))
                if all(len(tr) > 0 and len(va) > 0 for tr, va in raw_splits):
                    cv_splits = raw_splits
                    cv_splitter_name = "StratifiedGroupKFold"
            except Exception:
                cv_splits = []

        if not cv_splits:
            gkf = GroupKFold(n_splits=cv_folds)
            cv_splits = list(gkf.split(X.iloc[train_idx], y_dev, dev_groups))
            cv_splitter_name = "GroupKFold"

        fold_group_audit: List[Dict[str, Any]] = []
        for fold_num, (f_tr, f_va) in enumerate(cv_splits, start=1):
            tr_c, va_c = _verify_disjoint_indices(
                dev_groups, f_tr, f_va, f"cv_fold_{fold_num}"
            )
            val_group_ids = sorted(dev_groups.iloc[f_va].unique().tolist())
            fold_group_audit.append(
                {
                    "fold": fold_num,
                    "train_rows": int(len(f_tr)),
                    "val_rows": int(len(f_va)),
                    "train_group_count": tr_c,
                    "val_group_count": va_c,
                    "val_locality_ids_sample": val_group_ids[:25],
                    "disjoint_verified": True,
                }
            )

        train_group_ids = sorted(groups_str.iloc[train_idx].unique().tolist())
        holdout_group_ids = sorted(groups_str.iloc[test_idx].unique().tolist())

        return {
            "train_idx": train_idx,
            "test_idx": test_idx,
            "cv_splits": cv_splits,
            "validation_strategy": GROUPED_STRATEGY_NAME,
            "locality_aware": True,
            "metadata": {
                "strategy": GROUPED_STRATEGY_NAME,
                "holdout_splitter": holdout_strategy,
                "cv_splitter": cv_splitter_name,
                "group_column": group_col or "locality_id",
                "total_locality_count": len(unique_groups),
                "train_locality_count": train_g_count,
                "holdout_locality_count": test_g_count,
                "train_locality_ids_sample": train_group_ids[:50],
                "holdout_locality_ids_sample": holdout_group_ids[:50],
                "group_disjoint_verified": True,
                "fold_groups": fold_group_audit,
                "fallback_used": False,
            },
        }

    # Explicit non-grouped fallback for datasets without a locality group column
    expected_fallback = "stratified_kfold" if problem_type == "classification" else "kfold"
    if validation_strategy is not None and validation_strategy != expected_fallback:
        raise ValueError(
            f"validation_strategy '{validation_strategy}' is not supported for {problem_type}; "
            f"expected '{expected_fallback}'."
        )

    stratify = None
    if problem_type == "classification":
        min_class_count = int(y.value_counts().min())
        stratify = y if min_class_count >= 2 else None

    all_idx = np.arange(n_samples)
    train_idx, test_idx = train_test_split(
        all_idx, test_size=test_size, random_state=random_seed, stratify=stratify
    )
    y_dev = y.iloc[train_idx]
    if problem_type == "classification":
        train_min = int(y_dev.value_counts().min())
        if cv_folds > train_min:
            raise ValueError(
                f"cv_folds ({cv_folds}) cannot exceed the smallest post-split training class count ({train_min})."
            )
        splitter = StratifiedKFold(n_splits=cv_folds, shuffle=True, random_state=random_seed)
        cv_splits = list(splitter.split(X.iloc[train_idx], y_dev))
    else:
        splitter = KFold(n_splits=cv_folds, shuffle=True, random_state=random_seed)
        cv_splits = list(splitter.split(X.iloc[train_idx], y_dev))

    return {
        "train_idx": train_idx,
        "test_idx": test_idx,
        "cv_splits": cv_splits,
        "validation_strategy": expected_fallback,
        "locality_aware": False,
        "metadata": {
            "strategy": expected_fallback,
            "holdout_splitter": "stratified_train_test_split" if stratify is not None else "random_train_test_split",
            "cv_splitter": "StratifiedKFold" if problem_type == "classification" else "KFold",
            "group_column": None,
            "total_locality_count": 0,
            "train_locality_count": 0,
            "holdout_locality_count": 0,
            "train_locality_ids_sample": [],
            "holdout_locality_ids_sample": [],
            "group_disjoint_verified": False,
            "fold_groups": [],
            "fallback_used": True,
            "fallback_reason": "No locality group column present in dataset; locality-aware splitting not applicable.",
        },
    }

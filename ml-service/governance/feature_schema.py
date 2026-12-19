"""Reusable, memory-efficient feature schema and preparation (Phase 4).

The schema is derived from the versioned Punjab contract and the leakage policy.
It never imputes, scales or encodes at this layer: those operations stay inside
the fold-local scikit-learn pipeline so validation-fold statistics cannot leak.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, Iterable, Iterator, List, Mapping, Optional, Sequence

import numpy as np
import pandas as pd

from datasets.contract import RAW_COLUMNS, resolve_feature_governance
from governance.leakage import build_leakage_report

FEATURE_POLICY_VERSION = "punjab-feature-policy-v1"

# Columns that may be used to build locality-aware splits but must never be
# encoded as model features.
GROUP_COLUMNS = ("locality_id", "district", "division", "locality_size_class")

DOWNCAST_INT = {"int8": (-128, 127), "int16": (-32768, 32767), "int32": (-2147483648, 2147483647)}
DOWNCAST_FLOAT = {"float32": (-3.4e38, 3.4e38)}


def build_feature_schema(
    target_col: str,
    available_columns: Optional[Sequence[str]] = None,
    constant_columns: Optional[Iterable[str]] = None,
    unique_counts: Optional[Mapping[str, Any]] = None,
    row_count: Optional[int] = None,
) -> Dict[str, Any]:
    """Build the governed feature schema and its exclusion provenance."""
    columns = list(available_columns) if available_columns is not None else list(RAW_COLUMNS)
    governance = resolve_feature_governance(
        target_col=target_col,
        constant_columns=constant_columns,
        available_columns=columns,
    )
    leakage = build_leakage_report(
        target_col,
        columns,
        unique_counts=unique_counts,
        row_count=row_count,
    )

    excluded: List[str] = []
    for group in (
        governance["excluded_feature_columns"],
        leakage["identifier_columns"],
        leakage["high_cardinality_columns"],
        leakage["target_leakage_columns"],
    ):
        for column in group:
            if column not in excluded:
                excluded.append(column)

    features = [
        column for column in columns
        if column not in set(excluded) and column != str(target_col)
    ]
    if str(target_col) in features:
        features.remove(str(target_col))

    return {
        "policy_version": FEATURE_POLICY_VERSION,
        "target_col": str(target_col),
        "available_columns": columns,
        "feature_columns": features,
        "excluded_columns": excluded,
        "identifier_columns": leakage["identifier_columns"],
        "high_cardinality_columns": leakage["high_cardinality_columns"],
        "target_leakage_columns": leakage["target_leakage_columns"],
        "constant_columns": governance["constant_columns"],
        "metadata_columns": governance["metadata_columns"],
        "group_columns": [column for column in GROUP_COLUMNS if column in columns],
        "row_count": row_count,
        "leakage_policy_version": leakage["policy_version"],
    }


def select_governed_features(
    df: pd.DataFrame,
    schema: Mapping[str, Any],
    *,
    copy: bool = True,
) -> pd.DataFrame:
    """Select schema features in a stable order and reject missing columns."""
    expected = [str(column) for column in schema.get("feature_columns", [])]
    missing = [column for column in expected if column not in df.columns]
    if missing:
        raise ValueError(
            "Dataset is missing governed feature columns: " + ", ".join(missing)
        )
    selected = df.loc[:, expected]
    return selected.copy() if copy else selected


def downcast_numeric(df: pd.DataFrame) -> pd.DataFrame:
    """Reduce numeric memory without changing values or introducing imputation."""
    result = df.copy()
    for column in result.columns:
        series = result[column]
        if pd.api.types.is_integer_dtype(series):
            result[column] = pd.to_numeric(series, downcast="integer")
        elif pd.api.types.is_float_dtype(series):
            result[column] = pd.to_numeric(series, downcast="float")
    return result


def normalize_categorical_text(df: pd.DataFrame) -> pd.DataFrame:
    """Trim and collapse whitespace in object columns; preserve missingness."""
    result = df.copy()
    for column in result.columns:
        series = result[column]
        if pd.api.types.is_object_dtype(series) or pd.api.types.is_string_dtype(series):
            result[column] = series.astype("string").str.strip().str.replace(r"\s+", " ", regex=True)
    return result


def prepare_feature_frame(
    df: pd.DataFrame,
    schema: Mapping[str, Any],
    *,
    downcast: bool = True,
) -> pd.DataFrame:
    """Apply the deterministic schema contract without fitting any state."""
    frame = select_governed_features(df, schema)
    frame = normalize_categorical_text(frame)
    if downcast:
        frame = downcast_numeric(frame)
    return frame


def iter_feature_chunks(
    csv_path: Path,
    schema: Mapping[str, Any],
    *,
    chunksize: int = 20_000,
) -> Iterator[pd.DataFrame]:
    """Stream governed features from a CSV without loading all rows into RAM.

    ``locality_id`` is included when present so callers can build grouped splits;
    it is not part of the model feature list and must be dropped before fitting.
    """
    target = str(schema.get("target_col", ""))
    features = [str(column) for column in schema.get("feature_columns", [])]
    group_columns = [
        column for column in schema.get("group_columns", [])
        if column not in features
    ]
    usecols = list(dict.fromkeys([*features, *group_columns, target]))
    usecols = [column for column in usecols if column]

    for chunk in pd.read_csv(
        Path(csv_path),
        usecols=usecols,
        chunksize=chunksize,
        low_memory=False,
    ):
        frame = chunk[features].copy()
        frame = normalize_categorical_text(frame)
        if schema.get("group_columns"):
            for column in group_columns:
                if column in chunk.columns:
                    frame[column] = chunk[column].values
        yield downcast_numeric(frame)


def estimate_memory_bytes(
    schema: Mapping[str, Any],
    row_count: int,
    *,
    bytes_per_feature: int = 8,
) -> int:
    """Rough upper bound for a dense float feature matrix (diagnostic only)."""
    feature_count = len(schema.get("feature_columns", []))
    return int(max(row_count, 0) * feature_count * bytes_per_feature)


def numeric_summary(df: pd.DataFrame, columns: Optional[Iterable[str]] = None) -> Dict[str, Any]:
    """Compact summary used by validation/exploratory reports."""
    names = list(columns) if columns is not None else [
        column for column in df.columns if pd.api.types.is_numeric_dtype(df[column])
    ]
    summary: Dict[str, Any] = {}
    for column in names:
        if column not in df.columns:
            continue
        series = pd.to_numeric(df[column], errors="coerce").dropna()
        if series.empty:
            summary[column] = {
                "count": 0,
                "min": None,
                "max": None,
                "mean": None,
                "std": None,
            }
            continue
        summary[column] = {
            "count": int(series.size),
            "min": float(series.min()),
            "max": float(series.max()),
            "mean": round(float(series.mean()), 6),
            "std": round(float(series.std(ddof=0)), 6),
        }
    return summary


def finite_or_none(value: Any) -> Optional[float]:
    """Return a JSON-safe finite float, or ``None`` for NaN/inf/missing."""
    try:
        numeric = float(value)
    except (TypeError, ValueError):
        return None
    return numeric if np.isfinite(numeric) else None


def build_feature_selection_report(
    schema: Mapping[str, Any],
    *,
    group_column_used_for_split: Optional[str] = None,
    category_normalization: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    """Build an auditable feature inclusion and exclusion report per experiment."""
    target_col = str(schema.get("target_col") or "")
    identifiers = set(schema.get("identifier_columns") or ())
    metadata_cols = set(schema.get("metadata_columns") or ())
    constant_cols = set(schema.get("constant_columns") or ())
    high_card_cols = set(schema.get("high_cardinality_columns") or ())
    leakage_cols = set(schema.get("target_leakage_columns") or ())

    included = [
        str(c) for c in schema.get("feature_columns", [])
        if str(c) != str(group_column_used_for_split or "")
    ]
    excluded_details: List[Dict[str, str]] = []
    for col in schema.get("excluded_columns", []):
        reasons: List[str] = []
        if col == target_col:
            reasons.append("target_column")
        if col in identifiers:
            reasons.append("identifier")
        if col in metadata_cols:
            reasons.append("provenance_or_metadata")
        if col in leakage_cols and col != target_col:
            reasons.append("target_leakage")
        if col in constant_cols:
            reasons.append("constant_zero_variance")
        if col in high_card_cols and col not in identifiers:
            reasons.append("high_cardinality")
        if not reasons:
            reasons.append("governed_exclusion")
        excluded_details.append({"column": str(col), "reasons": reasons})

    if group_column_used_for_split and group_column_used_for_split not in {
        item["column"] for item in excluded_details
    }:
        excluded_details.append(
            {
                "column": str(group_column_used_for_split),
                "reasons": ["locality_group_key_only"],
            }
        )

    return {
        "feature_policy_version": schema.get("policy_version", FEATURE_POLICY_VERSION),
        "leakage_policy_version": schema.get("leakage_policy_version"),
        "target_col": target_col,
        "included_feature_count": len(included),
        "included_columns": included,
        "excluded_feature_count": len(excluded_details),
        "excluded_columns": excluded_details,
        "group_column_for_split": group_column_used_for_split,
        "category_normalization": dict(category_normalization) if category_normalization else None,
    }

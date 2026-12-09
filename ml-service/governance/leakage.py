"""Leakage and identifier guards for Punjab scenario features (Phase 4).

The guards combine the versioned dataset contract with the existing OI-6
target-companion logic so a renamed copy of a target cannot silently become a
feature. Nothing here mutates a dataset; callers receive explicit decisions and
may fail closed before fitting.
"""

from __future__ import annotations

import re
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence

from datasets.contract import (
    BASE_EXCLUDED_FEATURE_COLUMNS,
    TARGET_LEAKAGE_MAP,
)
from models.label_policy import normalize_column_name, target_derived_columns

LEAKAGE_POLICY_VERSION = "punjab-leakage-policy-v1"

# Unique ratios above this are treated as identifiers even when the column name
# is innocuous. The 1.748M-row dataset must never one-hot encode these columns.
HIGH_CARDINALITY_RATIO = 0.50
HIGH_CARDINALITY_ABSOLUTE_MIN = 5_000

_IDENTIFIER_NAME = re.compile(
    r"(?:^|_)(id|uuid|guid|key|hash|token|reference|ref|url|path)($|_)",
    re.IGNORECASE,
)


class LeakageError(ValueError):
    """Raised when a target or identifier leaks into the feature matrix."""


def is_identifier_named(column: str) -> bool:
    """Detect identifier-shaped names without excluding legitimate features.

    ``logistics_accessibility_score`` is not an identifier; ``locality_id`` and
    ``source_record_id`` are. The expression requires an identifier token as a
    whole underscore-separated part.
    """
    return bool(_IDENTIFIER_NAME.search(str(column)))


def high_cardinality_columns(
    columns: Iterable[str],
    unique_counts: Optional[Mapping[str, Any]] = None,
    row_count: Optional[int] = None,
    *,
    ratio_threshold: float = HIGH_CARDINALITY_RATIO,
    absolute_min: int = HIGH_CARDINALITY_ABSOLUTE_MIN,
) -> List[str]:
    """Return columns whose uniqueness makes them unsafe to encode.

    The rule is conservative: without a uniqueness map, identifier-shaped names
    are still excluded by :func:`is_identifier_named`. When a map is supplied,
    numeric columns are exempt because high-cardinality continuous measurements
    are expected; string-like columns are not.
    """
    names = [str(column) for column in columns]
    excluded: List[str] = []
    if unique_counts is None or not row_count or row_count <= 0:
        return [name for name in names if is_identifier_named(name)]

    numeric_markers = {
        "business_area_sqft",
        "monthly_rent_pkr",
        "security_advance_pkr",
        "fitout_setup_pkr",
        "equipment_setup_pkr",
        "opening_inventory_pkr",
        "licensing_registration_pkr",
        "working_capital_pkr",
        "staff_count",
        "monthly_payroll_pkr",
        "monthly_utilities_pkr",
        "monthly_other_opex_pkr",
        "monthly_sales_pkr",
        "monthly_cogs_pkr",
        "gross_margin_pct",
        "net_operating_profit_pkr",
    }
    for name in names:
        unique = unique_counts.get(name)
        if unique is None:
            if is_identifier_named(name):
                excluded.append(name)
            continue
        try:
            unique_value = int(unique)
        except (TypeError, ValueError):
            continue
        ratio = unique_value / float(row_count)
        if name in numeric_markers:
            continue
        if is_identifier_named(name) or (
            unique_value >= absolute_min and ratio >= ratio_threshold
        ):
            excluded.append(name)
    return excluded


def target_leakage_columns(
    target_col: str,
    columns: Iterable[str],
) -> List[str]:
    """Combine contract-era leakage rules with the OI-6 alias detector."""
    column_list = [str(column) for column in columns]
    name = str(target_col).strip()
    leaked: List[str] = []

    def add(values: Iterable[str]) -> None:
        for value in values:
            if value in column_list and value not in leaked:
                leaked.append(value)

    add(TARGET_LEAKAGE_MAP.get(name, ()))
    add(target_derived_columns(name, column_list))
    return leaked


def build_leakage_report(
    target_col: str,
    columns: Iterable[str],
    unique_counts: Optional[Mapping[str, Any]] = None,
    row_count: Optional[int] = None,
    *,
    allow_target_in_list: bool = False,
) -> Dict[str, Any]:
    """Produce a complete exclusion report without touching the data."""
    column_list = [str(column) for column in columns]
    target = str(target_col).strip()
    base_excluded = [
        column for column in column_list if column in set(BASE_EXCLUDED_FEATURE_COLUMNS)
    ]
    identifiers = sorted(
        {column for column in column_list if is_identifier_named(column)}
        | set(base_excluded)
    )
    high_cardinality = high_cardinality_columns(
        [column for column in column_list if column not in identifiers],
        unique_counts,
        row_count,
    )
    leakage = target_leakage_columns(target, column_list)
    if target in column_list and target not in leakage:
        leakage.insert(0, target)

    excluded: List[str] = []
    for group in (identifiers, high_cardinality, leakage):
        for column in group:
            if column not in excluded:
                excluded.append(column)

    features = [column for column in column_list if column not in excluded]
    if not allow_target_in_list and target and target in features:
        features.remove(target)

    return {
        "policy_version": LEAKAGE_POLICY_VERSION,
        "target_col": target,
        "columns": column_list,
        "identifier_columns": identifiers,
        "high_cardinality_columns": sorted(set(high_cardinality)),
        "target_leakage_columns": leakage,
        "excluded_columns": excluded,
        "allowed_feature_columns": features,
        "row_count": row_count,
        "high_cardinality_ratio_threshold": HIGH_CARDINALITY_RATIO,
    }


def assert_no_target_leakage(
    target_col: str,
    feature_columns: Sequence[str],
) -> None:
    """Fail closed if a companion, alias or identifier appears in features."""
    leaked = target_leakage_columns(target_col, feature_columns)
    identifier_like = [column for column in feature_columns if is_identifier_named(column)]
    if leaked or identifier_like:
        raise LeakageError(
            "Feature matrix contains forbidden columns for target "
            f"'{target_col}': leakage={leaked}; identifiers={identifier_like}."
        )

"""Versioned data contract, validator, and feature governance for the Punjab dataset.

Schema version: ``punjab-scenario-v1`` (30 original columns, 35 business categories).
Raw datasets are never mutated or stripped of original columns; instead, this module
provides explicit schema validation, chunked CSV inspection, provenance checks, and
target-specific feature/leakage governance rules.
"""

from __future__ import annotations

import hashlib
import re
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

import numpy as np
import pandas as pd

DATASET_NAME = "Punjab Business Feasibility Urban Locality Scenario Dataset"
SCHEMA_VERSION = "punjab-scenario-v1"
FEATURE_CONTRACT_VERSION = "punjab-feature-contract-v1"
LEGACY_FR4_SCHEMA_VERSION = "v2.0-fr4-synthetic"
RECORD_IDENTIFIER = "scenario_id"
EXPECTED_CATEGORY_COUNT = 35
EXPECTED_COLUMN_COUNT = 30

from datasets.category_registry import (
    EXPECTED_REGISTRY_VERSION,
    canonicalize_category_value,
    get_categories as get_registry_categories,
)

# Canonical 35 Punjab business categories derived directly from the single
# authoritative JSON registry (`config/category-registry/punjab-categories-v1.json`).
PUNJAB_35_CATEGORIES: Dict[str, str] = {
    entry["category_id"]: entry["display_name"]
    for entry in get_registry_categories()
}

EXPECTED_CATEGORY_NAMES = frozenset(PUNJAB_35_CATEGORIES.values())
EXPECTED_CATEGORY_IDS = frozenset(PUNJAB_35_CATEGORIES.keys())

# Column groups (30 original columns preserved verbatim).
IDENTIFIER_COLUMNS: Tuple[str, ...] = ("scenario_id", "source_record_id")
GEOGRAPHY_FEATURES: Tuple[str, ...] = (
    "locality_id",
    "locality_name",
    "district",
    "division",
    "locality_size_class",
)
CATEGORY_FEATURES: Tuple[str, ...] = (
    "category_id",
    "business_category",
    "business_subtype",
)
INVESTMENT_FEATURES: Tuple[str, ...] = (
    "business_area_sqft",
    "security_advance_pkr",
    "fitout_setup_pkr",
    "equipment_setup_pkr",
    "opening_inventory_pkr",
    "licensing_registration_pkr",
    "working_capital_pkr",
)
OPERATING_COST_FEATURES: Tuple[str, ...] = (
    "monthly_rent_pkr",
    "staff_count",
    "monthly_payroll_pkr",
    "monthly_utilities_pkr",
    "monthly_other_opex_pkr",
)
REVENUE_COLUMNS: Tuple[str, ...] = (
    "monthly_sales_pkr",
    "monthly_cogs_pkr",
    "gross_margin_pct",
    "net_operating_profit_pkr",
)
REVENUE_FEATURES: Tuple[str, ...] = ("monthly_sales_pkr", "monthly_cogs_pkr")
DERIVED_FINANCIAL_FEATURES: Tuple[str, ...] = (
    "gross_margin_pct",
    "net_operating_profit_pkr",
)
PROVENANCE_METADATA_COLUMNS: Tuple[str, ...] = (
    "observation_date",
    "evidence_class",
    "verification_status",
    "scenario_generation_note",
)

RAW_COLUMNS: Tuple[str, ...] = (
    "scenario_id",
    "category_id",
    "business_category",
    "business_subtype",
    "locality_id",
    "locality_name",
    "district",
    "division",
    "locality_size_class",
    "observation_date",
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
    "source_record_id",
    "evidence_class",
    "verification_status",
    "scenario_generation_note",
)

EXPECTED_COLUMN_SET = frozenset(RAW_COLUMNS)
REQUIRED_SCHEMA_COLUMNS: Tuple[str, ...] = RAW_COLUMNS
OPTIONAL_VALUE_COLUMNS: Tuple[str, ...] = ("source_record_id",)
NON_NULL_REQUIRED_COLUMNS: Tuple[str, ...] = tuple(
    col for col in RAW_COLUMNS if col not in OPTIONAL_VALUE_COLUMNS
)

COLUMN_GROUPS: Dict[str, Tuple[str, ...]] = {
    "identifiers": IDENTIFIER_COLUMNS,
    "geography": GEOGRAPHY_FEATURES,
    "category": CATEGORY_FEATURES,
    "investment": INVESTMENT_FEATURES,
    "operating_costs": OPERATING_COST_FEATURES,
    "revenue": REVENUE_COLUMNS,
    "provenance_metadata": PROVENANCE_METADATA_COLUMNS,
}

EXPECTED_COLUMN_TYPES: Dict[str, str] = {
    "scenario_id": "string",
    "category_id": "string",
    "business_category": "string",
    "business_subtype": "string",
    "locality_id": "string",
    "locality_name": "string",
    "district": "string",
    "division": "string",
    "locality_size_class": "string",
    "observation_date": "date_string",
    "business_area_sqft": "integer",
    "monthly_rent_pkr": "integer",
    "security_advance_pkr": "integer",
    "fitout_setup_pkr": "integer",
    "equipment_setup_pkr": "integer",
    "opening_inventory_pkr": "integer",
    "licensing_registration_pkr": "integer",
    "working_capital_pkr": "integer",
    "staff_count": "integer",
    "monthly_payroll_pkr": "integer",
    "monthly_utilities_pkr": "integer",
    "monthly_other_opex_pkr": "integer",
    "monthly_sales_pkr": "integer",
    "monthly_cogs_pkr": "integer",
    "gross_margin_pct": "float",
    "net_operating_profit_pkr": "integer",
    "source_record_id": "nullable_identifier",
    "evidence_class": "string",
    "verification_status": "string",
    "scenario_generation_note": "string",
}

NUMERIC_BOUNDARIES: Dict[str, Tuple[Optional[float], Optional[float]]] = {
    "business_area_sqft": (1.0, 1e6),
    "monthly_rent_pkr": (0.0, 1e11),
    "security_advance_pkr": (0.0, 1e12),
    "fitout_setup_pkr": (0.0, 1e12),
    "equipment_setup_pkr": (0.0, 1e12),
    "opening_inventory_pkr": (0.0, 1e12),
    "licensing_registration_pkr": (0.0, 1e10),
    "working_capital_pkr": (0.0, 1e12),
    "staff_count": (0.0, 100000.0),
    "monthly_payroll_pkr": (0.0, 1e11),
    "monthly_utilities_pkr": (0.0, 1e10),
    "monthly_other_opex_pkr": (0.0, 1e11),
    "monthly_sales_pkr": (0.0, 1e12),
    "monthly_cogs_pkr": (0.0, 1e12),
    "gross_margin_pct": (0.0, 100.0),
    # Net operating profit may legitimately be negative in loss-making scenarios.
    "net_operating_profit_pkr": (-1e12, 1e12),
}

NON_NEGATIVE_FINANCIAL_COLUMNS: Tuple[str, ...] = (
    "monthly_rent_pkr",
    "security_advance_pkr",
    "fitout_setup_pkr",
    "equipment_setup_pkr",
    "opening_inventory_pkr",
    "licensing_registration_pkr",
    "working_capital_pkr",
    "monthly_payroll_pkr",
    "monthly_utilities_pkr",
    "monthly_other_opex_pkr",
    "monthly_sales_pkr",
    "monthly_cogs_pkr",
)

PERCENTAGE_COLUMNS: Tuple[str, ...] = ("gross_margin_pct",)

ALLOWED_EVIDENCE_CLASSES = frozenset({"synthetic", "observed", "verified", "hybrid"})
ALLOWED_VERIFICATION_STATUSES = frozenset(
    {"synthetic_not_verified", "verified", "pending_verification", "rejected"}
)
ALLOWED_LOCALITY_SIZE_CLASSES = frozenset({"Big", "Medium", "Small"})
_DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_CATEGORY_ID_PATTERN = re.compile(r"^BIZ-\d{3}$")
_LOCALITY_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$")

# Always excluded from predictive ML features regardless of target.
BASE_EXCLUDED_FEATURE_COLUMNS: Tuple[str, ...] = IDENTIFIER_COLUMNS + PROVENANCE_METADATA_COLUMNS

# Target-specific leakage exclusions: prevents accounting-identity or formula-input
# leakage without blindly stripping unrelated financial columns.
TARGET_LEAKAGE_MAP: Dict[str, Tuple[str, ...]] = {
    "net_operating_profit_pkr": (
        "monthly_sales_pkr",
        "monthly_cogs_pkr",
        "gross_margin_pct",
        "monthly_rent_pkr",
        "monthly_payroll_pkr",
        "monthly_utilities_pkr",
        "monthly_other_opex_pkr",
    ),
    "gross_margin_pct": (
        "monthly_sales_pkr",
        "monthly_cogs_pkr",
        "net_operating_profit_pkr",
    ),
    "monthly_sales_pkr": (
        "monthly_cogs_pkr",
        "gross_margin_pct",
        "net_operating_profit_pkr",
    ),
    "monthly_cogs_pkr": (
        "monthly_sales_pkr",
        "gross_margin_pct",
        "net_operating_profit_pkr",
    ),
    "feasibility_score": (
        "feasibility_score",
        "feasibility_class",
        "calculated_feasibility_score",
        "calculated_feasibility_class",
    ),
    "feasibility_class": (
        "feasibility_score",
        "feasibility_class",
        "calculated_feasibility_score",
        "calculated_feasibility_class",
    ),
    "calculated_feasibility_score": (
        "feasibility_score",
        "feasibility_class",
        "calculated_feasibility_score",
        "calculated_feasibility_class",
    ),
    "calculated_feasibility_class": (
        "feasibility_score",
        "feasibility_class",
        "calculated_feasibility_score",
        "calculated_feasibility_class",
    ),
    "observed_business_outcome": (
        "observed_business_outcome",
    ),
}


def get_data_contract() -> Dict[str, Any]:
    """Return the machine-readable ``punjab-scenario-v1`` contract specification."""
    return {
        "dataset_name": DATASET_NAME,
        "schema_version": SCHEMA_VERSION,
        "feature_contract_version": FEATURE_CONTRACT_VERSION,
        "category_registry_version": EXPECTED_REGISTRY_VERSION,
        "record_identifier": RECORD_IDENTIFIER,
        "expected_column_count": EXPECTED_COLUMN_COUNT,
        "expected_category_count": EXPECTED_CATEGORY_COUNT,
        "expected_columns": list(RAW_COLUMNS),
        "expected_column_types": dict(EXPECTED_COLUMN_TYPES),
        "required_columns": list(NON_NULL_REQUIRED_COLUMNS),
        "optional_columns": list(OPTIONAL_VALUE_COLUMNS),
        "column_groups": {k: list(v) for k, v in COLUMN_GROUPS.items()},
        "feature_governance": {
            "raw_columns": list(RAW_COLUMNS),
            "identifiers": list(IDENTIFIER_COLUMNS),
            "metadata": list(PROVENANCE_METADATA_COLUMNS),
            "geography_features": list(GEOGRAPHY_FEATURES),
            "category_features": list(CATEGORY_FEATURES),
            "investment_features": list(INVESTMENT_FEATURES),
            "operating_expense_features": list(OPERATING_COST_FEATURES),
            "revenue_features": list(REVENUE_FEATURES),
            "derived_financial_features": list(DERIVED_FINANCIAL_FEATURES),
            "base_excluded_columns": list(BASE_EXCLUDED_FEATURE_COLUMNS),
            "target_leakage_rules": {k: list(v) for k, v in TARGET_LEAKAGE_MAP.items()},
        },
        "categories": dict(PUNJAB_35_CATEGORIES),
        "numeric_boundaries": {k: list(v) for k, v in NUMERIC_BOUNDARIES.items()},
    }


def resolve_feature_governance(
    target_col: Optional[str] = None,
    constant_columns: Optional[Iterable[str]] = None,
    available_columns: Optional[Sequence[str]] = None,
) -> Dict[str, Any]:
    """Compute feature inclusions and target-specific leakage exclusions."""
    columns = list(available_columns) if available_columns is not None else list(RAW_COLUMNS)
    const_set = set(constant_columns or ())

    leakage_cols: List[str] = []
    if target_col:
        normalized_target = str(target_col).strip()
        for col in TARGET_LEAKAGE_MAP.get(normalized_target, ()):
            if col in columns and col != normalized_target:
                leakage_cols.append(col)

    excluded_ordered: List[str] = []
    excluded_seen = set()
    for group in (
        IDENTIFIER_COLUMNS,
        PROVENANCE_METADATA_COLUMNS,
        sorted(const_set),
        ([target_col] if target_col else []),
        leakage_cols,
    ):
        for col in group:
            if col in columns and col not in excluded_seen:
                excluded_seen.add(col)
                excluded_ordered.append(col)

    allowed_features = [col for col in columns if col not in excluded_seen]
    return {
        "target_column": target_col,
        "identifier_columns": [c for c in IDENTIFIER_COLUMNS if c in columns],
        "metadata_columns": [c for c in PROVENANCE_METADATA_COLUMNS if c in columns],
        "constant_columns": [c for c in columns if c in const_set],
        "target_leakage_columns": leakage_cols,
        "excluded_feature_columns": excluded_ordered,
        "allowed_feature_columns": allowed_features,
    }


def is_punjab_scenario_columns(columns: Iterable[str]) -> bool:
    """Detect whether a column list belongs to the 30-column Punjab scenario schema."""
    col_set = set(columns)
    core_markers = {"scenario_id", "category_id", "locality_id", "evidence_class", "verification_status"}
    return core_markers.issubset(col_set)


def is_punjab_scenario_csv(file_path: Path | str) -> bool:
    """Inspect only the CSV header to detect ``punjab-scenario-v1`` without loading rows."""
    path = Path(file_path)
    if path.suffix.lower() != ".csv":
        return False
    try:
        header = pd.read_csv(path, nrows=0)
        return is_punjab_scenario_columns(header.columns)
    except Exception:
        return False


def _is_string_dtype(series: pd.Series) -> bool:
    return bool(
        pd.api.types.is_string_dtype(series)
        or pd.api.types.is_object_dtype(series)
    )


def _hash_row_values(df: pd.DataFrame) -> np.ndarray:
    """Return deterministic 64-bit hashes per row for duplicate detection across chunks."""
    return pd.util.hash_pandas_object(df, index=False).to_numpy(dtype=np.uint64)


def _hash_text_series(series: pd.Series) -> List[bytes]:
    return [
        hashlib.blake2b(str(val).encode("utf-8"), digest_size=8).digest()
        for val in series.tolist()
    ]


def _init_validation_state(columns: List[str]) -> Dict[str, Any]:
    return {
        "columns": columns,
        "total_records": 0,
        "null_counts": {col: 0 for col in columns},
        "unique_trackers": {col: set() for col in columns},
        "unique_overflow": set(),
        "top_value_counts": {col: {} for col in columns},
        "numeric_stats": {
            col: {"count": 0, "sum": 0.0, "sum_sq": 0.0, "min": None, "max": None}
            for col in columns
            if EXPECTED_COLUMN_TYPES.get(col) in {"integer", "float"}
        },
        "type_errors": {},
        "negative_financial_counts": {},
        "invalid_boundary_counts": {},
        "invalid_percentage_counts": {},
        "invalid_date_count": 0,
        "invalid_category_id_count": 0,
        "invalid_locality_id_count": 0,
        "locality_ids_present": set(),
        "unexpected_categories": set(),
        "category_id_name_mismatches": 0,
        "gross_margin_mismatch_count": 0,
        "operating_profit_mismatch_count": 0,
        "cogs_exceeds_sales_count": 0,
        "categories_present": set(),
        "evidence_classes": set(),
        "verification_statuses": set(),
        "locality_size_classes": set(),
        "observation_dates": set(),
        "seen_scenario_hashes": set(),
        "duplicate_scenario_ids": 0,
        "seen_row_hashes": set(),
        "duplicate_rows": 0,
    }


def _update_validation_state(state: Dict[str, Any], chunk: pd.DataFrame) -> None:
    if chunk.empty:
        return

    n_rows = len(chunk)
    state["total_records"] += n_rows

    # Full-row duplicate detection across chunks.
    row_hashes = _hash_row_values(chunk)
    seen_rows = state["seen_row_hashes"]
    for h in row_hashes:
        hv = int(h)
        if hv in seen_rows:
            state["duplicate_rows"] += 1
        else:
            seen_rows.add(hv)

    # Scenario ID duplicate detection.
    if "scenario_id" in chunk.columns:
        non_null_ids = chunk["scenario_id"].dropna()
        seen_ids = state["seen_scenario_hashes"]
        for digest in _hash_text_series(non_null_ids):
            if digest in seen_ids:
                state["duplicate_scenario_ids"] += 1
            else:
                seen_ids.add(digest)

    for col in chunk.columns:
        series = chunk[col]
        nulls = int(series.isna().sum())
        state["null_counts"][col] += nulls
        non_null = series.dropna()

        # Track unique values up to a safe cap to protect 7.86 GB RAM on 1.748M rows.
        if col not in state["unique_overflow"]:
            tracker = state["unique_trackers"][col]
            if col == "scenario_id":
                # scenario_id uniqueness is tracked via duplicate_scenario_ids.
                if len(tracker) < 5:
                    tracker.update(non_null.iloc[:5].astype(str).tolist())
                state["unique_overflow"].add(col)
            else:
                for val in non_null.unique().tolist():
                    tracker.add(val)
                    if len(tracker) > 50_000:
                        state["unique_overflow"].add(col)
                        break

        expected_type = EXPECTED_COLUMN_TYPES.get(col)
        if expected_type in {"integer", "float"}:
            if not pd.api.types.is_numeric_dtype(series):
                coerced = pd.to_numeric(non_null, errors="coerce")
                bad_types = int(coerced.isna().sum())
                if bad_types:
                    state["type_errors"][col] = state["type_errors"].get(col, 0) + bad_types
                numeric_vals = coerced.dropna().astype(float)
            else:
                numeric_vals = non_null.astype(float)
                if expected_type == "integer":
                    non_int = int(((numeric_vals % 1) != 0).sum())
                    if non_int:
                        state["type_errors"][col] = state["type_errors"].get(col, 0) + non_int

            if len(numeric_vals) > 0:
                stats = state["numeric_stats"][col]
                c_min = float(numeric_vals.min())
                c_max = float(numeric_vals.max())
                stats["count"] += len(numeric_vals)
                stats["sum"] += float(numeric_vals.sum())
                stats["sum_sq"] += float((numeric_vals ** 2).sum())
                stats["min"] = c_min if stats["min"] is None else min(stats["min"], c_min)
                stats["max"] = c_max if stats["max"] is None else max(stats["max"], c_max)

                if col in NON_NEGATIVE_FINANCIAL_COLUMNS:
                    neg = int((numeric_vals < 0).sum())
                    if neg:
                        state["negative_financial_counts"][col] = (
                            state["negative_financial_counts"].get(col, 0) + neg
                        )
                if col in PERCENTAGE_COLUMNS:
                    bad_pct = int(((numeric_vals < 0.0) | (numeric_vals > 100.0)).sum())
                    if bad_pct:
                        state["invalid_percentage_counts"][col] = (
                            state["invalid_percentage_counts"].get(col, 0) + bad_pct
                        )
                if col in NUMERIC_BOUNDARIES:
                    lo, hi = NUMERIC_BOUNDARIES[col]
                    mask = pd.Series(False, index=numeric_vals.index)
                    if lo is not None:
                        mask = mask | (numeric_vals < lo)
                    if hi is not None:
                        mask = mask | (numeric_vals > hi)
                    bad_bounds = int(mask.sum())
                    if bad_bounds:
                        state["invalid_boundary_counts"][col] = (
                            state["invalid_boundary_counts"].get(col, 0) + bad_bounds
                        )
        elif expected_type in {"string", "date_string"} and len(non_null) > 0:
            if not _is_string_dtype(series):
                state["type_errors"][col] = state["type_errors"].get(col, 0) + len(non_null)
            # Top values for categorical summary.
            vc = non_null.astype(str).value_counts().head(10)
            tv = state["top_value_counts"][col]
            for k, v in vc.items():
                tv[k] = tv.get(k, 0) + int(v)

            if expected_type == "date_string":
                invalid_dates = int((~non_null.astype(str).str.match(_DATE_PATTERN)).sum())
                state["invalid_date_count"] += invalid_dates
                state["observation_dates"].update(non_null.astype(str).unique().tolist())

    if "business_category" in chunk.columns:
        cats = set(chunk["business_category"].dropna().astype(str).unique().tolist())
        state["categories_present"].update(cats)
        state["unexpected_categories"].update(cats - EXPECTED_CATEGORY_NAMES)

    if "category_id" in chunk.columns:
        cids = chunk["category_id"].dropna().astype(str).str.strip()
        bad_cids = int((~cids.isin(EXPECTED_CATEGORY_IDS)).sum())
        state["invalid_category_id_count"] += bad_cids
        if "business_category" in chunk.columns:
            pairs = chunk[["category_id", "business_category"]].dropna().drop_duplicates()
            for cid, cname in pairs.itertuples(index=False):
                expected_name = PUNJAB_35_CATEGORIES.get(str(cid))
                if expected_name is not None and expected_name != str(cname):
                    state["category_id_name_mismatches"] += 1

    if "evidence_class" in chunk.columns:
        state["evidence_classes"].update(chunk["evidence_class"].dropna().astype(str).unique().tolist())
    if "verification_status" in chunk.columns:
        state["verification_statuses"].update(
            chunk["verification_status"].dropna().astype(str).unique().tolist()
        )
    if "locality_size_class" in chunk.columns:
        state["locality_size_classes"].update(
            chunk["locality_size_class"].dropna().astype(str).unique().tolist()
        )
    if "locality_id" in chunk.columns:
        lids = chunk["locality_id"].dropna().astype(str).str.strip()
        bad_lids = int((~lids.str.match(_LOCALITY_ID_PATTERN)).sum())
        state["invalid_locality_id_count"] += bad_lids
        if len(state["locality_ids_present"]) < 2000:
            state["locality_ids_present"].update(lids.unique().tolist()[:2000])

    # Financial accounting consistency diagnostics (non-destructive; never mutates raw data).
    fin_cols = {
        "monthly_sales_pkr",
        "monthly_cogs_pkr",
        "gross_margin_pct",
        "monthly_rent_pkr",
        "monthly_payroll_pkr",
        "monthly_utilities_pkr",
        "monthly_other_opex_pkr",
        "net_operating_profit_pkr",
    }
    if fin_cols.issubset(chunk.columns):
        sales = pd.to_numeric(chunk["monthly_sales_pkr"], errors="coerce")
        cogs = pd.to_numeric(chunk["monthly_cogs_pkr"], errors="coerce")
        gm_pct = pd.to_numeric(chunk["gross_margin_pct"], errors="coerce")
        rent = pd.to_numeric(chunk["monthly_rent_pkr"], errors="coerce")
        payroll = pd.to_numeric(chunk["monthly_payroll_pkr"], errors="coerce")
        utilities = pd.to_numeric(chunk["monthly_utilities_pkr"], errors="coerce")
        other_opex = pd.to_numeric(chunk["monthly_other_opex_pkr"], errors="coerce")
        nop = pd.to_numeric(chunk["net_operating_profit_pkr"], errors="coerce")

        valid_sc = sales.notna() & cogs.notna() & (sales > 0)
        state["cogs_exceeds_sales_count"] += int((valid_sc & (cogs > sales)).sum())
        if valid_sc.any():
            expected_gm = ((sales[valid_sc] - cogs[valid_sc]) / sales[valid_sc]) * 100.0
            gm_actual = gm_pct[valid_sc]
            gm_valid = gm_actual.notna()
            if gm_valid.any():
                state["gross_margin_mismatch_count"] += int(
                    ((expected_gm[gm_valid] - gm_actual[gm_valid]).abs() > 1.0).sum()
                )
        opex_valid = (
            sales.notna()
            & cogs.notna()
            & rent.notna()
            & payroll.notna()
            & utilities.notna()
            & other_opex.notna()
            & nop.notna()
        )
        if opex_valid.any():
            expected_nop = (
                sales[opex_valid]
                - cogs[opex_valid]
                - (rent[opex_valid] + payroll[opex_valid] + utilities[opex_valid] + other_opex[opex_valid])
            )
            state["operating_profit_mismatch_count"] += int(
                ((expected_nop - nop[opex_valid]).abs() > 5.0).sum()
            )


def _finalize_validation_report(
    state: Dict[str, Any],
    *,
    strict_categories: bool = True,
    target_col: Optional[str] = None,
    strict_financial_consistency: bool = False,
) -> Dict[str, Any]:
    columns = state["columns"]
    total_records = state["total_records"]
    col_set = set(columns)

    missing_columns = [col for col in REQUIRED_SCHEMA_COLUMNS if col not in col_set]
    unexpected_columns = [col for col in columns if col not in EXPECTED_COLUMN_SET]

    errors: List[str] = []
    warnings: List[str] = []

    if total_records == 0:
        errors.append("Dataset contains zero records.")
    if missing_columns:
        errors.append(f"Missing required schema columns: {missing_columns}")
    if unexpected_columns:
        errors.append(f"Unexpected columns outside {SCHEMA_VERSION}: {unexpected_columns}")
    if state["type_errors"]:
        errors.append(f"Column type validation failures: {state['type_errors']}")

    missing_value_summary: Dict[str, Dict[str, Any]] = {}
    for col in columns:
        nulls = state["null_counts"][col]
        pct = round((nulls / total_records) * 100.0, 4) if total_records > 0 else 0.0
        missing_value_summary[col] = {"null_count": nulls, "null_pct": pct}
        if col in NON_NULL_REQUIRED_COLUMNS and nulls > 0:
            errors.append(f"Required column '{col}' contains {nulls} null value(s).")

    if state["duplicate_scenario_ids"] > 0:
        errors.append(f"Found {state['duplicate_scenario_ids']} duplicate scenario_id value(s).")
    if state["duplicate_rows"] > 0:
        errors.append(f"Found {state['duplicate_rows']} duplicate record(s).")

    if state["negative_financial_counts"]:
        errors.append(f"Negative financial values detected: {state['negative_financial_counts']}")
    if state["invalid_percentage_counts"]:
        errors.append(f"Invalid percentage values outside [0, 100]: {state['invalid_percentage_counts']}")
    if state["invalid_boundary_counts"]:
        errors.append(f"Numeric boundary violations: {state['invalid_boundary_counts']}")
    if state["invalid_date_count"] > 0:
        errors.append(f"Invalid observation_date format in {state['invalid_date_count']} row(s).")
    if state["invalid_category_id_count"] > 0:
        errors.append(f"Invalid category_id format in {state['invalid_category_id_count']} row(s).")
    if state["invalid_locality_id_count"] > 0:
        errors.append(f"Invalid locality_id format in {state['invalid_locality_id_count']} row(s).")
    if state["category_id_name_mismatches"] > 0:
        errors.append(
            f"Found {state['category_id_name_mismatches']} category_id/business_category pair mismatch(es)."
        )

    fin_consistency = {
        "gross_margin_mismatch_count": state["gross_margin_mismatch_count"],
        "operating_profit_mismatch_count": state["operating_profit_mismatch_count"],
        "cogs_exceeds_sales_count": state["cogs_exceeds_sales_count"],
        "consistent": (
            state["gross_margin_mismatch_count"] == 0
            and state["operating_profit_mismatch_count"] == 0
        ),
    }
    if state["gross_margin_mismatch_count"] > 0:
        msg = f"Financial consistency check: {state['gross_margin_mismatch_count']} row(s) have gross_margin_pct differing from (sales - cogs)/sales * 100 by > 1.0%."
        if strict_financial_consistency:
            errors.append(msg)
        else:
            warnings.append(msg)
    if state["operating_profit_mismatch_count"] > 0:
        msg = f"Financial consistency check: {state['operating_profit_mismatch_count']} row(s) have net_operating_profit_pkr differing from sales - cogs - opex by > 5 PKR."
        if strict_financial_consistency:
            errors.append(msg)
        else:
            warnings.append(msg)

    unexpected_cats = sorted(state["unexpected_categories"])
    if unexpected_cats and strict_categories:
        errors.append(f"Unexpected business_category value(s): {unexpected_cats}")
    elif unexpected_cats:
        warnings.append(f"Unrecognized business_category value(s): {unexpected_cats}")

    bad_evidence = sorted(state["evidence_classes"] - ALLOWED_EVIDENCE_CLASSES)
    if bad_evidence:
        errors.append(f"Invalid evidence_class value(s): {bad_evidence}")
    bad_verif = sorted(state["verification_statuses"] - ALLOWED_VERIFICATION_STATUSES)
    if bad_verif:
        errors.append(f"Invalid verification_status value(s): {bad_verif}")
    bad_sizes = sorted(state["locality_size_classes"] - ALLOWED_LOCALITY_SIZE_CLASSES)
    if bad_sizes:
        errors.append(f"Invalid locality_size_class value(s): {bad_sizes}")

    # Constant columns (unique non-null count == 1).
    constant_columns: List[str] = []
    for col in columns:
        if col in state["unique_overflow"]:
            continue
        if len(state["unique_trackers"][col]) == 1:
            constant_columns.append(col)
    if constant_columns:
        warnings.append(f"Constant (zero-variance) columns detected: {constant_columns}")

    # source_record_id missingness analysis.
    src_nulls = state["null_counts"].get("source_record_id", 0)
    src_pct = round((src_nulls / total_records) * 100.0, 4) if total_records > 0 else 0.0
    src_entirely_missing = "source_record_id" in col_set and total_records > 0 and src_nulls == total_records
    if src_entirely_missing:
        warnings.append(
            "Column 'source_record_id' is 100% missing (expected for synthetic scenarios; preserved in raw data and excluded from ML features)."
        )

    # Provenance warnings.
    if "synthetic" in state["evidence_classes"] or "synthetic_not_verified" in state["verification_statuses"]:
        warnings.append(
            "Dataset contains synthetic_not_verified planning scenarios; never present as observed market evidence or ground-truth ML labels."
        )

    missing_cats = sorted(EXPECTED_CATEGORY_NAMES - state["categories_present"])
    if missing_cats and "business_category" in col_set:
        warnings.append(
            f"Dataset covers {len(state['categories_present'])}/{EXPECTED_CATEGORY_COUNT} expected categories (missing {len(missing_cats)})."
        )

    governance = resolve_feature_governance(
        target_col=target_col,
        constant_columns=constant_columns,
        available_columns=columns,
    )

    numeric_summary: Dict[str, Dict[str, float]] = {}
    for col, stats in state["numeric_stats"].items():
        cnt = stats["count"]
        if cnt > 0:
            mean = stats["sum"] / cnt
            variance = max(0.0, (stats["sum_sq"] / cnt) - (mean ** 2))
            numeric_summary[col] = {
                "count": cnt,
                "min": float(stats["min"]),
                "max": float(stats["max"]),
                "mean": round(mean, 4),
                "std": round(float(np.sqrt(variance)), 4),
            }

    unique_counts = {
        col: (total_records if col == "scenario_id" and state["duplicate_scenario_ids"] == 0 else (50_000 if col in state["unique_overflow"] else len(state["unique_trackers"][col])))
        for col in columns
    }

    return {
        "dataset_name": DATASET_NAME,
        "dataset_version": SCHEMA_VERSION,
        "feature_contract_version": FEATURE_CONTRACT_VERSION,
        "category_registry_version": EXPECTED_REGISTRY_VERSION,
        "valid": len(errors) == 0,
        "total_records": total_records,
        "total_columns": len(columns),
        "errors": errors,
        "warnings": warnings,
        "missing_columns": missing_columns,
        "unexpected_columns": unexpected_columns,
        "category_count": len(state["categories_present"]),
        "categories_present": sorted(state["categories_present"]),
        "missing_categories": missing_cats,
        "unexpected_categories": unexpected_cats,
        "duplicate_scenario_ids": state["duplicate_scenario_ids"],
        "duplicate_rows": state["duplicate_rows"],
        "missing_value_summary": missing_value_summary,
        "source_record_id_status": {
            "present": "source_record_id" in col_set,
            "null_count": src_nulls,
            "null_pct": src_pct,
            "entirely_missing": src_entirely_missing,
        },
        "constant_columns": constant_columns,
        "identifier_columns": governance["identifier_columns"],
        "metadata_columns": governance["metadata_columns"],
        "excluded_feature_columns": governance["excluded_feature_columns"],
        "allowed_feature_columns": governance["allowed_feature_columns"],
        "target_leakage_columns": governance["target_leakage_columns"],
        "numeric_summary": numeric_summary,
        "unique_counts": unique_counts,
        "top_value_counts": state["top_value_counts"],
        "provenance_summary": {
            "evidence_classes": sorted(state["evidence_classes"]),
            "verification_statuses": sorted(state["verification_statuses"]),
            "locality_size_classes": sorted(state["locality_size_classes"]),
            "locality_count_observed": len(state["locality_ids_present"]),
            "observation_dates": sorted(state["observation_dates"]),
        },
        "financial_consistency_summary": fin_consistency,
    }


def validate_scenario_dataframe(
    df: pd.DataFrame,
    *,
    strict_categories: bool = True,
    target_col: Optional[str] = None,
    strict_financial_consistency: bool = False,
) -> Dict[str, Any]:
    """Validate an in-memory DataFrame against the ``punjab-scenario-v1`` data contract."""
    columns = [str(col) for col in df.columns]
    state = _init_validation_state(columns)
    _update_validation_state(state, df)
    return _finalize_validation_report(
        state,
        strict_categories=strict_categories,
        target_col=target_col,
        strict_financial_consistency=strict_financial_consistency,
    )


def validate_scenario_csv(
    file_path: Path,
    *,
    chunksize: int = 20_000,
    strict_categories: bool = True,
    target_col: Optional[str] = None,
    strict_financial_consistency: bool = False,
) -> Dict[str, Any]:
    """Stream and validate a CSV file in chunks without loading the full dataset into RAM."""
    file_path = Path(file_path)
    header = pd.read_csv(file_path, nrows=0)
    columns = [str(col) for col in header.columns]
    state = _init_validation_state(columns)

    # Preserve string dtypes where appropriate while parsing numeric fields cleanly.
    dtype_overrides = {
        col: "object"
        for col, t in EXPECTED_COLUMN_TYPES.items()
        if col in columns and t in {"string", "date_string"}
    }
    for chunk in pd.read_csv(
        file_path,
        chunksize=chunksize,
        dtype=dtype_overrides,
        low_memory=False,
    ):
        _update_validation_state(state, chunk)

    return _finalize_validation_report(
        state,
        strict_categories=strict_categories,
        target_col=target_col,
        strict_financial_consistency=strict_financial_consistency,
    )


def detect_dataset_schema(columns: Iterable[str]) -> str:
    """Explicitly classify a column list as canonical, legacy FR-4, or unknown."""
    col_set = {str(col) for col in columns}
    if set(RAW_COLUMNS).issubset(col_set) or is_punjab_scenario_columns(col_set):
        if set(RAW_COLUMNS).issubset(col_set):
            return SCHEMA_VERSION
        return f"{SCHEMA_VERSION}-partial"
    legacy_markers = {
        "district",
        "business_category",
        "initial_capital_pkr",
        "monthly_operating_cost_pkr",
        "expected_monthly_revenue_pkr",
        "data_source",
    }
    if legacy_markers.issubset(col_set):
        return LEGACY_FR4_SCHEMA_VERSION
    return "unknown"


def adapt_legacy_fr4_to_punjab_contract(
    df: pd.DataFrame,
    *,
    observation_date: str = "2026-12-02",
) -> pd.DataFrame:
    """Explicit migration adapter from legacy 41-column synthetic FR-4 schema to ``punjab-scenario-v1``.

    Preserves explicit synthetic provenance, resolves categories strictly through
    the 35-category registry (never guessing unknown strings), and raises
    ``ValueError`` if required legacy columns are absent or contain invalid data.
    """
    detected = detect_dataset_schema(df.columns)
    if detected == SCHEMA_VERSION:
        return df.copy()
    if detected != LEGACY_FR4_SCHEMA_VERSION:
        raise ValueError(
            f"Cannot adapt dataset with unsupported or mixed schema '{detected}' to {SCHEMA_VERSION}."
        )

    required_legacy = {
        "district",
        "business_category",
        "shop_area_sqft",
        "estimated_monthly_rent_pkr",
        "initial_capital_pkr",
        "monthly_operating_cost_pkr",
        "expected_monthly_revenue_pkr",
        "estimated_monthly_profit_pkr",
    }
    missing = sorted(required_legacy - set(df.columns))
    if missing:
        raise ValueError(f"Legacy dataset is missing required migration columns: {missing}")

    resolved_cats = [
        canonicalize_category_value(str(val), allow_legacy_aliases=True)
        for val in df["business_category"].tolist()
    ]
    districts = df["district"].fillna("Lahore").astype(str).str.strip()
    sales = pd.to_numeric(df["expected_monthly_revenue_pkr"], errors="coerce").fillna(0.0).clip(lower=0.0).round().astype(int)
    op_cost = pd.to_numeric(df["monthly_operating_cost_pkr"], errors="coerce").fillna(0.0).clip(lower=0.0)
    rent = pd.to_numeric(df["estimated_monthly_rent_pkr"], errors="coerce").fillna(0.0).clip(lower=0.0).round().astype(int)
    capital = pd.to_numeric(df["initial_capital_pkr"], errors="coerce").fillna(0.0).clip(lower=0.0)
    area = pd.to_numeric(df["shop_area_sqft"], errors="coerce").fillna(400.0).clip(lower=1.0).round().astype(int)

    # Decompose legacy operating cost + capital proportionally using deterministic accounting identity
    cogs = (sales * 0.65).round().astype(int)
    non_rent_opex = (op_cost - rent).clip(lower=0.0)
    payroll = (non_rent_opex * 0.60).round().astype(int)
    utilities = (non_rent_opex * 0.15).round().astype(int)
    other_opex = (non_rent_opex - payroll - utilities).clip(lower=0.0).round().astype(int)
    gross_margin_pct = np.where(
        sales > 0,
        np.round(((sales - cogs) / sales) * 100.0, 2),
        0.0,
    )
    nop = (sales - cogs - (rent + payroll + utilities + other_opex)).round().astype(int)

    out = pd.DataFrame(
        {
            "scenario_id": [f"MIG-FR4-{i + 1:06d}" for i in range(len(df))],
            "category_id": [c["category_id"] for c in resolved_cats],
            "business_category": [c["display_name"] for c in resolved_cats],
            "business_subtype": (
                df["location_type"].fillna("Migrated FR-4 Sandbox").astype(str)
                if "location_type" in df.columns
                else "Migrated FR-4 Sandbox"
            ),
            "locality_id": districts.map(lambda d: f"PB-MIG-{re.sub(r'[^A-Z0-9]+', '_', d.upper()).strip('_')}"),
            "locality_name": (
                df["city_locality"].fillna(districts).astype(str)
                if "city_locality" in df.columns
                else districts
            ),
            "district": districts,
            "division": (
                df["administrative_region"].fillna(districts).astype(str)
                if "administrative_region" in df.columns
                else districts
            ),
            "locality_size_class": districts.map(
                lambda d: "Big" if d in {"Lahore", "Faisalabad", "Rawalpindi", "Multan", "Gujranwala"} else "Medium"
            ),
            "observation_date": observation_date,
            "business_area_sqft": area,
            "monthly_rent_pkr": rent,
            "security_advance_pkr": (rent * 3).astype(int),
            "fitout_setup_pkr": (capital * 0.25).round().astype(int),
            "equipment_setup_pkr": (capital * 0.25).round().astype(int),
            "opening_inventory_pkr": (capital * 0.30).round().astype(int),
            "licensing_registration_pkr": (capital * 0.02).round().astype(int),
            "working_capital_pkr": (capital * 0.18).round().astype(int),
            "staff_count": np.maximum(1, np.round(payroll / 35000.0).astype(int)),
            "monthly_payroll_pkr": payroll,
            "monthly_utilities_pkr": utilities,
            "monthly_other_opex_pkr": other_opex,
            "monthly_sales_pkr": sales,
            "monthly_cogs_pkr": cogs,
            "gross_margin_pct": gross_margin_pct,
            "net_operating_profit_pkr": nop,
            "source_record_id": np.nan,
            "evidence_class": "synthetic",
            "verification_status": "synthetic_not_verified",
            "scenario_generation_note": "Explicit migration adapter from v2.0-fr4-synthetic to punjab-scenario-v1 (synthetic only).",
        },
        columns=list(RAW_COLUMNS),
    )
    return out

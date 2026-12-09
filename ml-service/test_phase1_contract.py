"""Phase 1 — Data Contract & Data Governance tests for ``punjab-scenario-v1``.

Run with:
  .venv/Scripts/python.exe ml-service/test_phase1_contract.py
  python ml-service/test_phase1_contract.py
"""

import json
import sys
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd

ML_SERVICE_DIR = Path(__file__).resolve().parent
REPO_ROOT = ML_SERVICE_DIR.parent
sys.path.insert(0, str(ML_SERVICE_DIR))

from datasets.contract import (
    CATEGORY_FEATURES,
    DERIVED_FINANCIAL_FEATURES,
    EXPECTED_CATEGORY_COUNT,
    EXPECTED_COLUMN_COUNT,
    GEOGRAPHY_FEATURES,
    IDENTIFIER_COLUMNS,
    INVESTMENT_FEATURES,
    OPERATING_COST_FEATURES,
    PROVENANCE_METADATA_COLUMNS,
    PUNJAB_35_CATEGORIES,
    RAW_COLUMNS,
    REVENUE_FEATURES,
    SCHEMA_VERSION,
    get_data_contract,
    is_punjab_scenario_csv,
    resolve_feature_governance,
    validate_scenario_csv,
    validate_scenario_dataframe,
)


def check(label: str, condition: bool, detail: str = "") -> None:
    assert condition, f"FAIL: {label}{(' — ' + detail) if detail else ''}"
    print(f"PASS: {label}")


def _build_valid_fixture_df(num_rows: int = 35) -> pd.DataFrame:
    """Build a small deterministic fixture strictly for schema validation unit tests."""
    categories = sorted(PUNJAB_35_CATEGORIES.items())
    rows = []
    for idx in range(num_rows):
        cid, cname = categories[idx % len(categories)]
        size_cls = ("Big", "Medium", "Small")[idx % 3]
        obs_date = ("2026-12-02", "2026-12-03")[idx % 2]
        fitout = 20_000_000 + (idx % 3) * 1_000_000
        sales = 15_000_000 + idx * 100_000
        cogs = 9_000_000 + idx * 50_000
        gross_margin = round(((sales - cogs) / sales) * 100.0, 2)
        rows.append(
            {
                "scenario_id": f"PB-TEST-{idx + 1:05d}",
                "category_id": cid,
                "business_category": cname,
                "business_subtype": (
                    "standard small-format business scenario"
                    if idx % 2 == 0
                    else "medium-format urban scenario"
                ),
                "locality_id": f"PB-UL-{(idx % 3) + 1:03d}",
                "locality_name": f"Test Locality {(idx % 3) + 1}",
                "district": ("Lahore", "Rawalpindi", "Faisalabad")[idx % 3],
                "division": ("Lahore", "Rawalpindi", "Faisalabad")[idx % 3],
                "locality_size_class": size_cls,
                "observation_date": obs_date,
                "business_area_sqft": 250 + idx * 10,
                "monthly_rent_pkr": 200_000 + idx * 1000,
                "security_advance_pkr": 600_000 + idx * 3000,
                "fitout_setup_pkr": fitout,
                "equipment_setup_pkr": 1_500_000 + idx * 5000,
                "opening_inventory_pkr": 1_000_000 + idx * 4000,
                "licensing_registration_pkr": 25_000 + idx * 100,
                "working_capital_pkr": 800_000 + idx * 2000,
                "staff_count": 3 + (idx % 5),
                "monthly_payroll_pkr": 180_000 + idx * 2000,
                "monthly_utilities_pkr": 15_000 + idx * 500,
                "monthly_other_opex_pkr": 80_000 + idx * 1000,
                "monthly_sales_pkr": sales,
                "monthly_cogs_pkr": cogs,
                "gross_margin_pct": gross_margin,
                "net_operating_profit_pkr": sales - cogs - 500_000,
                "source_record_id": np.nan,
                "evidence_class": "synthetic" if idx % 2 == 0 else "hybrid",
                "verification_status": (
                    "synthetic_not_verified" if idx % 2 == 0 else "pending_verification"
                ),
                "scenario_generation_note": f"Fixture note {idx % 2}",
            }
        )
    return pd.DataFrame(rows, columns=list(RAW_COLUMNS))


def test_contract_structure_and_raw_preservation():
    contract = get_data_contract()
    check("schema version is punjab-scenario-v1", contract["schema_version"] == SCHEMA_VERSION)
    check("all 30 raw columns are defined", len(RAW_COLUMNS) == EXPECTED_COLUMN_COUNT == 30)
    check("all 35 categories are registered", len(PUNJAB_35_CATEGORIES) == EXPECTED_CATEGORY_COUNT == 35)
    check(
        "column groups cover all 30 raw columns exactly",
        {c for cols in contract["column_groups"].values() for c in cols} == set(RAW_COLUMNS),
    )

    df = _build_valid_fixture_df(35)
    original_cols = list(df.columns)
    report = validate_scenario_dataframe(df)
    check("valid 35-category fixture passes validation", report["valid"] is True, str(report["errors"]))
    check("original raw columns preserved untouched", list(df.columns) == original_cols)
    check("category_count equals 35", report["category_count"] == 35)


def test_missing_and_unexpected_columns():
    df = _build_valid_fixture_df(10)

    missing_df = df.drop(columns=["working_capital_pkr"])
    missing_report = validate_scenario_dataframe(missing_df, strict_categories=False)
    check(
        "missing column is detected and invalidates report",
        missing_report["valid"] is False
        and "working_capital_pkr" in missing_report["missing_columns"],
    )

    extra_df = df.copy()
    extra_df["unexpected_extra_col"] = 123
    extra_report = validate_scenario_dataframe(extra_df, strict_categories=False)
    check(
        "unexpected column is detected and invalidates report",
        extra_report["valid"] is False
        and "unexpected_extra_col" in extra_report["unexpected_columns"],
    )


def test_duplicate_scenario_ids_and_rows():
    df = _build_valid_fixture_df(10)
    dup_id_df = df.copy()
    dup_id_df.loc[1, "scenario_id"] = dup_id_df.loc[0, "scenario_id"]
    dup_id_report = validate_scenario_dataframe(dup_id_df, strict_categories=False)
    check(
        "duplicate scenario_id is detected",
        dup_id_report["valid"] is False and dup_id_report["duplicate_scenario_ids"] == 1,
    )

    dup_row_df = pd.concat([df, df.iloc[[0]]], ignore_index=True)
    dup_row_report = validate_scenario_dataframe(dup_row_df, strict_categories=False)
    check(
        "duplicate full record is detected",
        dup_row_report["valid"] is False
        and dup_row_report["duplicate_rows"] == 1
        and dup_row_report["duplicate_scenario_ids"] == 1,
    )


def test_missing_source_record_id_and_constant_columns():
    df = _build_valid_fixture_df(10)
    df["fitout_setup_pkr"] = 20_000_000  # force constant column
    report = validate_scenario_dataframe(df, strict_categories=False)
    check(
        "100% missing source_record_id is reported without invalidating raw schema",
        report["valid"] is True
        and report["source_record_id_status"]["entirely_missing"] is True
        and report["source_record_id_status"]["null_pct"] == 100.0,
    )
    check(
        "constant column is detected and excluded from ML features",
        "fitout_setup_pkr" in report["constant_columns"]
        and "fitout_setup_pkr" in report["excluded_feature_columns"],
    )


def test_invalid_numeric_values_and_percentages():
    df = _build_valid_fixture_df(10)

    neg_df = df.copy()
    neg_df.loc[0, "monthly_rent_pkr"] = -5000
    neg_report = validate_scenario_dataframe(neg_df, strict_categories=False)
    check(
        "negative financial value is rejected",
        neg_report["valid"] is False
        and any("Negative financial values" in err for err in neg_report["errors"]),
    )

    bad_type_df = df.copy()
    bad_type_df["monthly_sales_pkr"] = bad_type_df["monthly_sales_pkr"].astype(object)
    bad_type_df.loc[0, "monthly_sales_pkr"] = "not-a-number"
    bad_type_report = validate_scenario_dataframe(bad_type_df, strict_categories=False)
    check(
        "non-numeric value in numeric column is rejected",
        bad_type_report["valid"] is False
        and any("type validation" in err.lower() for err in bad_type_report["errors"]),
    )

    bad_pct_df = df.copy()
    bad_pct_df.loc[0, "gross_margin_pct"] = 125.5
    bad_pct_df.loc[1, "gross_margin_pct"] = -2.0
    bad_pct_report = validate_scenario_dataframe(bad_pct_df, strict_categories=False)
    check(
        "invalid percentage outside [0, 100] is rejected",
        bad_pct_report["valid"] is False
        and any("percentage" in err.lower() for err in bad_pct_report["errors"]),
    )


def test_category_coverage_and_consistency():
    df = _build_valid_fixture_df(10)
    partial_report = validate_scenario_dataframe(df, strict_categories=True)
    check(
        "partial category coverage warns cleanly when all categories are valid",
        partial_report["valid"] is True
        and partial_report["category_count"] == 10
        and len(partial_report["missing_categories"]) == 25,
    )

    bad_cat_df = df.copy()
    bad_cat_df.loc[0, "business_category"] = "Unapproved Fake Category"
    bad_cat_report = validate_scenario_dataframe(bad_cat_df, strict_categories=True)
    check(
        "unexpected business_category fails validation",
        bad_cat_report["valid"] is False
        and "Unapproved Fake Category" in bad_cat_report["unexpected_categories"],
    )


def test_feature_governance_and_target_leakage():
    gov_profit = resolve_feature_governance(
        target_col="net_operating_profit_pkr",
        constant_columns=["fitout_setup_pkr"],
    )
    for col in IDENTIFIER_COLUMNS + PROVENANCE_METADATA_COLUMNS + ("fitout_setup_pkr",):
        check(f"{col} excluded from ML features", col in gov_profit["excluded_feature_columns"])
    for leaked in ("monthly_sales_pkr", "monthly_cogs_pkr", "gross_margin_pct", "monthly_payroll_pkr"):
        check(
            f"net_operating_profit_pkr target excludes leaked input {leaked}",
            leaked in gov_profit["target_leakage_columns"]
            and leaked not in gov_profit["allowed_feature_columns"],
        )
    for retained in ("business_category", "district", "business_area_sqft", "equipment_setup_pkr"):
        check(
            f"non-leaked feature {retained} retained for net_operating_profit_pkr",
            retained in gov_profit["allowed_feature_columns"],
        )

    gov_margin = resolve_feature_governance(target_col="gross_margin_pct")
    check(
        "gross_margin_pct target excludes sales/cogs/profit but retains opex features",
        "monthly_sales_pkr" in gov_margin["target_leakage_columns"]
        and "monthly_rent_pkr" in gov_margin["allowed_feature_columns"],
    )

    # Ensure feature group definitions cover expected sets cleanly.
    check(
        "feature groups partition non-identifier/non-metadata columns",
        set(GEOGRAPHY_FEATURES)
        | set(CATEGORY_FEATURES)
        | set(INVESTMENT_FEATURES)
        | set(OPERATING_COST_FEATURES)
        | set(REVENUE_FEATURES)
        | set(DERIVED_FINANCIAL_FEATURES)
        == set(RAW_COLUMNS) - set(IDENTIFIER_COLUMNS) - set(PROVENANCE_METADATA_COLUMNS),
    )


def test_chunked_csv_and_batch1_validation():
    df = _build_valid_fixture_df(35)
    with tempfile.TemporaryDirectory() as tmp:
        csv_path = Path(tmp) / "scenario_fixture.csv"
        df.to_csv(csv_path, index=False)
        check("CSV header detector identifies punjab-scenario-v1", is_punjab_scenario_csv(csv_path))
        chunked_report = validate_scenario_csv(csv_path, chunksize=10)
        check(
            "chunked CSV validation matches dataframe record count",
            chunked_report["valid"] is True and chunked_report["total_records"] == 35,
        )

    batch1_path = (
        REPO_ROOT
        / "Punjab_Full_Dataset_1_748_000_Complete"
        / "Punjab_Dataset_Part_01_of_20.csv"
    )
    if batch1_path.exists():
        batch1_report = validate_scenario_csv(batch1_path, chunksize=20_000)
        check("Batch 1 CSV detected as punjab-scenario-v1", is_punjab_scenario_csv(batch1_path))
        check("Batch 1 CSV passes contract validation", batch1_report["valid"] is True, str(batch1_report["errors"]))
        check("Batch 1 total_records == 87400", batch1_report["total_records"] == 87400)
        check("Batch 1 total_columns == 30", batch1_report["total_columns"] == 30)
        check("Batch 1 category_count == 35", batch1_report["category_count"] == 35)
        check("Batch 1 duplicate_scenario_ids == 0", batch1_report["duplicate_scenario_ids"] == 0)
        check("Batch 1 duplicate_rows == 0", batch1_report["duplicate_rows"] == 0)
        check(
            "Batch 1 source_record_id is 100% missing and excluded",
            batch1_report["source_record_id_status"]["entirely_missing"] is True
            and "source_record_id" in batch1_report["excluded_feature_columns"],
        )
        print("\n=== BATCH 1 MEASURED VALIDATION SUMMARY ===")
        print(json.dumps({
            "dataset_version": batch1_report["dataset_version"],
            "valid": batch1_report["valid"],
            "total_records": batch1_report["total_records"],
            "total_columns": batch1_report["total_columns"],
            "category_count": batch1_report["category_count"],
            "duplicate_scenario_ids": batch1_report["duplicate_scenario_ids"],
            "duplicate_rows": batch1_report["duplicate_rows"],
            "constant_columns": batch1_report["constant_columns"],
            "identifier_columns": batch1_report["identifier_columns"],
            "excluded_feature_columns": batch1_report["excluded_feature_columns"],
            "allowed_feature_columns": batch1_report["allowed_feature_columns"],
            "source_record_id_status": batch1_report["source_record_id_status"],
            "provenance_summary": batch1_report["provenance_summary"],
            "errors": batch1_report["errors"],
            "warnings": batch1_report["warnings"],
        }, indent=2))
    else:
        print("INFO: Batch 1 CSV not found at expected path; skipped live Batch 1 check.")


def test_manager_integration():
    try:
        from datasets.manager import inspect_dataset
        from datasets.sample_dataset_generator import save_sample_dataset
    except ImportError as exc:
        print(f"INFO: Skipping manager.inspect_dataset integration in this env ({exc})")
        return

    df = _build_valid_fixture_df(35)
    with tempfile.TemporaryDirectory() as tmp:
        csv_path = Path(tmp) / "scenario_manager_fixture.csv"
        df.to_csv(csv_path, index=False)
        report = inspect_dataset(csv_path)
        check("manager.inspect_dataset detects schema_version punjab-scenario-v1", report["schema_version"] == SCHEMA_VERSION)
        check("manager.inspect_dataset counts 35 rows and 30 columns", report["row_count"] == 35 and report["column_count"] == 30)
        check("manager.inspect_dataset sets approved_for_production False", report["approved_for_production"] is False)
        check("manager.inspect_dataset attaches contract_report", report["data_quality_report"]["contract_report"]["valid"] is True)
        check("manager.inspect_dataset leaves target_column None when absent", report["target_column"] is None)

        legacy_path = Path(tmp) / "legacy_synthetic.csv"
        save_sample_dataset(legacy_path, num_samples=25, random_seed=3)
        legacy_report = inspect_dataset(legacy_path)
        check(
            "manager.inspect_dataset preserves 41-column synthetic sandbox inspection",
            legacy_report["row_count"] == 25
            and legacy_report["column_count"] == 41
            and legacy_report["data_source"] == "synthetic"
            and legacy_report["target_column"] == "feasibility_class",
        )


def run_test() -> None:
    print("\n================ PHASE 1 DATA CONTRACT & GOVERNANCE TESTS ================")
    test_contract_structure_and_raw_preservation()
    test_missing_and_unexpected_columns()
    test_duplicate_scenario_ids_and_rows()
    test_missing_source_record_id_and_constant_columns()
    test_invalid_numeric_values_and_percentages()
    test_category_coverage_and_consistency()
    test_feature_governance_and_target_leakage()
    test_chunked_csv_and_batch1_validation()
    test_manager_integration()
    print("================ ALL PHASE 1 CONTRACT TESTS PASSED ================\n")


if __name__ == "__main__":
    run_test()

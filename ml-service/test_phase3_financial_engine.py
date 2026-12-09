"""Phase 3 tests: financial-engine-v1 (Python mirror).

Run from the repository root:
    .venv/Scripts/python.exe ml-service/test_phase3_financial_engine.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
ML_SERVICE_DIR = REPO_ROOT / "ml-service"
sys.path.insert(0, str(ML_SERVICE_DIR))

from finance.engine import calculate_financial_feasibility  # noqa: E402

FAILURES = []


def check(label: str, condition: bool, detail: str = "") -> None:
    if condition:
        print(f"PASS: {label}")
        return
    message = f"FAIL: {label}" + (f" — {detail}" if detail else "")
    FAILURES.append(message)
    print(message)


def metric_value(result: dict, field: str):
    return result[field]["value"]


def metric_status(result: dict, field: str):
    return result[field]["status"]


def risk_status(result: dict, indicator_id: str):
    for item in result["risk_indicators"]:
        if item["id"] == indicator_id:
            return item["status"]
    raise AssertionError(f"missing risk indicator {indicator_id}")


fixtures = json.loads(
    (REPO_ROOT / "tests" / "fixtures" / "phase3-financial-fixtures.json").read_text(
        encoding="utf-8"
    )
)
registry = json.loads(
    (REPO_ROOT / "config" / "category-registry" / "punjab-categories-v1.json").read_text(
        encoding="utf-8"
    )
)
risk_rules = json.loads(
    (REPO_ROOT / "config" / "financial-risk-rules-v1.json").read_text(encoding="utf-8")
)

print("\n================ PHASE 3 FINANCIAL ENGINE (PYTHON) ================")

# 1. Hand-calculated fixtures.
results = {}
for name, scenario in fixtures.items():
    result = calculate_financial_feasibility(scenario["input"])
    results[name] = result
    check(f"{name}: version is financial-engine-v1", result["calculation_version"] == "financial-engine-v1")
    check(f"{name}: currency is PKR", result["currency"] == "PKR")
    for key, expected in scenario["expected"].items():
        if key in ("risks", "missing_inputs"):
            continue
        if key == "category_id":
            check(f"{name}: category_id", result["category"]["category_id"] == expected)
            continue
        if key == "resolved_from":
            check(f"{name}: resolved_from", result["category"]["resolved_from"] == expected)
            continue
        if key == "calculation_status":
            check(f"{name}: calculation_status", result["calculation_status"] == expected)
            continue
        if key.endswith("_status"):
            aliases = {
                "cash_runway_status": "cash_runway_months",
                "break_even_status": "break_even_revenue_pkr",
                "annualized_roi_status": "annualized_roi_pct",
                "gross_margin_status": "gross_margin_pct",
                "gross_profit_status": "gross_profit_pkr",
                "monthly_operating_profit_status": "monthly_operating_profit_pkr",
            }
            field = aliases.get(key, key[: -len("_status")])
            check(f"{name}: {field} status", metric_status(result, field) == expected, repr(metric_status(result, field)))
            continue
        check(f"{name}: {key}", metric_value(result, key) == expected, repr(metric_value(result, key)))
    if "missing_inputs" in scenario["expected"]:
        check(
            f"{name}: missing_inputs",
            result["missing_inputs"] == scenario["expected"]["missing_inputs"],
            repr(result["missing_inputs"]),
        )
    for indicator_id, expected in scenario["expected"].get("risks", {}).items():
        check(
            f"{name}: risk {indicator_id}",
            risk_status(result, indicator_id) == expected,
            risk_status(result, indicator_id),
        )

# 2. Missing/invalid/zero-denominator behavior.
invalid_sales = calculate_financial_feasibility(
    {**fixtures["base_physical"]["input"], "monthly_sales_pkr": -1}
)
check("negative sales are invalid", "monthly_sales_pkr" in invalid_sales["invalid_inputs"])
check("invalid sales make the calculation incomplete", invalid_sales["calculation_status"] == "incomplete")
check(
    "invalid sales make gross profit unavailable",
    invalid_sales["gross_profit_pkr"]["status"] == "unavailable_invalid_input",
)

unknown = calculate_financial_feasibility(
    {
        **fixtures["base_physical"]["input"],
        "category_id": "BIZ-999",
        "business_category": "Unknown category",
    }
)
check(
    "unknown category is invalid",
    "business_category/category_id" in unknown["invalid_inputs"],
)
check("unknown category is incomplete", unknown["calculation_status"] == "incomplete")

missing_all = calculate_financial_feasibility({})
check("empty input is incomplete", missing_all["calculation_status"] == "incomplete")
check("empty input reports missing fields", len(missing_all["missing_inputs"]) > 0)
check(
    "empty input keeps initial investment unavailable",
    missing_all["initial_investment_pkr"]["status"] == "unavailable_missing_input",
)

# 3. All 35 categories.
all_fields = {
    "business_area_sqft": 1000,
    "security_advance_pkr": 200000,
    "fitout_setup_pkr": 500000,
    "equipment_setup_pkr": 300000,
    "opening_inventory_pkr": 400000,
    "licensing_registration_pkr": 50000,
    "working_capital_pkr": 600000,
    "monthly_rent_pkr": 100000,
    "staff_count": 4,
    "monthly_payroll_pkr": 200000,
    "monthly_utilities_pkr": 30000,
    "monthly_other_opex_pkr": 20000,
    "monthly_sales_pkr": 1000000,
    "monthly_cogs_pkr": 600000,
    "input_source": "user_supplied",
    "evidence_class": "user_declared",
    "verification_status": "unverified",
    "estimate_status": "estimate",
}
check("registry contains 35 categories", len(registry["categories"]) == 35)
for category in registry["categories"]:
    result = calculate_financial_feasibility(
        {"category_id": category["category_id"], **all_fields}
    )
    check(
        f"{category['category_id']} resolves and calculates",
        result["category"]["category_id"] == category["category_id"]
        and result["category"]["display_name"] == category["display_name"]
        and result["calculation_status"] == "complete"
        and result["missing_inputs"] == [],
    )

# 4. Optional category inputs follow the registry.
online = results["online_optional_premises"]
check("online category is BIZ-032", online["category"]["category_id"] == "BIZ-032")
check("online initial investment excludes omitted optional premises", metric_value(online, "initial_investment_pkr") == 1350000)
check("online fixture has no missing required inputs", online["missing_inputs"] == [])
check(
    "omitted optional components are disclosed",
    any("Category-optional" in line for line in online["assumptions"]),
)

# 5. Provenance and risk metadata.
check(
    "verified provenance does not trigger unverified-assumptions risk",
    risk_status(results["verified_provenance"], "unverified_assumptions") == "not_triggered",
)
check(
    "unverified provenance triggers the assumption risk",
    risk_status(results["base_physical"], "unverified_assumptions") == "triggered",
)
for name, result in results.items():
    check(
        f"{name}: every risk indicator is provisional and versioned",
        all(
            item["provisional"] is True and item["rule_version"] == risk_rules["version"]
            for item in result["risk_indicators"]
        ),
    )

# 6. Contract shape.
required_keys = {
    "calculation_version",
    "currency",
    "category",
    "initial_investment_pkr",
    "monthly_fixed_operating_cost_pkr",
    "gross_profit_pkr",
    "gross_margin_pct",
    "monthly_operating_profit_pkr",
    "break_even_revenue_pkr",
    "annualized_roi_pct",
    "cash_runway_months",
    "risk_indicators",
    "missing_inputs",
    "invalid_inputs",
    "assumptions",
    "provenance",
    "calculation_status",
}
check(
    "output contract contains every Phase 3 field",
    required_keys <= set(results["base_physical"].keys()),
)
check(
    "provenance contains all four required fields",
    set(results["base_physical"]["provenance"].keys())
    >= {"input_source", "evidence_class", "verification_status", "estimate_status"},
)

if FAILURES:
    print(f"\n{len(FAILURES)} Phase 3 Python check(s) failed.")
    raise SystemExit(1)

print("\nAll Phase 3 Python financial engine checks passed.")

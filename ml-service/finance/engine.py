"""Financial Feasibility Engine v1 (deterministic, PKR) — Python mirror.

The authoritative implementation is ``src/lib/finance/engine.ts``. This module
mirrors its formulas for ML-service consumers and is covered by cross-language
parity tests. It uses explicit user-supplied inputs only and never invents
category medians, market assumptions, demand, or ROI guarantees.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Dict, Iterable, List, Mapping, Optional, Set, Tuple

from datasets import category_registry

FINANCIAL_ENGINE_VERSION = "financial-engine-v1"
FINANCIAL_CURRENCY = "PKR"

REPO_ROOT = Path(__file__).resolve().parents[2]
RISK_RULES_PATH = REPO_ROOT / "config" / "financial-risk-rules-v1.json"

INITIAL_INVESTMENT_FIELDS: Tuple[str, ...] = (
    "security_advance_pkr",
    "fitout_setup_pkr",
    "equipment_setup_pkr",
    "opening_inventory_pkr",
    "licensing_registration_pkr",
    "working_capital_pkr",
)
FIXED_OPEX_FIELDS: Tuple[str, ...] = (
    "monthly_rent_pkr",
    "monthly_payroll_pkr",
    "monthly_utilities_pkr",
    "monthly_other_opex_pkr",
)
PKR_FIELDS: Tuple[str, ...] = INITIAL_INVESTMENT_FIELDS + FIXED_OPEX_FIELDS + (
    "monthly_sales_pkr",
    "monthly_cogs_pkr",
)
ALL_FINANCE_FIELDS: Tuple[str, ...] = PKR_FIELDS + ("staff_count", "business_area_sqft")


def _load_risk_rules() -> Dict[str, Any]:
    with RISK_RULES_PATH.open("r", encoding="utf-8") as handle:
        return json.load(handle)


RISK_RULES = _load_risk_rules()


def round2(value: float) -> float:
    """Match the TypeScript engine's half-up rounding for positive and negative values."""
    return math.floor(value * 100 + 0.5) / 100


def format_number(value: float) -> str:
    """Format a number the way JavaScript's template literal does (no ``.0`` suffix)."""
    rounded = round2(value)
    if rounded == int(rounded):
        return str(int(rounded))
    return repr(rounded)


def _metric(
    label: str,
    unit: str,
    formula: str,
    value: Optional[float],
    status: str,
    notes: Optional[List[str]] = None,
) -> Dict[str, Any]:
    return {
        "value": value,
        "status": status,
        "unit": unit,
        "label": label,
        "formula": formula,
        "notes": list(notes or []),
    }


def _indicator(
    indicator_id: str,
    label: str,
    status: str,
    severity: str,
    threshold: Optional[float],
    threshold_unit: Optional[str],
    observed: Optional[float],
    message: str,
) -> Dict[str, Any]:
    return {
        "id": indicator_id,
        "label": label,
        "status": status,
        "severity": severity,
        "threshold": threshold,
        "threshold_unit": threshold_unit,
        "observed_value": observed,
        "message": message,
        "provisional": RISK_RULES.get("status") != "approved",
        "rule_version": RISK_RULES.get("version"),
    }


def _unique(values: Iterable[str]) -> List[str]:
    seen: Set[str] = set()
    result: List[str] = []
    for value in values:
        if value not in seen:
            seen.add(value)
            result.append(value)
    return result


def _matched_by(category: Mapping[str, Any], raw: str) -> str:
    text = raw.strip()
    if text.upper() == category["category_id"]:
        return "category_id"
    if category_registry.get_category_by_slug(text) is not None:
        return "slug"
    target = category_registry.normalize_category_name(text)
    if target == category_registry.normalize_category_name(category["display_name"]):
        return "display_name"
    return "legacy_name"


def _resolve_category_context(data: Mapping[str, Any]) -> Tuple[Dict[str, Any], Optional[str]]:
    candidates = [
        data.get("category_id"),
        data.get("business_category"),
    ]
    for candidate in candidates:
        if isinstance(candidate, str) and candidate.strip():
            resolved = category_registry.resolve_category(candidate)
            if resolved is not None:
                return (
                    {
                        "category_id": resolved["category_id"],
                        "display_name": resolved["display_name"],
                        "input_profile_id": resolved["input_profile_id"],
                        "resolved_from": _matched_by(resolved, candidate),
                    },
                    resolved["category_id"],
                )
    raw_id = data.get("category_id") if isinstance(data.get("category_id"), str) else None
    raw_name = data.get("business_category") if isinstance(data.get("business_category"), str) else None
    ref = next(
        (
            candidate
            for candidate in candidates
            if isinstance(candidate, str) and candidate.strip()
        ),
        None,
    )
    return (
        {
            "category_id": raw_id,
            "display_name": raw_name,
            "input_profile_id": None,
            "resolved_from": None,
        },
        ref,
    )


def _normalize_provenance(data: Mapping[str, Any]) -> Dict[str, Any]:
    notes: List[str] = []
    source = str(data.get("input_source") or "unknown")
    evidence = str(data.get("evidence_class") or "unknown")
    verification = str(data.get("verification_status") or "unknown")
    estimate = str(data.get("estimate_status") or "unknown")
    if not data.get("input_source"):
        notes.append("input_source missing; treated as unknown.")
    if not data.get("evidence_class"):
        notes.append("evidence_class missing; treated as unknown.")
    if not data.get("verification_status"):
        notes.append("verification_status missing; treated as unknown.")
    if not data.get("estimate_status"):
        notes.append("estimate_status missing; treated as unknown.")
    return {
        "input_source": source,
        "evidence_class": evidence,
        "verification_status": verification,
        "estimate_status": estimate,
        "notes": notes,
    }


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _read_number(
    field: str,
    raw: Any,
    required: bool,
    missing: List[str],
    invalid: List[str],
) -> Dict[str, Any]:
    if raw is None or raw == "":
        if required:
            missing.append(field)
        return {"value": None, "present": False, "invalid": False}
    if not _is_number(raw):
        invalid.append(field)
        return {"value": None, "present": True, "invalid": True}
    if field == "staff_count":
        if not float(raw).is_integer() or raw < 0:
            invalid.append(field)
            return {"value": None, "present": True, "invalid": True}
        return {"value": int(raw), "present": True, "invalid": False}
    if field == "business_area_sqft":
        if raw <= 0:
            invalid.append(field)
            return {"value": None, "present": True, "invalid": True}
        return {"value": float(raw), "present": True, "invalid": False}
    if raw < 0:
        invalid.append(field)
        return {"value": None, "present": True, "invalid": True}
    return {"value": float(raw), "present": True, "invalid": False}


def _sum_fields(fields: Iterable[str], values: Mapping[str, Mapping[str, Any]]) -> float:
    return float(sum((values[field]["value"] or 0) for field in fields))


def calculate_financial_feasibility(data: Mapping[str, Any]) -> Dict[str, Any]:
    """Calculate the deterministic Phase 3 contract for one business scenario."""
    missing: List[str] = []
    invalid: List[str] = []
    assumptions: List[str] = [
        f"Deterministic calculation only; {FINANCIAL_ENGINE_VERSION} uses explicit inputs and no market assumptions.",
        "No category rent/sales/margin/demand/ROI defaults are invented.",
        "monthly_operating_profit_pkr is operating profit before tax, financing, and depreciation (not net profit).",
        "annualized_roi_pct is annualized operating ROI from current monthly operating profit; it is not a guaranteed return or payback promise.",
        "cash_runway_months uses working_capital_pkr and monthly cash burn = max(monthly_fixed_operating_cost_pkr + monthly_cogs_pkr - monthly_sales_pkr, 0); profit is not confused with cash flow.",
        "gross_margin_pct is used as the contribution-margin proxy for break-even and low-contribution-margin checks because no separate variable-cost breakdown is supplied.",
        f"Risk thresholds are {RISK_RULES.get('status')} ({RISK_RULES.get('version')}) and do not produce a production-approved feasibility label.",
    ]

    category, category_ref = _resolve_category_context(data)
    provenance = _normalize_provenance(data)

    profile = (
        category_registry.get_category_input_profile(category_ref)
        if category_ref
        else None
    )
    if category_ref and profile is None:
        invalid.append("business_category/category_id")
        assumptions.append(
            "Category could not be resolved to the Punjab category registry; all financial fields were treated as required."
        )
    elif not category_ref:
        assumptions.append(
            "No category was supplied; all financial fields were treated as required and category-specific checks were skipped."
        )

    required_fields: Set[str] = set(
        profile["required_financial_inputs"] if profile else ALL_FINANCE_FIELDS
    )
    optional_fields: Set[str] = set(
        profile["optional_financial_inputs"] if profile else []
    )

    values: Dict[str, Dict[str, Any]] = {}
    for field in PKR_FIELDS:
        values[field] = _read_number(
            field, data.get(field), field in required_fields, missing, invalid
        )
    _read_number(
        "staff_count", data.get("staff_count"), "staff_count" in required_fields, missing, invalid
    )
    _read_number(
        "business_area_sqft",
        data.get("business_area_sqft"),
        "business_area_sqft" in required_fields,
        missing,
        invalid,
    )

    initial_required = [field for field in INITIAL_INVESTMENT_FIELDS if field in required_fields]
    initial_optional = [
        field
        for field in INITIAL_INVESTMENT_FIELDS
        if field in optional_fields and values[field]["present"]
    ]
    initial_omitted = [
        field
        for field in INITIAL_INVESTMENT_FIELDS
        if field in optional_fields and not values[field]["present"]
    ]

    if any(values[field]["invalid"] for field in initial_required + initial_optional):
        initial_investment = _metric(
            "Initial investment",
            "PKR",
            "sum of required initial-investment components plus any supplied category-optional components",
            None,
            "unavailable_invalid_input",
            ["One or more initial investment inputs are invalid."],
        )
    elif any(not values[field]["present"] for field in initial_required):
        initial_investment = _metric(
            "Initial investment",
            "PKR",
            "sum of required initial-investment components plus any supplied category-optional components",
            None,
            "unavailable_missing_input",
            ["All required initial investment components must be supplied."],
        )
    else:
        total = _sum_fields(initial_required + initial_optional, values)
        notes = (
            [
                "Category-optional initial-investment components omitted (not imputed): "
                + ", ".join(initial_omitted)
                + "."
            ]
            if initial_omitted
            else []
        )
        initial_investment = _metric(
            "Initial investment",
            "PKR",
            "sum of required initial-investment components plus any supplied category-optional components",
            round2(total),
            "calculated",
            notes,
        )

    fixed_required = [field for field in FIXED_OPEX_FIELDS if field in required_fields]
    fixed_optional = [
        field
        for field in FIXED_OPEX_FIELDS
        if field in optional_fields and values[field]["present"]
    ]
    fixed_omitted = [
        field
        for field in FIXED_OPEX_FIELDS
        if field in optional_fields and not values[field]["present"]
    ]

    if any(values[field]["invalid"] for field in fixed_required + fixed_optional):
        fixed_operating_cost = _metric(
            "Monthly fixed operating cost",
            "PKR",
            "sum of required fixed-operating-cost components plus any supplied category-optional components",
            None,
            "unavailable_invalid_input",
            ["One or more fixed operating cost inputs are invalid."],
        )
    elif any(not values[field]["present"] for field in fixed_required):
        fixed_operating_cost = _metric(
            "Monthly fixed operating cost",
            "PKR",
            "sum of required fixed-operating-cost components plus any supplied category-optional components",
            None,
            "unavailable_missing_input",
            ["All required fixed operating cost components must be supplied."],
        )
    else:
        total = _sum_fields(fixed_required + fixed_optional, values)
        notes = (
            [
                "Category-optional operating-cost components omitted (not imputed): "
                + ", ".join(fixed_omitted)
                + "."
            ]
            if fixed_omitted
            else []
        )
        fixed_operating_cost = _metric(
            "Monthly fixed operating cost",
            "PKR",
            "sum of required fixed-operating-cost components plus any supplied category-optional components",
            round2(total),
            "calculated",
            notes,
        )

    # Surface omitted category-optional components in the top-level assumptions
    # too, matching the TypeScript engine exactly.
    if initial_omitted:
        assumptions.append(
            "Category-optional initial-investment components omitted (not imputed): "
            + ", ".join(initial_omitted)
            + "."
        )
    if fixed_omitted:
        assumptions.append(
            "Category-optional operating-cost components omitted (not imputed): "
            + ", ".join(fixed_omitted)
            + "."
        )

    sales = values["monthly_sales_pkr"]
    cogs = values["monthly_cogs_pkr"]
    if sales["invalid"] or cogs["invalid"]:
        gross_profit = _metric(
            "Gross profit", "PKR", "monthly_sales_pkr - monthly_cogs_pkr", None,
            "unavailable_invalid_input", ["Sales or COGS input is invalid."],
        )
        gross_margin = _metric(
            "Gross margin", "percent",
            "((monthly_sales_pkr - monthly_cogs_pkr) / monthly_sales_pkr) * 100",
            None, "unavailable_invalid_input", ["Sales or COGS input is invalid."],
        )
    elif not sales["present"] or not cogs["present"]:
        gross_profit = _metric(
            "Gross profit", "PKR", "monthly_sales_pkr - monthly_cogs_pkr", None,
            "unavailable_missing_input", ["Monthly sales and monthly COGS are required."],
        )
        gross_margin = _metric(
            "Gross margin", "percent",
            "((monthly_sales_pkr - monthly_cogs_pkr) / monthly_sales_pkr) * 100",
            None, "unavailable_missing_input", ["Monthly sales and monthly COGS are required."],
        )
    else:
        gp = float(sales["value"]) - float(cogs["value"])
        gross_profit = _metric(
            "Gross profit", "PKR", "monthly_sales_pkr - monthly_cogs_pkr", round2(gp), "calculated"
        )
        if float(sales["value"]) == 0:
            gross_margin = _metric(
                "Gross margin", "percent",
                "((monthly_sales_pkr - monthly_cogs_pkr) / monthly_sales_pkr) * 100",
                None, "unavailable_division_by_zero",
                ["Gross margin is unavailable when monthly sales are zero."],
            )
        else:
            gross_margin = _metric(
                "Gross margin", "percent",
                "((monthly_sales_pkr - monthly_cogs_pkr) / monthly_sales_pkr) * 100",
                round2((gp / float(sales["value"])) * 100), "calculated",
            )

    if gross_profit["status"] != "calculated" or fixed_operating_cost["status"] != "calculated":
        status = (
            "unavailable_invalid_input"
            if gross_profit["status"] == "unavailable_invalid_input"
            or fixed_operating_cost["status"] == "unavailable_invalid_input"
            else "unavailable_missing_input"
        )
        operating_profit = _metric(
            "Monthly operating profit (before tax, financing, depreciation)",
            "PKR", "gross_profit_pkr - monthly_fixed_operating_cost_pkr", None, status,
            ["Requires gross profit and monthly fixed operating cost."],
        )
    else:
        operating_profit = _metric(
            "Monthly operating profit (before tax, financing, depreciation)",
            "PKR", "gross_profit_pkr - monthly_fixed_operating_cost_pkr",
            round2(float(gross_profit["value"]) - float(fixed_operating_cost["value"])),
            "calculated",
        )

    if fixed_operating_cost["status"] != "calculated" or gross_margin["status"] != "calculated":
        if (
            fixed_operating_cost["status"] == "unavailable_invalid_input"
            or gross_margin["status"] == "unavailable_invalid_input"
        ):
            status = "unavailable_invalid_input"
        elif gross_margin["status"] == "unavailable_division_by_zero":
            status = "unavailable_division_by_zero"
        else:
            status = "unavailable_missing_input"
        note = (
            "Break-even revenue is unavailable when sales are zero because contribution margin cannot be derived."
            if gross_margin["status"] == "unavailable_division_by_zero"
            else "Requires monthly fixed operating cost and a valid gross margin ratio."
        )
        break_even = _metric(
            "Break-even monthly revenue", "PKR",
            "monthly_fixed_operating_cost_pkr / (gross_margin_pct / 100)", None, status, [note],
        )
    else:
        margin_ratio = float(gross_margin["value"]) / 100
        if margin_ratio <= 0:
            break_even = _metric(
                "Break-even monthly revenue", "PKR",
                "monthly_fixed_operating_cost_pkr / (gross_margin_pct / 100)",
                None, "unavailable_negative_contribution_margin",
                ["Break-even revenue is unavailable when contribution margin is zero or negative."],
            )
        else:
            break_even = _metric(
                "Break-even monthly revenue", "PKR",
                "monthly_fixed_operating_cost_pkr / (gross_margin_pct / 100)",
                round2(float(fixed_operating_cost["value"]) / margin_ratio), "calculated",
            )

    if operating_profit["status"] != "calculated" or initial_investment["status"] != "calculated":
        status = (
            "unavailable_invalid_input"
            if operating_profit["status"] == "unavailable_invalid_input"
            or initial_investment["status"] == "unavailable_invalid_input"
            else "unavailable_missing_input"
        )
        annualized_roi = _metric(
            "Annualized operating ROI (not guaranteed)", "percent",
            "(monthly_operating_profit_pkr * 12 / initial_investment_pkr) * 100",
            None, status, ["Requires monthly operating profit and initial investment."],
        )
    elif float(initial_investment["value"]) <= 0:
        annualized_roi = _metric(
            "Annualized operating ROI (not guaranteed)", "percent",
            "(monthly_operating_profit_pkr * 12 / initial_investment_pkr) * 100",
            None, "unavailable_non_positive_denominator",
            ["Annualized operating ROI is unavailable when initial investment is zero."],
        )
    else:
        annualized_roi = _metric(
            "Annualized operating ROI (not guaranteed)", "percent",
            "(monthly_operating_profit_pkr * 12 / initial_investment_pkr) * 100",
            round2(
                (float(operating_profit["value"]) * 12 / float(initial_investment["value"]))
                * 100
            ),
            "calculated",
            ["Annualized operating ROI based on current monthly operating profit; not a guaranteed return or payback promise."],
        )

    working_capital = values["working_capital_pkr"]
    if (
        working_capital["invalid"]
        or fixed_operating_cost["status"] == "unavailable_invalid_input"
        or sales["invalid"]
        or cogs["invalid"]
    ):
        cash_runway = _metric(
            "Cash runway", "months",
            "working_capital_pkr / max(monthly_fixed_operating_cost_pkr + monthly_cogs_pkr - monthly_sales_pkr, 0)",
            None, "unavailable_invalid_input", ["One or more cash runway inputs are invalid."],
        )
    elif (
        not working_capital["present"]
        or fixed_operating_cost["status"] != "calculated"
        or not sales["present"]
        or not cogs["present"]
    ):
        cash_runway = _metric(
            "Cash runway", "months",
            "working_capital_pkr / max(monthly_fixed_operating_cost_pkr + monthly_cogs_pkr - monthly_sales_pkr, 0)",
            None, "unavailable_missing_input",
            ["Requires working capital, fixed operating cost, sales, and COGS."],
        )
    else:
        monthly_cash_burn = (
            float(fixed_operating_cost["value"])
            + float(cogs["value"])
            - float(sales["value"])
        )
        if monthly_cash_burn <= 0:
            cash_runway = _metric(
                "Cash runway", "months",
                "working_capital_pkr / max(monthly_fixed_operating_cost_pkr + monthly_cogs_pkr - monthly_sales_pkr, 0)",
                None, "not_applicable_positive_or_zero_cashflow",
                ["Calculated monthly cash flow is positive or zero; runway is not represented as a deficit."],
            )
        else:
            cash_runway = _metric(
                "Cash runway", "months",
                "working_capital_pkr / max(monthly_fixed_operating_cost_pkr + monthly_cogs_pkr - monthly_sales_pkr, 0)",
                round2(float(working_capital["value"]) / monthly_cash_burn),
                "calculated",
                [f"monthly_cash_burn_pkr={format_number(monthly_cash_burn)}"],
            )

    risk_indicators: List[Dict[str, Any]] = []
    high_investment_threshold = RISK_RULES["thresholds"]["high_initial_investment_pkr"]
    if initial_investment["status"] == "calculated":
        triggered = float(initial_investment["value"]) > high_investment_threshold
        risk_indicators.append(
            _indicator(
                "high_initial_investment", "High initial investment",
                "triggered" if triggered else "not_triggered", "warning",
                high_investment_threshold, "PKR", initial_investment["value"],
                f"Initial investment exceeds provisional threshold of PKR {high_investment_threshold}."
                if triggered
                else "Initial investment is at or below the provisional threshold.",
            )
        )
    else:
        risk_indicators.append(
            _indicator(
                "high_initial_investment", "High initial investment", "unavailable",
                "info", high_investment_threshold, "PKR", None,
                "Initial investment is unavailable because required inputs are missing or invalid.",
            )
        )

    if gross_profit["status"] == "calculated":
        triggered = float(gross_profit["value"]) < 0
        risk_indicators.append(
            _indicator(
                "negative_gross_profit", "Negative gross profit",
                "triggered" if triggered else "not_triggered", "high", 0, "PKR",
                gross_profit["value"],
                "Gross profit is negative (sales below COGS)."
                if triggered
                else "Gross profit is not negative.",
            )
        )
    else:
        risk_indicators.append(
            _indicator(
                "negative_gross_profit", "Negative gross profit", "unavailable", "info",
                0, "PKR", None,
                "Gross profit is unavailable because sales/COGS inputs are missing or invalid.",
            )
        )

    if operating_profit["status"] == "calculated":
        triggered = float(operating_profit["value"]) < 0
        risk_indicators.append(
            _indicator(
                "negative_operating_profit", "Negative operating profit",
                "triggered" if triggered else "not_triggered", "high", 0, "PKR",
                operating_profit["value"],
                "Monthly operating profit is negative before tax, financing, and depreciation."
                if triggered
                else "Monthly operating profit is not negative.",
            )
        )
    else:
        risk_indicators.append(
            _indicator(
                "negative_operating_profit", "Negative operating profit", "unavailable",
                "info", 0, "PKR", None,
                "Operating profit is unavailable because required inputs are missing or invalid.",
            )
        )

    fixed_share_threshold = RISK_RULES["thresholds"]["high_fixed_cost_share_of_sales_pct"]
    if (
        fixed_operating_cost["status"] == "calculated"
        and sales["present"]
        and not sales["invalid"]
    ):
        if float(sales["value"]) == 0:
            risk_indicators.append(
                _indicator(
                    "high_fixed_operating_costs", "High fixed operating costs",
                    "unavailable", "info", fixed_share_threshold, "percent", None,
                    "Fixed-cost share of sales is unavailable when sales are zero.",
                )
            )
        else:
            share = (float(fixed_operating_cost["value"]) / float(sales["value"])) * 100
            triggered = share > fixed_share_threshold
            risk_indicators.append(
                _indicator(
                    "high_fixed_operating_costs", "High fixed operating costs",
                    "triggered" if triggered else "not_triggered", "warning",
                    fixed_share_threshold, "percent", round2(share),
                    f"Fixed operating costs are {format_number(share)}% of sales, above provisional threshold {fixed_share_threshold}%."
                    if triggered
                    else "Fixed operating costs are at or below the provisional share threshold.",
                )
            )
    else:
        risk_indicators.append(
            _indicator(
                "high_fixed_operating_costs", "High fixed operating costs", "unavailable",
                "info", fixed_share_threshold, "percent", None,
                "Fixed-cost share is unavailable because fixed costs or sales are missing/invalid.",
            )
        )

    if (
        break_even["status"] == "calculated"
        and sales["present"]
        and not sales["invalid"]
    ):
        triggered = float(sales["value"]) < float(break_even["value"])
        risk_indicators.append(
            _indicator(
                "revenue_below_break_even", "Revenue below break-even",
                "triggered" if triggered else "not_triggered", "high",
                break_even["value"], "PKR", sales["value"],
                "Monthly sales are below break-even revenue."
                if triggered
                else "Monthly sales meet or exceed break-even revenue.",
            )
        )
    else:
        message = (
            "Break-even comparison unavailable because contribution margin is zero or negative."
            if break_even["status"] == "unavailable_negative_contribution_margin"
            else "Break-even comparison unavailable because break-even revenue or sales are missing/invalid."
        )
        risk_indicators.append(
            _indicator(
                "revenue_below_break_even", "Revenue below break-even", "unavailable",
                "info", None, "PKR", sales["value"], message,
            )
        )

    margin_threshold = RISK_RULES["thresholds"]["low_contribution_margin_pct"]
    if gross_margin["status"] == "calculated":
        triggered = float(gross_margin["value"]) < margin_threshold
        risk_indicators.append(
            _indicator(
                "low_contribution_margin", "Low contribution margin",
                "triggered" if triggered else "not_triggered", "warning",
                margin_threshold, "percent", gross_margin["value"],
                f"Gross margin is below provisional threshold {margin_threshold}%."
                if triggered
                else "Gross margin is at or above the provisional threshold.",
            )
        )
    else:
        risk_indicators.append(
            _indicator(
                "low_contribution_margin", "Low contribution margin", "unavailable",
                "info", margin_threshold, "percent", None,
                "Contribution margin is unavailable because gross margin cannot be calculated.",
            )
        )

    runway_threshold = RISK_RULES["thresholds"]["insufficient_working_capital_months_of_fixed_costs"]
    if working_capital["present"] and fixed_operating_cost["status"] == "calculated":
        if float(fixed_operating_cost["value"]) <= 0:
            risk_indicators.append(
                _indicator(
                    "insufficient_working_capital", "Insufficient working capital",
                    "not_triggered", "info", runway_threshold, "months", None,
                    "Fixed operating cost is zero; working-capital coverage against fixed costs is not a constraint by this rule.",
                )
            )
        else:
            months = float(working_capital["value"]) / float(fixed_operating_cost["value"])
            triggered = months < runway_threshold
            risk_indicators.append(
                _indicator(
                    "insufficient_working_capital", "Insufficient working capital",
                    "triggered" if triggered else "not_triggered", "warning",
                    runway_threshold, "months", round2(months),
                    f"Working capital covers {format_number(months)} months of fixed operating costs, below provisional threshold {runway_threshold}."
                    if triggered
                    else "Working capital coverage meets the provisional threshold.",
                )
            )
    else:
        risk_indicators.append(
            _indicator(
                "insufficient_working_capital", "Insufficient working capital",
                "unavailable", "info", runway_threshold, "months", None,
                "Working-capital coverage is unavailable because working capital or fixed operating costs are missing/invalid.",
            )
        )

    missing_inputs = _unique(missing)
    invalid_inputs = _unique(invalid)
    risk_indicators.append(
        _indicator(
            "missing_financial_inputs", "Missing financial inputs",
            "triggered" if missing_inputs else "not_triggered",
            "warning" if missing_inputs else "info", None, None, len(missing_inputs),
            f"Missing inputs: {', '.join(missing_inputs)}."
            if missing_inputs
            else "No required financial inputs are missing.",
        )
    )
    verified = (
        provenance["verification_status"] == "verified"
        and provenance["evidence_class"] == "verified"
    )
    risk_indicators.append(
        _indicator(
            "unverified_assumptions", "Unverified assumptions / provenance",
            "not_triggered" if verified else "triggered", "info", None, None, None,
            "Inputs are marked verified."
            if verified
            else (
                "Inputs are not verified evidence "
                f"(evidence_class={provenance['evidence_class']}, "
                f"verification_status={provenance['verification_status']}, "
                f"input_source={provenance['input_source']}, "
                f"estimate_status={provenance['estimate_status']})."
            ),
        )
    )

    calculation_status = "complete" if not missing_inputs and not invalid_inputs else "incomplete"

    return {
        "calculation_version": FINANCIAL_ENGINE_VERSION,
        "currency": FINANCIAL_CURRENCY,
        "category": category,
        "initial_investment_pkr": initial_investment,
        "monthly_fixed_operating_cost_pkr": fixed_operating_cost,
        "gross_profit_pkr": gross_profit,
        "gross_margin_pct": gross_margin,
        "monthly_operating_profit_pkr": operating_profit,
        "break_even_revenue_pkr": break_even,
        "annualized_roi_pct": annualized_roi,
        "cash_runway_months": cash_runway,
        "risk_indicators": risk_indicators,
        "missing_inputs": missing_inputs,
        "invalid_inputs": invalid_inputs,
        "assumptions": assumptions,
        "provenance": provenance,
        "calculation_status": calculation_status,
    }

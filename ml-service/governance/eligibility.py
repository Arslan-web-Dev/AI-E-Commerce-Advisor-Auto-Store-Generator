"""Dataset and category eligibility reports (Phase 4).

The reports are intentionally blunt: a synthetic, unverified scenario dataset is
never described as training-ready. They also expose per-category coverage so a
missing or over-represented category cannot be mistaken for a modelling result.
"""

from __future__ import annotations

from typing import Any, Dict, Iterable, List, Mapping, Optional

from datasets.contract import (
    EXPECTED_CATEGORY_COUNT,
    PUNJAB_35_CATEGORIES,
    SCHEMA_VERSION,
)
from governance.targets import (
    GOVERNANCE_VERSION,
    evaluate_target_eligibility,
    get_target_registry,
    normalize_evidence_class,
)


def _safe_int(value: Any, default: int = 0) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def build_dataset_eligibility_report(
    dataset_report: Optional[Mapping[str, Any]] = None,
    dataset_info: Optional[Mapping[str, Any]] = None,
    target_col: Optional[str] = None,
) -> Dict[str, Any]:
    """Summarise whether a dataset may support supervised training.

    ``dataset_report`` is the output of ``validate_scenario_csv`` /
    ``validate_scenario_dataframe`` when available. ``dataset_info`` is the
    provenance entry (data source, verification status, sample flag).
    """
    report = dict(dataset_report or {})
    info = dict(dataset_info or {})
    evidence_class = normalize_evidence_class(
        {
            **info,
            "evidence_class": info.get("evidence_class")
            or _first(report.get("provenance_summary", {}).get("evidence_classes")),
            "verification_status": info.get("verification_status")
            or _first(report.get("provenance_summary", {}).get("verification_statuses")),
        }
    )
    target_decision = (
        evaluate_target_eligibility(target_col, {**info, "evidence_class": evidence_class})
        if target_col
        else None
    )
    synthetic_markers = (
        evidence_class == "synthetic"
        or "synthetic" in (report.get("provenance_summary", {}).get("evidence_classes") or [])
        or "synthetic_not_verified"
        in (report.get("provenance_summary", {}).get("verification_statuses") or [])
    )
    blockers: List[str] = []
    if synthetic_markers:
        blockers.append("synthetic_not_verified: planning scenarios are not observed outcomes")
    if evidence_class != "observed_outcome" and evidence_class != "human_reviewed":
        blockers.append(f"evidence_class_{evidence_class}: no observed/human-reviewed labels")
    if report and not report.get("valid", False):
        blockers.append("schema_validation_failed: fix dataset contract errors before training")
    if target_decision is not None and not target_decision["supervised_training_eligible"]:
        blockers.extend(target_decision["blockers"])

    category_count = _safe_int(report.get("category_count"), 0)
    if category_count and category_count < EXPECTED_CATEGORY_COUNT:
        blockers.append(
            f"category_coverage_incomplete: {category_count}/{EXPECTED_CATEGORY_COUNT} categories"
        )

    return {
        "governance_version": GOVERNANCE_VERSION,
        "dataset_schema_version": report.get("dataset_version", SCHEMA_VERSION),
        "evidence_class": evidence_class,
        "synthetic": synthetic_markers,
        "row_count": _safe_int(report.get("total_records"), 0),
        "column_count": _safe_int(report.get("total_columns"), 0),
        "category_count": category_count,
        "expected_category_count": EXPECTED_CATEGORY_COUNT,
        "duplicate_rows": _safe_int(report.get("duplicate_rows"), 0),
        "schema_valid": bool(report.get("valid", False)),
        "target_col": target_col,
        "target_decision": target_decision,
        "supervised_training_eligible": not blockers,
        "production_eligible": bool(
            target_decision and target_decision.get("production_eligible")
        ),
        "exploratory_only": bool(blockers),
        "blockers": blockers,
        "warnings": list(report.get("warnings") or []),
    }


def _first(values: Any) -> Optional[str]:
    if isinstance(values, (list, tuple)) and values:
        return str(values[0])
    if isinstance(values, str):
        return values
    return None


def build_category_eligibility_report(
    category_counts: Optional[Mapping[str, Any]] = None,
    dataset_report: Optional[Mapping[str, Any]] = None,
    dataset_info: Optional[Mapping[str, Any]] = None,
    target_col: Optional[str] = None,
    category_names: Optional[Iterable[str]] = None,
) -> Dict[str, Any]:
    """Return per-category coverage and eligibility.

    All categories inherit the dataset-level decision: while the dataset is
    synthetic/unverified, no category is eligible for supervised training.
    """
    counts = {str(key): _safe_int(value) for key, value in (category_counts or {}).items()}
    names = list(category_names) if category_names is not None else list(PUNJAB_35_CATEGORIES.values())
    dataset_decision = build_dataset_eligibility_report(
        dataset_report=dataset_report,
        dataset_info=dataset_info,
        target_col=target_col,
    )

    categories: Dict[str, Dict[str, Any]] = {}
    for name in names:
        count = counts.get(name, 0)
        categories[name] = {
            "present": count > 0,
            "record_count": count,
            "supervised_training_eligible": False,
            "reason": (
                "Dataset-level eligibility is false; category coverage does not override "
                "synthetic/unverified provenance."
            ),
        }

    total_records = _safe_int(dataset_report.get("total_records"), 0) if dataset_report else sum(
        counts.values()
    )
    covered = sum(1 for entry in categories.values() if entry["present"])

    return {
        "governance_version": GOVERNANCE_VERSION,
        "target_col": target_col,
        "category_count": len(names),
        "expected_category_count": EXPECTED_CATEGORY_COUNT,
        "covered_category_count": covered,
        "uncovered_category_count": len(names) - covered,
        "total_records": total_records,
        "dataset_eligibility": dataset_decision,
        "categories": categories,
        "supervised_training_eligible": False,
        "note": (
            "Category-level eligibility is derived from the dataset decision. A synthetic "
            "scenario dataset cannot make an individual category trainable."
        ),
    }


def build_governance_summary(
    dataset_info: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    """Small summary used by health/policy endpoints and tests."""
    registry = get_target_registry(dict(dataset_info or {}))
    return {
        "governance_version": registry["governance_version"],
        "dataset_evidence_class": registry["dataset_evidence_class"],
        "supervised_training_eligible": registry["supervised_training_eligible"],
        "approved_targets": registry["supervised_training_eligible_targets"],
        "candidate_targets_not_yet_eligible": registry["candidate_targets_not_yet_eligible"],
        "target_count": len(registry["targets"]),
        "statuses": registry["statuses"],
        "evidence_classes": registry["evidence_classes"],
    }

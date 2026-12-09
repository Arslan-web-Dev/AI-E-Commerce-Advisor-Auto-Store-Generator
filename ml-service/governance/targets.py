"""Centralised target eligibility and label governance (Phase 4).

This module is the single source of truth for *what may be learned* from the
Punjab scenario dataset. It deliberately separates four ideas that were
previously conflated:

* a column that exists in the dataset,
* a target that is technically trainable,
* a target that is eligible for **supervised** training,
* a target that is eligible for **production** serving.

No synthetic or unverified planning scenario is ever promoted to an approved
supervised target. The live OI-6 decision is consulted for rule-generated
feasibility labels instead of being re-implemented here.
"""

from __future__ import annotations

import json
from typing import Any, Dict, Iterable, List, Optional

from config import LABEL_POLICY_PATH
from models.label_policy import (
    RULE_LABEL_TARGETS,
    evaluate_label_policy,
    is_rule_generated_target,
)

GOVERNANCE_VERSION = "punjab-target-governance-v1"

# Required status vocabulary from the Phase 4 governance contract.
TARGET_STATUSES = (
    "approved",
    "candidate",
    "experimental_only",
    "blocked",
    "rejected",
)

# Evidence classes are intentionally stronger than the legacy dataset contract
# vocabulary (synthetic/observed/verified/hybrid).
EVIDENCE_CLASSES = (
    "synthetic",
    "unverified",
    "verified_source",
    "observed_outcome",
    "human_reviewed",
)

# Evidence that can support production outcomes. A verified *source* is not
# automatically an observed outcome; only observed or human-reviewed labels are.
PRODUCTION_EVIDENCE_CLASSES = frozenset({"observed_outcome", "human_reviewed"})

# A target must be expressly approved before supervised training is allowed.
# "candidate" means a plausible future target, not a current permission.
SUPERVISED_TARGET_STATUSES = frozenset({"approved"})

TARGET_DEFINITIONS: Dict[str, Dict[str, Any]] = {
    "feasibility_score": {
        "status": "blocked",
        "problem_type": "regression",
        "label_source": "rule_generated_formula",
        "description": "Continuous feasibility score produced by the unapproved OI-6 rule formula.",
        "rationale": (
            "The score is a deterministic rule output with unapproved weights, not an "
            "observed business outcome. Training on it would only learn the formula."
        ),
        "requires_label_approval": True,
        "oi_id": "OI-6",
        "leakage_columns": [
            "feasibility_score",
            "feasibility_class",
            "calculated_feasibility_score",
            "calculated_feasibility_class",
        ],
    },
    "feasibility_class": {
        "status": "blocked",
        "problem_type": "classification",
        "label_source": "rule_generated_formula",
        "description": "Categorical feasibility bucket produced by the unapproved OI-6 rule formula.",
        "rationale": (
            "Class buckets are derived from the same unapproved score formula; no "
            "supervisor-approved label definition or observed outcome exists."
        ),
        "requires_label_approval": True,
        "oi_id": "OI-6",
        "leakage_columns": [
            "feasibility_score",
            "feasibility_class",
            "calculated_feasibility_score",
            "calculated_feasibility_class",
        ],
    },
    "net_operating_profit_pkr": {
        "status": "experimental_only",
        "problem_type": "regression",
        "label_source": "accounting_identity",
        "description": "Monthly operating profit scenario value.",
        "rationale": (
            "A useful exploratory regression column, but the dataset is synthetic and "
            "the value is generated, not observed. It is not an approved supervised target."
        ),
        "requires_label_approval": False,
        "oi_id": None,
        "leakage_columns": [
            "monthly_sales_pkr",
            "monthly_cogs_pkr",
            "gross_margin_pct",
            "monthly_rent_pkr",
            "monthly_payroll_pkr",
            "monthly_utilities_pkr",
            "monthly_other_opex_pkr",
        ],
    },
    "gross_margin_pct": {
        "status": "experimental_only",
        "problem_type": "regression",
        "label_source": "accounting_identity",
        "description": "Gross margin percentage scenario value.",
        "rationale": (
            "Derived from monthly sales and COGS in the same row; exploratory only and "
            "not an approved supervised target."
        ),
        "requires_label_approval": False,
        "oi_id": None,
        "leakage_columns": [
            "monthly_sales_pkr",
            "monthly_cogs_pkr",
            "net_operating_profit_pkr",
        ],
    },
    "monthly_sales_pkr": {
        "status": "experimental_only",
        "problem_type": "regression",
        "label_source": "generated_scenario_value",
        "description": "Monthly sales scenario value.",
        "rationale": (
            "Generated planning value; there is no verified demand or sales observation "
            "to supervise against."
        ),
        "requires_label_approval": False,
        "oi_id": None,
        "leakage_columns": [
            "monthly_cogs_pkr",
            "gross_margin_pct",
            "net_operating_profit_pkr",
        ],
    },
    "monthly_cogs_pkr": {
        "status": "experimental_only",
        "problem_type": "regression",
        "label_source": "generated_scenario_value",
        "description": "Monthly cost-of-goods-sold scenario value.",
        "rationale": (
            "Generated planning value; exploratory only and not an approved supervised "
            "target."
        ),
        "requires_label_approval": False,
        "oi_id": None,
        "leakage_columns": [
            "monthly_sales_pkr",
            "gross_margin_pct",
            "net_operating_profit_pkr",
        ],
    },
    "observed_business_outcome": {
        "status": "candidate",
        "problem_type": "classification",
        "label_source": "observed_outcome",
        "description": "A future, genuinely observed business success/failure label.",
        "rationale": (
            "This is the only defensible shape of a supervised target, but no observed "
            "outcome dataset or human-reviewed label set is present in this repository."
        ),
        "requires_label_approval": True,
        "oi_id": "P4-TARGET-OBSERVED-OUTCOME",
        "leakage_columns": [],
    },
}

# Columns that are deliberately not target columns even though they exist in the
# raw contract. They are surfaced as rejected targets with an explanation.
REJECTED_COLUMNS: Dict[str, str] = {
    "scenario_id": "Unique identifier; cannot be a target.",
    "source_record_id": "Source identifier; cannot be a target.",
    "locality_id": "High-cardinality geographic identifier; not a target.",
    "locality_name": "Descriptive geography label; not a target.",
}


def _normalise_target_name(target_col: Any) -> str:
    return str(target_col or "").strip()


def load_raw_label_policy() -> Dict[str, Any]:
    """Read the OI-6 policy file without mutating it."""
    with open(LABEL_POLICY_PATH, "r", encoding="utf-8") as handle:
        policy = json.load(handle)
    return policy if isinstance(policy, dict) else {}


def _evaluate_live_label_policy(target_col: str) -> Dict[str, Any]:
    policy = load_raw_label_policy()
    summary = evaluate_label_policy(policy, target_col=target_col)
    return {
        "status": summary["status"],
        "approved": bool(summary["approved"]),
        "reasons": list(summary["reasons"]),
        "approved_by": summary["approved_by"],
        "approved_at": summary["approved_at"],
        "evidence_reference": summary["evidence_reference"],
        "oi_id": summary.get("oi_id", "OI-6"),
    }


def normalize_evidence_class(dataset_info: Optional[Dict[str, Any]]) -> str:
    """Map legacy dataset provenance to the Phase 4 evidence vocabulary.

    The mapping is fail-closed: anything ambiguous becomes ``unverified`` and an
    explicit synthetic marker always wins over a verified-looking sidecar.
    """
    info = dict(dataset_info or {})
    raw_evidence = str(info.get("evidence_class") or "").strip().lower()
    verification = str(info.get("verification_status") or "").strip().lower()
    data_source = str(info.get("data_source") or "").strip().lower()

    if info.get("is_sample") is True:
        return "synthetic"
    if raw_evidence == "synthetic" or data_source == "synthetic":
        return "synthetic"
    if info.get("human_reviewed") is True or raw_evidence == "human_reviewed":
        return "human_reviewed"
    if raw_evidence == "observed" and verification == "verified":
        return "observed_outcome"
    if verification == "rejected":
        return "unverified"
    if raw_evidence in {"verified", "observed"} and verification == "verified":
        return "verified_source"
    if data_source == "verified_market" and info.get("provenance_status") == "verified":
        return "verified_source"
    return "unverified"


def get_target_definition(target_col: Any) -> Dict[str, Any]:
    """Return a copy of the registered definition, or a rejected stub."""
    name = _normalise_target_name(target_col)
    definition = TARGET_DEFINITIONS.get(name)
    if definition is not None:
        result = dict(definition)
        result["target_col"] = name
        result["registered"] = True
        return result
    return {
        "target_col": name,
        "status": "rejected",
        "problem_type": None,
        "label_source": "unregistered",
        "description": REJECTED_COLUMNS.get(name, "Target is not in the governed registry."),
        "rationale": (
            "Unregistered targets are rejected by default. Add a reviewed definition with "
            "an explicit status before any training is attempted."
        ),
        "requires_label_approval": True,
        "oi_id": None,
        "leakage_columns": [],
        "registered": False,
    }


def evaluate_target_eligibility(
    target_col: Any,
    dataset_info: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Return the complete, fail-closed decision for one target/dataset pair."""
    name = _normalise_target_name(target_col)
    definition = get_target_definition(name)
    evidence_class = normalize_evidence_class(dataset_info)
    blockers: List[str] = []
    warnings: List[str] = []

    status = str(definition["status"])
    if status not in TARGET_STATUSES:
        blockers.append(f"invalid_target_status:{status}")
    if status not in SUPERVISED_TARGET_STATUSES:
        blockers.append(
            f"target_status_{status}: target '{name}' is not approved for supervised training"
        )
    if evidence_class == "synthetic":
        blockers.append("synthetic_evidence: synthetic scenarios cannot supervise a production target")
    elif evidence_class == "unverified":
        blockers.append("unverified_evidence: dataset provenance is not verified")
    elif evidence_class not in PRODUCTION_EVIDENCE_CLASSES:
        warnings.append(
            f"evidence_class_{evidence_class}: verified sources are not observed outcomes"
        )

    label_approval: Optional[Dict[str, Any]] = None
    if definition.get("requires_label_approval") and (
        is_rule_generated_target(name) or definition.get("oi_id")
    ):
        oi_id = definition.get("oi_id")
        if is_rule_generated_target(name):
            label_approval = _evaluate_live_label_policy(name)
            if not label_approval["approved"]:
                blockers.extend(
                    f"label_approval:{reason}" for reason in label_approval["reasons"]
                )
        elif oi_id:
            # A non-OI-6 candidate target needs its own recorded approval before
            # supervised training. No generic placeholder approval is accepted.
            blockers.append(f"missing_target_approval:{oi_id}")

    if not definition.get("registered", True):
        blockers.append("unregistered_target")

    supervised_training_eligible = not blockers
    production_eligible = (
        supervised_training_eligible
        and evidence_class in PRODUCTION_EVIDENCE_CLASSES
        and str(definition.get("label_source")) in {"observed_outcome", "human_reviewed"}
    )

    return {
        "target_col": name,
        "registered": bool(definition.get("registered", True)),
        "target_status": status,
        "problem_type": definition.get("problem_type"),
        "label_source": definition.get("label_source"),
        "evidence_class": evidence_class,
        "supervised_training_eligible": supervised_training_eligible,
        "production_eligible": production_eligible,
        "exploratory_only": not supervised_training_eligible,
        "blockers": blockers,
        "warnings": warnings,
        "label_approval": label_approval,
        "leakage_columns": list(definition.get("leakage_columns") or []),
        "rationale": definition.get("rationale"),
        "governance_version": GOVERNANCE_VERSION,
    }


def get_target_registry(
    dataset_info: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Build the machine-readable registry plus a synthetic-evidence decision."""
    evidence_class = normalize_evidence_class(dataset_info)
    entries: Dict[str, Any] = {}
    for name in TARGET_DEFINITIONS:
        decision = evaluate_target_eligibility(name, dataset_info)
        entries[name] = decision

    approved_targets = sorted(
        name
        for name, decision in entries.items()
        if decision["supervised_training_eligible"]
    )
    eligible_candidates = sorted(
        name
        for name, decision in entries.items()
        if decision["target_status"] in {"approved", "candidate"}
        and not decision["supervised_training_eligible"]
    )
    return {
        "governance_version": GOVERNANCE_VERSION,
        "statuses": list(TARGET_STATUSES),
        "evidence_classes": list(EVIDENCE_CLASSES),
        "production_evidence_classes": sorted(PRODUCTION_EVIDENCE_CLASSES),
        "dataset_evidence_class": evidence_class,
        "supervised_training_eligible": bool(approved_targets),
        "supervised_training_eligible_targets": approved_targets,
        "candidate_targets_not_yet_eligible": eligible_candidates,
        "targets": entries,
        "rejected_columns": dict(REJECTED_COLUMNS),
    }


def any_supervised_training_eligible(
    dataset_info: Optional[Dict[str, Any]] = None,
) -> bool:
    """Convenience predicate used by the notebook and service gates."""
    return bool(get_target_registry(dataset_info)["supervised_training_eligible"])


def assert_supervised_training_allowed(
    target_col: Any,
    dataset_info: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Raise when a caller tries to start supervised training on a blocked target."""
    decision = evaluate_target_eligibility(target_col, dataset_info)
    if not decision["supervised_training_eligible"]:
        raise PermissionError(
            "Supervised training blocked for target "
            f"'{decision['target_col']}': " + "; ".join(decision["blockers"])
        )
    return decision


def target_columns_from(columns: Iterable[str]) -> List[str]:
    """Filter a column list down to known target columns (diagnostic helper)."""
    names = {str(col) for col in columns}
    return sorted(name for name in TARGET_DEFINITIONS if name in names)

"""OI-6 gate for rule-generated feasibility labels (Task 5 / FR-4.8).

No supervisor approval for the rule-generated label formula or its weights is
recorded in this repository. This module is the single server-side gate that
prevents those labels from producing a production feasibility artifact.

Task 5 explicitly permits *experimental sandbox* training on these rule labels;
only production activation and customer-facing scoring are blocked while OI-6
is open. An approval is honoured only when ALL of status, approved_by,
approved_at and evidence_reference are genuine, non-placeholder values.
"""

import json
import os
import re
from datetime import datetime
from typing import Any, Dict, Iterable, List, Optional

from config import (
    ARTIFACT_SCHEMA_VERSION,
    FEATURE_SCHEMA_VERSION,
    LABEL_POLICY_PATH,
)
from datasets.category_registry import (
    EXPECTED_CATEGORY_COUNT as REGISTRY_CATEGORY_COUNT,
    EXPECTED_REGISTRY_VERSION,
    get_category_names,
    resolve_category as resolve_registered_category,
)

# Legacy 5-category subset retained for backward compatibility with older unit fixtures
# and the legacy 41-column generator. Canonical category validation uses the full
# 35-category Punjab registry (``config/category-registry/punjab-categories-v1.json``).
APPROVED_MODULE4_CATEGORIES = (
    "Grocery / General Stores",
    "Clothing / Footwear",
    "Mobile Phones / Accessories",
    "Restaurants / Cafes",
    "Pharmacies / Medical Stores",
)
CANONICAL_CATEGORY_REGISTRY_VERSION = EXPECTED_REGISTRY_VERSION
CANONICAL_CATEGORY_COUNT = REGISTRY_CATEGORY_COUNT


def get_canonical_punjab_categories() -> tuple[str, ...]:
    """Return all 35 canonical Punjab category display names."""
    return tuple(get_category_names())


def resolve_canonical_category(value: Any) -> Optional[Dict[str, Any]]:
    """Resolve an ID, slug, canonical name, or approved legacy alias."""
    if not isinstance(value, str):
        return None
    return resolve_registered_category(value)

RULE_LABEL_TARGETS = frozenset({"feasibility_class", "feasibility_score"})

_PLACEHOLDERS = {"", "null", "none", "n/a", "na", "pending", "tbd", "unknown", "unapproved", "-"}
_OI6_APPROVER_ALLOWLIST = {
    item.strip() for item in os.environ.get("OI6_APPROVER_ALLOWLIST", "").split(",") if item.strip()
}
_EVIDENCE_REFERENCE_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/-]{7,}$")

# Prefixes/suffixes used for copies, exports and aliases of a leakage column.
# A prefixed or renamed rule label must not slip through the serving gate.
_LEAKAGE_PREFIXES = frozenset({
    "raw", "original", "source", "input", "target", "label", "derived",
    "x", "feat", "feature", "pre", "old", "legacy", "combined",
})
_LEAKAGE_SUFFIXES = frozenset({
    "raw", "target", "label", "original", "source", "derived", "value",
    "copy", "copied", "true", "actual",
})
_GENERIC_LEAKAGE_ALIASES = frozenset({
    "target", "label", "outcome", "ground_truth", "groundtruth", "y_true",
    "true_label", "true_value", "prediction", "predicted_label",
})
_RULE_LEAKAGE_ALIASES = frozenset({
    "feasibility", "feasibilityscore", "feasibilityclass", "feasibility_label",
    "feasibility_category", "feasibility_value", "score", "class",
})


class LabelApprovalBlocked(RuntimeError):
    """Raised when a rule-generated target is activated without OI-6 approval."""

    def __init__(self, policy: Dict[str, Any], target_col: str):
        self.policy = policy
        self.target_col = target_col
        super().__init__(
            "FR-4 production activation blocked (OI-6): the rule-generated label "
            f"formula and weights for '{target_col}' have no complete supervisor "
            "approval record. Experimental sandbox training is unaffected."
        )


def _meaningful_text(value: Any) -> bool:
    return isinstance(value, str) and value.strip().lower() not in _PLACEHOLDERS


def _valid_evidence_reference(value: Any) -> bool:
    if not isinstance(value, str):
        return False
    cleaned = value.strip()
    return (
        len(cleaned) >= 8
        and cleaned.lower() not in _PLACEHOLDERS
        and bool(_EVIDENCE_REFERENCE_PATTERN.fullmatch(cleaned))
    )


def evaluate_label_policy(policy: Dict[str, Any], target_col: Optional[str] = None) -> Dict[str, Any]:
    """Validate every OI-6 field independently; never infer approval."""
    reasons: List[str] = []
    status = policy.get("status")
    if not isinstance(status, str) or status.strip().upper() != "APPROVED":
        reasons.append("status must be exactly APPROVED")
    if not _meaningful_text(policy.get("approved_by")):
        reasons.append("approved_by must name a real approver")
    elif _OI6_APPROVER_ALLOWLIST and str(policy.get("approved_by")).strip() not in _OI6_APPROVER_ALLOWLIST:
        reasons.append("approved_by is not an authorized supervisor")
    if not _meaningful_text(policy.get("approved_at")):
        reasons.append("approved_at must be a real timestamp")
    else:
        raw_timestamp = str(policy["approved_at"]).strip().replace("Z", "+00:00")
        try:
            datetime.fromisoformat(raw_timestamp)
        except ValueError:
            reasons.append("approved_at must be an ISO-8601 timestamp")
    if not _meaningful_text(policy.get("evidence_reference")):
        reasons.append("evidence_reference must point to a genuine approval record")
    elif not _valid_evidence_reference(policy.get("evidence_reference")):
        reasons.append("evidence_reference must be a non-placeholder approval record of at least 8 characters")
    if target_col is not None and is_rule_generated_target(target_col):
        scope = policy.get("target_scope") or []
        if not isinstance(scope, list) or str(target_col) not in {str(item) for item in scope}:
            reasons.append(f"target_scope does not include {target_col}")

    approved = not reasons
    return {
        "status": "APPROVED" if approved else "BLOCKED",
        "oi_id": policy.get("oi_id", "OI-6"),
        "approved": approved,
        "reasons": reasons,
        "approved_by": policy.get("approved_by") if approved else None,
        "approved_at": policy.get("approved_at") if approved else None,
        "evidence_reference": policy.get("evidence_reference") if approved else None,
        "documented_proposal": policy.get("documented_proposal"),
        "reason": policy.get("reason"),
    }


def load_label_policy() -> Dict[str, Any]:
    """Load the raw policy file plus a strictly validated OI-6 summary."""
    with open(LABEL_POLICY_PATH, "r", encoding="utf-8") as handle:
        policy = json.load(handle)
    summary = evaluate_label_policy(policy)
    result = dict(policy)
    result["status"] = summary["status"]
    result["oi6_validation"] = summary
    return result


def is_rule_generated_target(target_col: str) -> bool:
    normalized = str(target_col).strip().lower()
    return normalized in RULE_LABEL_TARGETS


def assert_training_allowed(target_col: str, dataset_info: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Describe training permission without blocking experimental sandbox runs.

    Production eligibility is reported separately and is never implied by a
    successful experimental fit.
    """
    policy = load_label_policy()
    validation = policy["oi6_validation"]
    if not is_rule_generated_target(target_col):
        return {
            "status": "ALLOWED_EXPERIMENTAL_SANDBOX",
            "target_col": target_col,
            "oi6_applicable": False,
            "approved_for_production": False,
            "production_block_reasons": ["Generic target is not an approved production feasibility label."],
            "note": "Generic ML target; not a production feasibility label.",
        }

    return {
        "status": "ALLOWED_EXPERIMENTAL_SANDBOX" if not validation["approved"] else "ALLOWED_APPROVED",
        "target_col": target_col,
        "oi6_applicable": True,
        "oi_id": policy.get("oi_id", "OI-6"),
        "approved_for_production": validation["approved"],
        "production_block_reasons": [] if validation["approved"] else validation["reasons"],
        "approved_by": validation["approved_by"],
        "approved_at": validation["approved_at"],
        "evidence_reference": validation["evidence_reference"],
        "dataset_is_sample": bool((dataset_info or {}).get("is_sample")),
        "note": "Rule-generated label; experimental sandbox only unless OI-6 is genuinely approved.",
    }


def assert_production_approval(target_col: str) -> Dict[str, Any]:
    """Fail closed when a rule-generated target is requested for production."""
    if not is_rule_generated_target(target_col):
        return {
            "status": "NOT_APPLICABLE",
            "approved_for_production": False,
            "note": "Generic target is never a production feasibility label.",
        }
    policy = load_label_policy()
    validation = policy["oi6_validation"]
    if not validation["approved"]:
        raise LabelApprovalBlocked(policy, target_col)
    return validation


def normalize_column_name(value: Any) -> str:
    """Canonicalise column aliases such as ``raw_feasibility_score``.

    Only separators and known copy prefixes/suffixes are removed, so unrelated
    features like ``logistics_accessibility_score`` keep their identity.
    """
    normalized = re.sub(r"[^a-z0-9]+", "_", str(value).strip().lower()).strip("_")
    parts = [part for part in normalized.split("_") if part]
    while len(parts) > 1 and parts[0] in _LEAKAGE_PREFIXES:
        parts.pop(0)
    while len(parts) > 1 and parts[-1] in _LEAKAGE_SUFFIXES:
        parts.pop()
    return "_".join(parts)


def target_derived_columns(target_col: str, columns: Iterable[str]) -> List[str]:
    """Return target companions and leaky aliases, preserving real features.

    Both rule-generated targets are leakage for one another. Generic aliases
    (``target``, ``label``, ``outcome``) and prefixed/renamed copies of a target
    are also treated as leakage; unrelated score-named features are retained.
    """
    target_name = normalize_column_name(target_col)
    if is_rule_generated_target(target_col):
        companions = {
            "feasibility_class", "feasibility_score", "feasibility",
            "feasibilityscore", "feasibilityclass",
        } | set(_RULE_LEAKAGE_ALIASES) | set(_GENERIC_LEAKAGE_ALIASES)
        companions.discard(target_name)
    else:
        companions = {target_name} | set(_GENERIC_LEAKAGE_ALIASES)
    companions.discard("")
    return [column for column in columns if normalize_column_name(column) in companions]


def artifact_ready_for_serving(bundle: Dict[str, Any]) -> bool:
    """Only explicitly promoted, versioned, leakage-free artifacts may serve.

    The frozen *schema* version is the contract; the human-facing
    ``artifact_version`` is descriptive and cannot stand in for it. The live
    policy is re-read here, so an artifact stamped APPROVED while OI-6 was open
    must not become servable after approval is revoked or found incomplete.
    """
    if bundle.get("artifact_schema_version") != ARTIFACT_SCHEMA_VERSION:
        return False
    if bundle.get("feature_schema_version") != FEATURE_SCHEMA_VERSION:
        return False
    if (
        bundle.get("category_registry_version") is not None
        and bundle.get("category_registry_version") != CANONICAL_CATEGORY_REGISTRY_VERSION
    ):
        return False
    if not bundle.get("cv_metrics") or not bundle.get("feature_columns"):
        return False
    evaluation_protocol = bundle.get("evaluation_protocol")
    if isinstance(evaluation_protocol, dict):
        if evaluation_protocol.get("cv_metrics_available") is False:
            return False
        if str(evaluation_protocol.get("evaluation_strategy", "")).startswith("out_of_core"):
            return False
    cv_metrics = bundle.get("cv_metrics")
    if isinstance(cv_metrics, dict) and str(cv_metrics.get("strategy", "")).startswith("out_of_core"):
        return False
    if bundle.get("approved_for_production") is not True:
        return False
    if bundle.get("training_mode") != "production":
        return False

    target_col = str(bundle.get("target_col", ""))
    feature_names = [str(name) for name in bundle.get("feature_names", [])]
    if target_derived_columns(target_col, feature_names):
        return False
    if not is_rule_generated_target(target_col):
        return True

    frozen_status = str(bundle.get("label_approval_status", "BLOCKED")).upper()
    if frozen_status != "APPROVED":
        return False
    validation = evaluate_label_policy(
        bundle.get("label_approval_snapshot") or {}, target_col=target_col
    )
    if not validation["approved"]:
        return False
    live_validation = load_label_policy()["oi6_validation"]
    if not live_validation["approved"]:
        return False

    # Rule labels learned from a synthetic sandbox or an unverified upload are
    # pipeline evidence, never a production feasibility outcome dataset.
    provenance = bundle.get("training_provenance") or {}
    if not isinstance(provenance, dict):
        return False
    if provenance.get("dataset_is_sample") is True:
        return False
    if str(provenance.get("data_source", "")).strip().lower() == "synthetic":
        return False
    if provenance.get("dataset_production_verified") is not True:
        return False
    if provenance.get("dataset_fingerprint_verified") is not True:
        return False
    return True

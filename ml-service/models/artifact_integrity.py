"""Artifact manifest and integrity helpers for ML model bundles.

A model is never deserialized from an arbitrary file without a sidecar
manifest whose SHA-256 matches the bytes on disk.  This is a tamper/corruption
guard, not a cryptographic signature: production activation still requires the
authorized Supabase registry and a genuine OI-6 approval.
"""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
from pathlib import Path
from typing import Any, Dict, Optional

import joblib


def atomic_write_text(path: Path, text: str) -> Path:
    """Write UTF-8 text atomically via a sibling temp file + ``os.replace``."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent)
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise
    return path


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def manifest_paths(artifact_path: Path) -> list[Path]:
    """Supported sidecar locations, most specific first (deduplicated)."""
    artifact_path = Path(artifact_path)
    candidates = [
        Path(str(artifact_path) + ".manifest.json"),
        artifact_path.with_suffix(".manifest.json"),
    ]
    deduped: list[Path] = []
    for candidate in candidates:
        if candidate not in deduped:
            deduped.append(candidate)
    return deduped


def find_manifest_path(artifact_path: Path) -> Optional[Path]:
    for candidate in manifest_paths(artifact_path):
        if candidate.is_file():
            return candidate
    return None


def write_artifact_manifest(artifact_path: Path, bundle: Dict[str, Any]) -> Path:
    """Write a sidecar manifest after the artifact has been serialized."""
    artifact_path = Path(artifact_path)
    manifest_path = Path(str(artifact_path) + ".manifest.json")
    cv_metrics = bundle.get("cv_metrics") if isinstance(bundle.get("cv_metrics"), dict) else None
    evaluation_protocol = (
        bundle.get("evaluation_protocol")
        if isinstance(bundle.get("evaluation_protocol"), dict)
        else {}
    )
    validation_strategy = None
    if cv_metrics is not None:
        validation_strategy = cv_metrics.get("strategy")
    if not validation_strategy:
        validation_strategy = evaluation_protocol.get("evaluation_strategy")
    cv_metrics_summary = None
    if cv_metrics is not None:
        cv_metrics_summary = {
            "primary_metric": cv_metrics.get("primary_metric"),
            "mean_cv_score": cv_metrics.get("mean_cv_score"),
            "std_cv_score": cv_metrics.get("std_cv_score"),
            "std_cv_score_ddof": cv_metrics.get("std_cv_score_ddof"),
            "cv_folds": cv_metrics.get("cv_folds"),
            "cv_splitter": cv_metrics.get("cv_splitter"),
            "shuffle_seed": cv_metrics.get("shuffle_seed"),
        }
    manifest = {
        "manifest_version": "v2",
        "model_id": bundle.get("model_id"),
        "artifact_version": bundle.get("artifact_version"),
        "artifact_schema_version": bundle.get("artifact_schema_version"),
        "feature_schema_version": bundle.get("feature_schema_version"),
        "feature_policy_version": bundle.get("feature_policy_version"),
        "feature_contract_version": bundle.get("feature_contract_version"),
        "category_registry_version": bundle.get("category_registry_version"),
        "target_definition_version": bundle.get("target_definition_version"),
        "algorithm_key": bundle.get("algorithm_key"),
        "problem_type": bundle.get("problem_type"),
        "target_col": bundle.get("target_col"),
        "feature_columns": bundle.get("feature_columns"),
        "validation_strategy": validation_strategy,
        "cv_metrics_present": cv_metrics is not None,
        "evaluation_protocol": evaluation_protocol or None,
        "training_mode": bundle.get("training_mode"),
        "approved_for_production": bundle.get("approved_for_production"),
        "dataset_production_verified": bundle.get("dataset_production_verified"),
        "label_approval_status": bundle.get("label_approval_status"),
        "training_execution_strategy": (
            bundle.get("training_execution_strategy")
            or evaluation_protocol.get("training_execution_strategy")
        ),
        "materialized_in_memory": (
            bundle.get("materialized_in_memory")
            if bundle.get("materialized_in_memory") is not None
            else evaluation_protocol.get("materialized_in_memory")
        ),
        "dataset_fingerprint": bundle.get("dataset_fingerprint"),
        "dataset_ref": bundle.get("dataset_ref"),
        "dataset_manifest": bundle.get("dataset_manifest"),
        "model_parameters": bundle.get("model_parameters"),
        "class_labels": bundle.get("class_labels"),
        "category_breakdown": bundle.get("category_breakdown"),
        "feature_selection_report": bundle.get("feature_selection_report"),
        "target_eligibility": bundle.get("target_eligibility"),
        "dataset_eligibility": bundle.get("dataset_eligibility"),
        "training_provenance": bundle.get("training_provenance"),
        "comparison_report_path": bundle.get("comparison_report_path"),
        "cv_metrics_summary": cv_metrics_summary,
        "holdout_metrics_summary": bundle.get("metrics"),
        "library_versions": bundle.get("library_versions"),
        "created_at": bundle.get("created_at"),
        "artifact_sha256": sha256_file(artifact_path),
    }
    atomic_write_text(
        manifest_path, json.dumps(manifest, indent=2, sort_keys=True)
    )
    return manifest_path


def load_verified_artifact(artifact_path: Path) -> Dict[str, Any]:
    """Load a joblib artifact only after manifest and hash verification."""
    artifact_path = Path(artifact_path)
    manifest_path = find_manifest_path(artifact_path)
    if manifest_path is None:
        raise ValueError(f"Missing artifact manifest for {artifact_path.name}.")

    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError) as exc:
        raise ValueError(f"Invalid artifact manifest for {artifact_path.name}.") from exc

    if not isinstance(manifest, dict):
        raise ValueError(f"Invalid artifact manifest for {artifact_path.name}.")
    if manifest.get("artifact_sha256") != sha256_file(artifact_path):
        raise ValueError(f"Artifact integrity check failed for {artifact_path.name}.")

    bundle = joblib.load(artifact_path)
    if not isinstance(bundle, dict):
        raise ValueError(f"Artifact is not a valid model bundle: {artifact_path.name}.")
    if bundle.get("model_id") != manifest.get("model_id"):
        raise ValueError(f"Artifact identity mismatch for {artifact_path.name}.")
    if bundle.get("artifact_schema_version") != manifest.get("artifact_schema_version"):
        raise ValueError(f"Artifact schema mismatch for {artifact_path.name}.")
    if bundle.get("feature_schema_version") != manifest.get("feature_schema_version"):
        raise ValueError(f"Artifact feature schema mismatch for {artifact_path.name}.")
    for compat_key in (
        "category_registry_version",
        "feature_policy_version",
        "target_col",
        "algorithm_key",
        "feature_columns",
        "training_mode",
        "approved_for_production",
    ):
        if (
            compat_key in manifest
            and compat_key in bundle
            and bundle.get(compat_key) != manifest.get(compat_key)
        ):
            raise ValueError(f"Artifact {compat_key} mismatch for {artifact_path.name}.")
    if "cv_metrics_present" in manifest:
        if (bundle.get("cv_metrics") is not None) != bool(manifest.get("cv_metrics_present")):
            raise ValueError(f"Artifact CV metadata mismatch for {artifact_path.name}.")
    return bundle

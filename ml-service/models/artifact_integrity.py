"""Artifact manifest and integrity helpers for ML model bundles.

A model is never deserialized from an arbitrary file without a sidecar
manifest whose SHA-256 matches the bytes on disk.  This is a tamper/corruption
guard, not a cryptographic signature: production activation still requires the
authorized Supabase registry and a genuine OI-6 approval.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any, Dict, Optional

import joblib


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def manifest_paths(artifact_path: Path) -> list[Path]:
    """Supported sidecar locations, most specific first."""
    artifact_path = Path(artifact_path)
    return [
        Path(str(artifact_path) + ".manifest.json"),
        artifact_path.with_name(artifact_path.name + ".manifest.json"),
        artifact_path.with_suffix(".manifest.json"),
    ]


def find_manifest_path(artifact_path: Path) -> Optional[Path]:
    for candidate in manifest_paths(artifact_path):
        if candidate.is_file():
            return candidate
    return None


def write_artifact_manifest(artifact_path: Path, bundle: Dict[str, Any]) -> Path:
    """Write a sidecar manifest after the artifact has been serialized."""
    artifact_path = Path(artifact_path)
    manifest_path = Path(str(artifact_path) + ".manifest.json")
    manifest = {
        "manifest_version": "v2",
        "model_id": bundle.get("model_id"),
        "artifact_version": bundle.get("artifact_version"),
        "artifact_schema_version": bundle.get("artifact_schema_version"),
        "feature_schema_version": bundle.get("feature_schema_version"),
        "feature_policy_version": bundle.get("feature_policy_version"),
        "category_registry_version": bundle.get("category_registry_version"),
        "target_definition_version": bundle.get("target_definition_version"),
        "algorithm_key": bundle.get("algorithm_key"),
        "problem_type": bundle.get("problem_type"),
        "target_col": bundle.get("target_col"),
        "feature_columns": bundle.get("feature_columns"),
        "validation_strategy": (bundle.get("cv_metrics") or {}).get("strategy"),
        "training_mode": bundle.get("training_mode"),
        "approved_for_production": bundle.get("approved_for_production"),
        "dataset_fingerprint": bundle.get("dataset_fingerprint"),
        "dataset_ref": bundle.get("dataset_ref"),
        "dataset_manifest": bundle.get("dataset_manifest"),
        "model_parameters": bundle.get("model_parameters"),
        "cv_metrics_summary": {
            "primary_metric": (bundle.get("cv_metrics") or {}).get("primary_metric"),
            "mean_cv_score": (bundle.get("cv_metrics") or {}).get("mean_cv_score"),
            "std_cv_score": (bundle.get("cv_metrics") or {}).get("std_cv_score"),
            "cv_folds": (bundle.get("cv_metrics") or {}).get("cv_folds"),
        },
        "holdout_metrics_summary": bundle.get("metrics"),
        "library_versions": bundle.get("library_versions"),
        "created_at": bundle.get("created_at"),
        "artifact_sha256": sha256_file(artifact_path),
    }
    manifest_path.write_text(json.dumps(manifest, indent=2, sort_keys=True), encoding="utf-8")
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
    for compat_key in ("category_registry_version", "feature_policy_version", "target_col", "algorithm_key"):
        if (
            manifest.get(compat_key) is not None
            and bundle.get(compat_key) is not None
            and bundle.get(compat_key) != manifest.get(compat_key)
        ):
            raise ValueError(f"Artifact {compat_key} mismatch for {artifact_path.name}.")
    return bundle

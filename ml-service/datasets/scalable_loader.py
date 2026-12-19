"""Scalable chunked CSV/Parquet ingestion, manifest tracking, and training config contract.

Designed to ingest the 1.748M-row Punjab dataset cleanly under bounded RAM by:
1. Streaming only governed feature columns, the split group column, and target.
2. Normalizing categories/text and downcasting numeric columns per chunk.
3. Tracking memory and throughput metrics into an immutable ``dataset_manifest``.
4. Supporting deterministic locality-grouped bounded-memory sampling when ``max_rows``
   is explicitly configured, never disguising a sampled run as full-dataset training.
"""

from __future__ import annotations

import hashlib
import json
import time
import tracemalloc
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np
import pandas as pd

from config import TRAINING_RANDOM_SEED
from datasets.category_registry import EXPECTED_REGISTRY_VERSION, normalize_category_columns
from datasets.contract import (
    FEATURE_CONTRACT_VERSION,
    LEGACY_FR4_SCHEMA_VERSION,
    SCHEMA_VERSION,
    adapt_legacy_fr4_to_punjab_contract,
    detect_dataset_schema,
    validate_scenario_csv,
    validate_scenario_dataframe,
)
from datasets.sample_dataset_generator import compute_dataset_fingerprint
from governance.feature_schema import (
    FEATURE_POLICY_VERSION,
    build_feature_schema,
    downcast_numeric,
    normalize_categorical_text,
)

DEFAULT_CHUNKSIZE = 25_000


def load_training_config(config_path: Path | str) -> Dict[str, Any]:
    """Load a YAML or JSON shared training configuration (local or Colab mode)."""
    path = Path(config_path)
    if not path.is_file():
        raise FileNotFoundError(f"Training configuration file not found: {path}")
    text = path.read_text(encoding="utf-8")
    if path.suffix.lower() in {".yaml", ".yml"}:
        try:
            import yaml
        except ImportError as exc:
            raise RuntimeError(
                "PyYAML is required to read YAML training_config files. "
                "Install it with: pip install pyyaml"
            ) from exc
        loaded = yaml.safe_load(text)
    else:
        loaded = json.loads(text)
    if not isinstance(loaded, dict):
        raise ValueError("Training configuration must be a JSON/YAML mapping.")
    return loaded


def _read_header_columns(path: Path) -> Tuple[List[str], str]:
    suffix = path.suffix.lower()
    if suffix == ".csv":
        header = pd.read_csv(path, nrows=0)
        return [str(c) for c in header.columns], "csv"
    if suffix == ".parquet":
        try:
            import pyarrow.parquet as pq
        except ImportError as exc:
            raise RuntimeError(
                "Parquet ingestion requires 'pyarrow'. Install with: pip install pyarrow"
            ) from exc
        pf = pq.ParquetFile(path)
        return list(pf.schema.names), "parquet"
    if suffix in {".xlsx", ".xls"}:
        header = pd.read_excel(path, nrows=0)
        return [str(c) for c in header.columns], "excel"
    raise ValueError(f"Unsupported dataset format '{suffix}'. Expected .csv or .parquet.")


def _iter_raw_chunks(
    path: Path,
    fmt: str,
    usecols: Optional[Sequence[str]],
    chunksize: int,
):
    if fmt == "csv":
        for chunk in pd.read_csv(path, usecols=usecols, chunksize=chunksize, low_memory=False):
            yield chunk
    elif fmt == "parquet":
        import pyarrow.parquet as pq

        pf = pq.ParquetFile(path)
        for batch in pf.iter_batches(batch_size=chunksize, columns=list(usecols) if usecols else None):
            yield batch.to_pandas()
    elif fmt == "excel":
        df = pd.read_excel(path, usecols=usecols)
        yield df


def load_training_dataframe(
    file_path: Path | str,
    *,
    target_col: str,
    group_col: Optional[str] = "locality_id",
    chunksize: int = DEFAULT_CHUNKSIZE,
    max_rows: Optional[int] = None,
    validate_contract: bool = True,
    adapt_legacy_to_punjab: bool = False,
    execution_mode: str = "local",
    random_seed: int = TRAINING_RANDOM_SEED,
) -> Tuple[pd.DataFrame, Dict[str, Any]]:
    """Stream-validate and load a training DataFrame with bounded memory & full provenance.

    Never silently drops unapproved errors or hides partial row sampling:
    ``manifest["sampling_applied"]`` always reflects exact row counts read vs loaded.
    """
    path = Path(file_path)
    if not path.is_file():
        raise FileNotFoundError(f"Dataset file not found: {path}")
    if chunksize < 1:
        raise ValueError("chunksize must be >= 1.")
    if max_rows is not None and max_rows < 1:
        raise ValueError("max_rows must be >= 1 when specified.")

    t_start = time.perf_counter()
    tracemalloc.start()
    try:
        file_sha256 = compute_dataset_fingerprint(path)
        columns, fmt = _read_header_columns(path)
        detected_schema = detect_dataset_schema(columns)

        validation_report: Optional[Dict[str, Any]] = None
        validation_sec = 0.0
        if validate_contract and detected_schema == SCHEMA_VERSION and fmt == "csv":
            t_val = time.perf_counter()
            validation_report = validate_scenario_csv(
                path,
                chunksize=chunksize,
                strict_categories=True,
                target_col=target_col,
            )
            validation_sec = round(time.perf_counter() - t_val, 4)
            if not validation_report["valid"]:
                raise ValueError(
                    f"Dataset failed {SCHEMA_VERSION} contract validation: "
                    + "; ".join(validation_report["errors"])
                )
        elif validate_contract and detected_schema == SCHEMA_VERSION and fmt == "parquet":
            # Validate each Parquet record batch without materializing the full dataset.
            try:
                import pyarrow.parquet as pq
            except ImportError as exc:
                raise RuntimeError("Parquet contract validation requires pyarrow.") from exc
            t_val = time.perf_counter()
            parquet_file = pq.ParquetFile(path)
            validation_errors: List[str] = []
            evidence_classes, verification_statuses = set(), set()
            categories_present = set()
            total_records = 0
            for batch in parquet_file.iter_batches(batch_size=chunksize):
                batch_df = batch.to_pandas()
                report = validate_scenario_dataframe(
                    batch_df, strict_categories=True, target_col=target_col
                )
                total_records += int(report["total_records"])
                validation_errors.extend(report["errors"])
                evidence_classes.update(report["provenance_summary"]["evidence_classes"])
                verification_statuses.update(report["provenance_summary"]["verification_statuses"])
                categories_present.update(report["categories_present"])
            validation_report = {
                "valid": not validation_errors,
                "errors": sorted(set(validation_errors)),
                "total_records": total_records,
                "category_count": len(categories_present),
                "categories_present": sorted(categories_present),
                "provenance_summary": {
                    "evidence_classes": sorted(evidence_classes),
                    "verification_statuses": sorted(verification_statuses),
                },
                "constant_columns": [],
                "unique_counts": {},
                "duplicate_rows": 0,
                "warnings": [],
            }
            validation_sec = round(time.perf_counter() - t_val, 4)
            if not validation_report["valid"]:
                raise ValueError(
                    f"Dataset failed {SCHEMA_VERSION} Parquet contract validation: "
                    + "; ".join(validation_report["errors"])
                )

        schema_adapted_from: Optional[str] = None
        if detected_schema == LEGACY_FR4_SCHEMA_VERSION and adapt_legacy_to_punjab:
            # Adapt each legacy chunk independently so raw input is never accumulated in RAM.
            staged_paths: List[Path] = []
            total_rows_scanned = 0
            loaded_rows_acc = 0
            with tempfile.TemporaryDirectory(prefix="ml-loader-") as staging_dir:
                for chunk_index, raw_chunk in enumerate(
                    _iter_raw_chunks(path, fmt, usecols=None, chunksize=chunksize)
                ):
                    total_rows_scanned += len(raw_chunk)
                    adapted_chunk = adapt_legacy_fr4_to_punjab_contract(raw_chunk)
                    if target_col not in adapted_chunk.columns:
                        raise ValueError(
                            f"Target column '{target_col}' not found after legacy adaptation."
                        )
                    schema_adapted_from = LEGACY_FR4_SCHEMA_VERSION
                    columns = list(adapted_chunk.columns)
                    detected_schema = SCHEMA_VERSION
                    schema_spec = build_feature_schema(target_col=target_col, available_columns=columns)
                    keep_cols = list(dict.fromkeys([
                        *schema_spec["feature_columns"],
                        *([group_col] if group_col and group_col in columns else []),
                        target_col,
                    ]))
                    adapted_chunk = adapted_chunk[keep_cols].dropna(subset=[target_col])
                    if max_rows is not None:
                        remaining = max_rows - loaded_rows_acc
                        if remaining <= 0:
                            break
                        adapted_chunk = adapted_chunk.iloc[:remaining]
                    adapted_chunk = normalize_categorical_text(adapted_chunk)
                    adapted_chunk = downcast_numeric(adapted_chunk)
                    if not adapted_chunk.empty:
                        staged_path = Path(staging_dir) / f"part-{chunk_index:06d}.parquet"
                        adapted_chunk.to_parquet(staged_path)
                        staged_paths.append(staged_path)
                        loaded_rows_acc += len(adapted_chunk)
                if not staged_paths:
                    raise ValueError("No labelled rows remain after legacy schema adaptation.")
                final_df = pd.concat(
                    (pd.read_parquet(staged_path) for staged_path in staged_paths),
                    ignore_index=True,
                )
            sampling_applied = max_rows is not None and total_rows_scanned > len(final_df)
            sampling_strategy = f"legacy_chunk_cap({max_rows})" if sampling_applied else "none"
        else:
            if target_col not in columns:
                raise ValueError(f"Target column '{target_col}' not found in dataset.")
            schema_spec = build_feature_schema(
                target_col=target_col,
                available_columns=columns,
                constant_columns=(validation_report or {}).get("constant_columns"),
                unique_counts=(validation_report or {}).get("unique_counts"),
                row_count=(validation_report or {}).get("total_records"),
            )
            active_group = group_col if (group_col and group_col in columns) else None
            usecols = list(
                dict.fromkeys(
                    [
                        *schema_spec["feature_columns"],
                        *([active_group] if active_group else []),
                        target_col,
                    ]
                )
            )

            staged_paths: List[Path] = []
            total_rows_scanned = 0
            valid_target_rows_seen = 0
            loaded_rows_acc = 0
            capped_by_max_rows = False

            # Obtain a valid-row denominator when contract validation was delegated.
            total_known = (validation_report or {}).get("total_records")
            if max_rows is not None and total_known is None and active_group:
                total_known = 0
                for count_chunk in _iter_raw_chunks(path, fmt, usecols=[target_col], chunksize=chunksize):
                    total_known += int(count_chunk[target_col].notna().sum())

            selected_localities = None
            if max_rows is not None and active_group and total_known and total_known > max_rows:
                locality_counts: Dict[str, int] = {}
                for count_chunk in _iter_raw_chunks(
                    path, fmt, usecols=[active_group, target_col], chunksize=chunksize
                ):
                    valid = count_chunk.dropna(subset=[target_col])
                    for locality, count in valid[active_group].astype(str).value_counts().items():
                        locality_counts[str(locality)] = locality_counts.get(str(locality), 0) + int(count)
                ordered_localities = sorted(
                    locality_counts,
                    key=lambda locality: hashlib.blake2b(
                        f"{random_seed}:{locality}".encode("utf-8"), digest_size=8
                    ).digest(),
                )
                selected_localities = set()
                selected_rows = 0
                for locality in ordered_localities:
                    locality_rows = locality_counts[locality]
                    if selected_localities and selected_rows + locality_rows > max_rows:
                        break
                    selected_localities.add(locality)
                    selected_rows += locality_rows
                    if selected_rows >= max_rows:
                        break

            with tempfile.TemporaryDirectory(prefix="ml-loader-") as staging_dir:
                for raw_chunk in _iter_raw_chunks(path, fmt, usecols=usecols, chunksize=chunksize):
                    total_rows_scanned += len(raw_chunk)
                    chunk = raw_chunk.dropna(subset=[target_col])
                    valid_target_rows_seen += len(chunk)
                    if chunk.empty:
                        continue

                    if "business_category" in chunk.columns:
                        chunk, _ = normalize_category_columns(
                            chunk, allow_legacy_aliases=True, inplace=False
                        )

                    if max_rows is not None:
                        if active_group and selected_localities is not None:
                            chunk = chunk.loc[chunk[active_group].astype(str).isin(selected_localities)]
                        else:
                            remaining = max_rows - loaded_rows_acc
                            if remaining <= 0:
                                capped_by_max_rows = True
                                break
                            if len(chunk) > remaining:
                                capped_by_max_rows = True
                                chunk = chunk.iloc[:remaining]

                    if chunk.empty:
                        continue

                    chunk = normalize_categorical_text(chunk)
                    chunk = downcast_numeric(chunk)
                    staged_path = Path(staging_dir) / f"part-{len(staged_paths):06d}.parquet"
                    chunk.to_parquet(staged_path)
                    staged_paths.append(staged_path)
                    loaded_rows_acc += len(chunk)

                    if max_rows is not None and loaded_rows_acc >= max_rows and selected_localities is None:
                        capped_by_max_rows = True
                        break

                final_df = (
                    pd.concat(
                        (pd.read_parquet(staged_path) for staged_path in staged_paths),
                        ignore_index=True,
                    )
                    if staged_paths
                    else pd.DataFrame(columns=usecols)
                )

            sampling_applied = bool(
                capped_by_max_rows
                or (max_rows is not None and valid_target_rows_seen > len(final_df))
            )
            sampling_strategy = (
                f"deterministic_complete_locality_groups(max_rows={max_rows})"
                if sampling_applied and active_group and selected_localities is not None
                else (f"streaming_cap(max_rows={max_rows})" if sampling_applied else "none")
            )

        current_bytes, peak_bytes = tracemalloc.get_traced_memory()
        total_sec = round(time.perf_counter() - t_start, 4)
        throughput = (
            round(total_rows_scanned / max(validation_sec or total_sec, 1e-6), 1)
            if total_rows_scanned > 0
            else 0.0
        )

        manifest = {
            "manifest_version": "punjab-dataset-manifest-v1",
            "execution_mode": execution_mode,
            "file_name": path.name,
            "file_format": fmt,
            "file_size_bytes": int(path.stat().st_size),
            "dataset_fingerprint": file_sha256,
            "detected_schema": detected_schema,
            "schema_adapted_from": schema_adapted_from,
            "feature_contract_version": FEATURE_CONTRACT_VERSION,
            "feature_policy_version": FEATURE_POLICY_VERSION,
            "category_registry_version": EXPECTED_REGISTRY_VERSION,
            "target_col": target_col,
            "group_column": group_col if group_col and group_col in final_df.columns else None,
            "chunksize": int(chunksize),
            "total_rows_in_source": int(total_rows_scanned),
            "loaded_rows": int(len(final_df)),
            "sampling_applied": bool(sampling_applied),
            "sampling_strategy": sampling_strategy,
            "max_rows_limit": max_rows,
            "validation_duration_sec": validation_sec,
            "total_ingestion_sec": total_sec,
            "validation_throughput_rows_per_sec": throughput,
            "peak_traced_memory_mb": round(peak_bytes / (1024 * 1024), 3),
            "dataframe_memory_mb": round(float(final_df.memory_usage(deep=False).sum()) / (1024 * 1024), 3),
            "columns_loaded": [str(c) for c in final_df.columns],
            "validation_summary": (
                {
                    "valid": validation_report["valid"],
                    "category_count": validation_report["category_count"],
                    "duplicate_rows": validation_report["duplicate_rows"],
                    "warnings_count": len(validation_report["warnings"]),
                }
                if validation_report
                else None
            ),
        }
        return final_df, manifest
    except MemoryError as exc:
        raise MemoryError(
            f"Out of memory while ingesting '{path.name}' (chunksize={chunksize}, max_rows={max_rows}). "
            "Reduce chunksize, set max_rows for bounded-memory exploration, or run in Google Colab high-RAM runtime."
        ) from exc
    finally:
        if tracemalloc.is_tracing():
            tracemalloc.stop()

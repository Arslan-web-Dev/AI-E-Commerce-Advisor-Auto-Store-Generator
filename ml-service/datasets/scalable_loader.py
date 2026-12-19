"""Scalable chunked CSV/Parquet ingestion, manifest tracking, and training config contract.

Designed to ingest the 1.748M-row Punjab dataset cleanly under bounded RAM by:
1. Streaming only governed feature columns, the split group column, and target.
2. Normalizing categories/text and downcasting numeric columns per chunk.
3. Tracking memory and throughput metrics into an immutable ``dataset_manifest``.
4. Supporting deterministic locality-grouped bounded-memory sampling when ``max_rows``
   is explicitly configured, never disguising a sampled run as full-dataset training.
5. Publishing partitioned Parquet staging atomically with per-part SHA-256 checksums,
   cleaning stale shards from earlier staging runs, and verifying manifest integrity
   before any partition is read.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import tempfile
import time
import tracemalloc
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np
import pandas as pd

from config import TRAINING_RANDOM_SEED
from datasets.category_registry import EXPECTED_REGISTRY_VERSION, normalize_category_columns
from datasets.contract import (
    FEATURE_CONTRACT_VERSION,
    LEGACY_FR4_SCHEMA_VERSION,
    RAW_COLUMNS,
    SCHEMA_VERSION,
    _finalize_validation_report,
    _init_validation_state,
    _update_validation_state,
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
PARQUET_MANIFEST_NAME = "parquet_manifest.json"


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


def load_parquet_manifest(path: Path | str) -> Optional[Dict[str, Any]]:
    """Read a staging manifest when present; fail closed if it is malformed."""
    directory = Path(path)
    if not directory.is_dir():
        return None
    manifest_path = directory / PARQUET_MANIFEST_NAME
    if not manifest_path.is_file():
        return None
    try:
        payload = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError) as exc:
        raise ValueError(f"Invalid Parquet manifest at {manifest_path}: {exc}") from exc
    if not isinstance(payload, dict):
        raise ValueError(f"Invalid Parquet manifest at {manifest_path}: expected object.")
    return payload


def _parquet_header_columns(part_path: Path) -> List[str]:
    import pyarrow.parquet as pq

    try:
        return [str(name) for name in pq.ParquetFile(part_path).schema.names]
    except Exception as exc:
        raise ValueError(f"Unable to read Parquet schema for '{part_path.name}': {exc}") from exc


def _validate_partition_schema_consistency(parts: Sequence[Path]) -> List[str]:
    """Fail closed when partition files disagree on column names."""
    if not parts:
        raise FileNotFoundError("No Parquet partition files found.")
    expected: Optional[List[str]] = None
    for part in parts:
        columns = _parquet_header_columns(part)
        if not columns:
            raise ValueError(f"Parquet partition '{part.name}' has no columns.")
        if expected is None:
            expected = columns
        elif columns != expected:
            missing = sorted(set(expected) - set(columns))
            extra = sorted(set(columns) - set(expected))
            raise ValueError(
                f"Parquet partition schema mismatch in '{part.name}': "
                f"missing={missing[:10]}, unexpected={extra[:10]}."
            )
    return expected or []


def verify_parquet_partitions(
    path: Path | str,
    *,
    verify_checksums: bool = True,
) -> Tuple[List[Path], Optional[Dict[str, Any]]]:
    """Resolve Parquet part files and enforce staging manifest integrity.

    When a ``parquet_manifest.json`` is present, the files on disk must match
    the manifest's ``partition_files`` exactly (no stale or missing shards) and,
    when checksums were recorded, every part's SHA-256 must match.  Every part
    must also expose identical column names.
    """
    dataset_path = Path(path)
    if dataset_path.is_file():
        if dataset_path.suffix.lower() != ".parquet":
            raise ValueError(f"Expected a .parquet file or directory: {dataset_path}")
        _validate_partition_schema_consistency([dataset_path])
        return [dataset_path], None
    if not dataset_path.is_dir():
        raise FileNotFoundError(f"Dataset path not found: {dataset_path}")

    manifest = load_parquet_manifest(dataset_path)
    if manifest is None:
        parts = sorted(p for p in dataset_path.rglob("*.parquet") if p.is_file())
        if not parts:
            raise FileNotFoundError(f"No .parquet part files found in directory: {dataset_path}")
        _validate_partition_schema_consistency(parts)
        return parts, None

    manifest_version = manifest.get("manifest_version")
    if manifest_version != "punjab-dataset-manifest-v2":
        raise ValueError(
            "Unsupported Parquet manifest_version "
            f"{manifest_version!r}; expected 'punjab-dataset-manifest-v2'."
        )

    listed = manifest.get("partition_files")
    if (
        not isinstance(listed, list)
        or not listed
        or not all(isinstance(x, str) and x for x in listed)
    ):
        raise ValueError("Parquet manifest has invalid or empty partition_files list.")
    if len(set(listed)) != len(listed):
        raise ValueError("Parquet manifest contains duplicate partition_files entries.")
    if manifest.get("partition_count") is not None:
        try:
            declared_count = int(manifest["partition_count"])
        except (TypeError, ValueError) as exc:
            raise ValueError("Parquet manifest partition_count must be an integer.") from exc
        if declared_count != len(listed):
            raise ValueError(
                "Parquet manifest partition_count does not match partition_files length."
            )
    for name in listed:
        relative = Path(name)
        if relative.is_absolute() or ".." in relative.parts:
            raise ValueError(f"Unsafe partition file path in Parquet manifest: {name}")

    actual_parts = sorted(p for p in dataset_path.rglob("*.parquet") if p.is_file())
    actual_rel = {p.relative_to(dataset_path).as_posix() for p in actual_parts}
    listed_set = set(listed)
    if actual_rel != listed_set:
        stale = sorted(actual_rel - listed_set)
        missing = sorted(listed_set - actual_rel)
        raise ValueError(
            "Parquet directory does not match parquet_manifest.json partition_files "
            f"(stale={stale[:5]}, missing={missing[:5]}). Re-stage the dataset to avoid "
            "training on stale shards."
        )

    checksums = manifest.get("partition_checksums")
    if verify_checksums:
        if not isinstance(checksums, dict):
            raise ValueError(
                "Parquet manifest is missing a valid partition_checksums mapping; "
                "refusing to load unverified shards."
            )
        extra_checksums = sorted(set(checksums) - listed_set)
        if extra_checksums:
            raise ValueError(
                "Parquet manifest partition_checksums references undeclared partition(s): "
                f"{extra_checksums[:5]}."
            )
        for name in listed:
            expected = checksums.get(name)
            part_path = dataset_path / name
            if not isinstance(expected, str) or not expected:
                raise ValueError(f"Parquet manifest missing checksum for partition '{name}'.")
            actual = compute_dataset_fingerprint(part_path)
            if actual != expected:
                raise ValueError(
                    f"Parquet partition checksum mismatch for '{name}'; refusing to load "
                    "modified or stale shards."
                )

    ordered_parts = [dataset_path / name for name in listed]
    header_columns = _validate_partition_schema_consistency(ordered_parts)

    columns_loaded = manifest.get("columns_loaded")
    if columns_loaded is not None:
        if (
            not isinstance(columns_loaded, list)
            or [str(column) for column in columns_loaded] != header_columns
        ):
            raise ValueError(
                "Parquet manifest columns_loaded does not match the verified Parquet "
                "partition schema."
            )

    if "loaded_rows" in manifest:
        declared_rows = manifest.get("loaded_rows")
        if (
            isinstance(declared_rows, bool)
            or not isinstance(declared_rows, int)
            or declared_rows < 0
        ):
            raise ValueError(
                "Parquet manifest loaded_rows must be a non-negative integer."
            )
        import pyarrow.parquet as pq

        actual_rows = sum(
            int(pq.ParquetFile(part).metadata.num_rows) for part in ordered_parts
        )
        if actual_rows != declared_rows:
            raise ValueError(
                f"Parquet manifest loaded_rows ({declared_rows}) does not match actual "
                f"partition row count ({actual_rows}); refusing tampered or stale shards."
            )
    return ordered_parts, manifest


def _parquet_part_files(path: Path) -> List[Path]:
    parts, _ = verify_parquet_partitions(path)
    return parts


def _read_header_columns(path: Path) -> Tuple[List[str], str]:
    if path.is_dir():
        parts = _parquet_part_files(path)
        return _parquet_header_columns(parts[0]), "parquet"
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

        for part_path in _parquet_part_files(path):
            pf = pq.ParquetFile(part_path)
            for batch in pf.iter_batches(
                batch_size=chunksize, columns=list(usecols) if usecols else None
            ):
                yield batch.to_pandas()
    elif fmt == "excel":
        df = pd.read_excel(path, usecols=usecols)
        yield df


def validate_parquet_dataset(
    path: Path | str,
    *,
    chunksize: int = DEFAULT_CHUNKSIZE,
    strict_categories: bool = True,
    target_col: Optional[str] = None,
    strict_financial_consistency: bool = False,
) -> Dict[str, Any]:
    """Validate a single Parquet file or partitioned Parquet directory batch-by-batch.

    Streams every partition through the same validation accumulator used by
    :func:`validate_scenario_csv`, returning the complete contract report
    (constant columns, unique counts, duplicate detection, warnings, etc.)
    while enforcing manifest/checksum/partition-schema integrity first.
    """
    try:
        import pyarrow.parquet as pq
    except ImportError as exc:
        raise RuntimeError("Parquet contract validation requires pyarrow.") from exc

    dataset_path = Path(path)
    parts, manifest = verify_parquet_partitions(dataset_path)
    header_columns = _validate_partition_schema_consistency(parts)
    state = _init_validation_state(header_columns)
    for part_path in parts:
        parquet_file = pq.ParquetFile(part_path)
        for batch in parquet_file.iter_batches(batch_size=chunksize):
            batch_df = batch.to_pandas()
            _update_validation_state(state, batch_df)

    report = _finalize_validation_report(
        state,
        strict_categories=strict_categories,
        target_col=target_col,
        strict_financial_consistency=strict_financial_consistency,
    )
    report["part_count"] = len(parts)
    report["partition_files"] = [part.name for part in parts]
    report["staging_manifest_verified"] = manifest is not None
    return report


def _dataset_size_and_fingerprint(path: Path) -> Tuple[int, str]:
    if path.is_file():
        return int(path.stat().st_size), compute_dataset_fingerprint(path)
    parts, _ = verify_parquet_partitions(path)
    hasher = hashlib.sha256()
    total_size = 0
    for part in parts:
        total_size += int(part.stat().st_size)
        hasher.update(part.name.encode("utf-8"))
        hasher.update(compute_dataset_fingerprint(part).encode("utf-8"))
    return total_size, hasher.hexdigest()


def _validate_group_values(series: pd.Series, group_col: str) -> None:
    """Fail closed on null/empty locality values before grouped sampling."""
    if series.isna().any():
        raise ValueError(
            f"Group column '{group_col}' contains {int(series.isna().sum())} null value(s); "
            "cannot perform fail-closed locale-aware sampling/training."
        )
    stripped = series.astype(str).str.strip()
    empty = int((stripped == "").sum())
    if empty:
        raise ValueError(
            f"Group column '{group_col}' contains {empty} empty string value(s); "
            "cannot perform fail-closed locale-aware sampling/training."
        )


def _select_localities_within_budget(
    locality_counts: Dict[str, int],
    *,
    max_rows: int,
    random_seed: int,
) -> set[str]:
    """Deterministically choose complete localities without exceeding ``max_rows``.

    Localities are ranked by a stable hash.  Any locality whose complete row
    count would exceed the remaining budget is skipped (never truncated and
    never allowed to push the sample above ``max_rows``).  If no complete
    locality fits, fail closed rather than silently truncating groups.
    """
    ordered_localities = sorted(
        locality_counts,
        key=lambda locality: hashlib.blake2b(
            f"{random_seed}:{locality}".encode("utf-8"), digest_size=8
        ).digest(),
    )
    selected: set[str] = set()
    selected_rows = 0
    for locality in ordered_localities:
        locality_rows = int(locality_counts[locality])
        if selected_rows + locality_rows > max_rows:
            continue
        selected.add(locality)
        selected_rows += locality_rows
        if selected_rows >= max_rows:
            break
    if not selected:
        raise ValueError(
            f"max_rows={max_rows} is smaller than every complete locality group; "
            "refusing to truncate groups or exceed max_rows."
        )
    return selected


def _publish_staging_directory(staging_dir: Path, out_dir: Path) -> None:
    """Replace ``out_dir`` with a completed staging directory and drop stale shards."""
    backup_dir: Optional[Path] = None
    if out_dir.exists():
        if out_dir.is_file():
            raise ValueError(f"Staging output path is an existing file: {out_dir}")
        backup_dir = Path(
            tempfile.mkdtemp(prefix=f".{out_dir.name}.backup-", dir=str(out_dir.parent))
        )
        backup_dir.rmdir()
        out_dir.rename(backup_dir)
    try:
        staging_dir.rename(out_dir)
    except Exception:
        if backup_dir is not None and backup_dir.exists() and not out_dir.exists():
            backup_dir.rename(out_dir)
        raise
    if backup_dir is not None and backup_dir.exists():
        shutil.rmtree(backup_dir, ignore_errors=True)


def stage_to_partitioned_parquet(
    file_path: Path | str,
    output_dir: Path | str,
    *,
    target_col: str,
    group_col: Optional[str] = "locality_id",
    chunksize: int = DEFAULT_CHUNKSIZE,
    max_rows: Optional[int] = None,
    validate_contract: bool = True,
    adapt_legacy_to_punjab: bool = False,
    execution_mode: str = "local",
    random_seed: int = TRAINING_RANDOM_SEED,
) -> Dict[str, Any]:
    """Stream CSV/Parquet into a persistent partitioned Parquet dataset without materializing RAM.

    Writes ``part-XXXXXX.parquet`` shards + ``parquet_manifest.json`` inside
    ``output_dir`` atomically via a temporary sibling directory.  Existing
    generated shards/manifests in ``output_dir`` are replaced, so stale higher
    numbered parts can never survive a re-stage.  Each part's SHA-256 checksum
    is recorded in the manifest.
    """
    path = Path(file_path)
    out_dir = Path(output_dir)
    if not path.exists():
        raise FileNotFoundError(f"Dataset path not found: {path}")
    if chunksize < 1:
        raise ValueError("chunksize must be >= 1.")
    if max_rows is not None and max_rows < 1:
        raise ValueError("max_rows must be >= 1 when specified.")
    try:
        if path.resolve() == out_dir.resolve():
            raise ValueError("Staging output directory must differ from the input dataset path.")
    except OSError:
        pass

    out_dir.parent.mkdir(parents=True, exist_ok=True)
    staging_dir = Path(
        tempfile.mkdtemp(prefix=f".{out_dir.name}.staging-", dir=str(out_dir.parent))
    )
    t_start = time.perf_counter()
    tracemalloc.start()
    try:
        file_size_bytes, file_sha256 = _dataset_size_and_fingerprint(path)
        columns, fmt = _read_header_columns(path)
        detected_schema = detect_dataset_schema(columns)
        partial_schema_name = f"{SCHEMA_VERSION}-partial"

        validation_report: Optional[Dict[str, Any]] = None
        validation_sec = 0.0
        if validate_contract and detected_schema == partial_schema_name:
            missing_required = [col for col in RAW_COLUMNS if col not in columns]
            raise ValueError(
                f"Dataset exposes a partial {SCHEMA_VERSION} schema and fails closed under "
                f"contract validation; missing required columns: {missing_required}."
            )
        if validate_contract and detected_schema == SCHEMA_VERSION:
            t_val = time.perf_counter()
            if fmt == "csv":
                validation_report = validate_scenario_csv(
                    path,
                    chunksize=chunksize,
                    strict_categories=True,
                    target_col=target_col,
                )
            elif fmt == "parquet":
                validation_report = validate_parquet_dataset(
                    path,
                    chunksize=chunksize,
                    strict_categories=True,
                    target_col=target_col,
                )
            elif fmt == "excel":
                validation_report = validate_scenario_dataframe(
                    pd.read_excel(path),
                    strict_categories=True,
                    target_col=target_col,
                )
            validation_sec = round(time.perf_counter() - t_val, 4)
            if validation_report is not None and not validation_report["valid"]:
                raise ValueError(
                    f"Dataset failed {SCHEMA_VERSION} contract validation: "
                    + "; ".join(validation_report["errors"])
                )

        source_total_rows: Optional[int] = None
        if validation_report is not None and "total_records" in validation_report:
            source_total_rows = int(validation_report["total_records"])
        elif fmt == "parquet":
            import pyarrow.parquet as pq

            source_total_rows = int(
                sum(pq.ParquetFile(part).metadata.num_rows for part in _parquet_part_files(path))
            )

        schema_adapted_from: Optional[str] = None
        staged_paths: List[Path] = []
        total_rows_scanned = 0
        valid_target_rows_seen = 0
        loaded_rows_acc = 0
        capped_by_max_rows = False
        columns_loaded: List[str] = []
        scan_complete = True

        if detected_schema == LEGACY_FR4_SCHEMA_VERSION and adapt_legacy_to_punjab:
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
                keep_cols = list(
                    dict.fromkeys(
                        [
                            *schema_spec["feature_columns"],
                            *([group_col] if group_col and group_col in columns else []),
                            target_col,
                        ]
                    )
                )
                adapted_chunk = adapted_chunk[keep_cols]
                if group_col and group_col in adapted_chunk.columns:
                    _validate_group_values(adapted_chunk[group_col], str(group_col))
                adapted_chunk = adapted_chunk.dropna(subset=[target_col])
                if adapted_chunk.empty:
                    continue
                valid_target_rows_seen += len(adapted_chunk)
                if max_rows is not None:
                    remaining = max_rows - loaded_rows_acc
                    if remaining <= 0:
                        capped_by_max_rows = True
                        scan_complete = False
                        break
                    if len(adapted_chunk) > remaining:
                        capped_by_max_rows = True
                        adapted_chunk = adapted_chunk.iloc[:remaining]
                adapted_chunk = normalize_categorical_text(adapted_chunk)
                adapted_chunk = downcast_numeric(adapted_chunk)
                if not adapted_chunk.empty:
                    staged_path = staging_dir / f"part-{len(staged_paths):06d}.parquet"
                    adapted_chunk.to_parquet(staged_path, index=False)
                    staged_paths.append(staged_path)
                    loaded_rows_acc += len(adapted_chunk)
                    columns_loaded = [str(c) for c in adapted_chunk.columns]
            if not staged_paths:
                raise ValueError("No labelled rows remain after legacy schema adaptation.")
            sampling_applied = bool(
                capped_by_max_rows or valid_target_rows_seen > loaded_rows_acc
            )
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
            columns_loaded = list(usecols)

            total_known = (validation_report or {}).get("total_records")
            if total_known is None:
                total_known = source_total_rows
            if max_rows is not None and total_known is None and active_group:
                total_known = 0
                for count_chunk in _iter_raw_chunks(
                    path, fmt, usecols=[active_group, target_col], chunksize=chunksize
                ):
                    valid = count_chunk.dropna(subset=[target_col])
                    if not valid.empty:
                        _validate_group_values(valid[active_group], str(active_group))
                    total_known += int(len(valid))

            selected_localities: Optional[set[str]] = None
            if max_rows is not None and active_group and total_known and total_known > max_rows:
                locality_counts: Dict[str, int] = {}
                for count_chunk in _iter_raw_chunks(
                    path, fmt, usecols=[active_group, target_col], chunksize=chunksize
                ):
                    valid = count_chunk.dropna(subset=[target_col])
                    if valid.empty:
                        continue
                    _validate_group_values(valid[active_group], str(active_group))
                    for locality, count in valid[active_group].astype(str).value_counts().items():
                        locality_counts[str(locality)] = (
                            locality_counts.get(str(locality), 0) + int(count)
                        )
                selected_localities = _select_localities_within_budget(
                    locality_counts,
                    max_rows=int(max_rows),
                    random_seed=int(random_seed),
                )

            for raw_chunk in _iter_raw_chunks(path, fmt, usecols=usecols, chunksize=chunksize):
                total_rows_scanned += len(raw_chunk)
                # Validate the split group on raw rows (including rows later dropped
                # for a missing target) so null/empty localities fail closed.
                if active_group and active_group in raw_chunk.columns:
                    _validate_group_values(raw_chunk[active_group], str(active_group))
                chunk = raw_chunk.dropna(subset=[target_col])
                if chunk.empty:
                    continue
                if active_group and active_group in chunk.columns:
                    _validate_group_values(chunk[active_group], str(active_group))
                valid_target_rows_seen += len(chunk)

                if "business_category" in chunk.columns:
                    chunk, _ = normalize_category_columns(
                        chunk, allow_legacy_aliases=True, inplace=False
                    )

                if max_rows is not None and selected_localities is not None:
                    chunk = chunk.loc[
                        chunk[active_group].astype(str).isin(selected_localities)
                    ]
                elif max_rows is not None:
                    remaining = max_rows - loaded_rows_acc
                    if remaining <= 0:
                        capped_by_max_rows = True
                        scan_complete = False
                        break
                    if len(chunk) > remaining:
                        capped_by_max_rows = True
                        chunk = chunk.iloc[:remaining]

                if chunk.empty:
                    continue

                chunk = normalize_categorical_text(chunk)
                chunk = downcast_numeric(chunk)
                staged_path = staging_dir / f"part-{len(staged_paths):06d}.parquet"
                chunk.to_parquet(staged_path, index=False)
                staged_paths.append(staged_path)
                loaded_rows_acc += len(chunk)
                columns_loaded = [str(c) for c in chunk.columns]

            if not staged_paths:
                raise ValueError("No labelled rows remain after target filtering and sampling.")
            sampling_applied = bool(
                selected_localities is not None
                or capped_by_max_rows
                or valid_target_rows_seen > loaded_rows_acc
            )
            sampling_strategy = (
                f"deterministic_complete_locality_groups(max_rows={max_rows})"
                if sampling_applied and active_group and selected_localities is not None
                else (f"streaming_cap(max_rows={max_rows})" if sampling_applied else "none")
            )

        part_checksums = {
            part.name: compute_dataset_fingerprint(part) for part in staged_paths
        }
        source_rows_value = (
            int(source_total_rows)
            if source_total_rows is not None
            else int(total_rows_scanned)
        )
        current_bytes, peak_bytes = tracemalloc.get_traced_memory()
        total_sec = round(time.perf_counter() - t_start, 4)
        throughput = (
            round(total_rows_scanned / max(validation_sec or total_sec, 1e-6), 1)
            if total_rows_scanned > 0
            else 0.0
        )

        validation_summary: Optional[Dict[str, Any]] = None
        if validation_report is not None:
            validation_summary = {
                "valid": bool(validation_report["valid"]),
                "total_records": int(validation_report["total_records"]),
                "total_columns": int(validation_report.get("total_columns", len(columns))),
                "category_count": int(validation_report["category_count"]),
                "duplicate_rows": int(validation_report["duplicate_rows"]),
                "warnings_count": len(validation_report["warnings"]),
                "errors_count": len(validation_report["errors"]),
                "constant_columns": list(validation_report.get("constant_columns", [])),
                "provenance_summary": dict(
                    validation_report.get("provenance_summary", {})
                ),
            }

        manifest = {
            "manifest_version": "punjab-dataset-manifest-v2",
            "execution_mode": execution_mode,
            "file_name": path.name,
            "file_format": fmt,
            "file_size_bytes": file_size_bytes,
            "dataset_fingerprint": file_sha256,
            "detected_schema": detected_schema,
            "schema_adapted_from": schema_adapted_from,
            "feature_contract_version": FEATURE_CONTRACT_VERSION,
            "feature_policy_version": FEATURE_POLICY_VERSION,
            "category_registry_version": EXPECTED_REGISTRY_VERSION,
            "target_col": target_col,
            "group_column": group_col if group_col and group_col in columns_loaded else None,
            "chunksize": int(chunksize),
            "total_rows_in_source": source_rows_value,
            "source_row_count_is_complete": bool(
                source_total_rows is not None or scan_complete
            ),
            "total_rows_scanned": int(total_rows_scanned),
            "loaded_rows": int(loaded_rows_acc),
            "sampling_applied": bool(sampling_applied),
            "sampling_strategy": sampling_strategy,
            "max_rows_limit": max_rows,
            "random_seed": int(random_seed),
            "partitioned_parquet_dir": str(out_dir),
            "partition_count": len(staged_paths),
            "partition_files": [p.name for p in staged_paths],
            "partition_checksums": part_checksums,
            "materialized_in_memory": False,
            "contract_validation_performed": validation_report is not None,
            "validation_duration_sec": validation_sec,
            "total_ingestion_sec": total_sec,
            "validation_throughput_rows_per_sec": throughput,
            "peak_traced_memory_mb": round(peak_bytes / (1024 * 1024), 3),
            "columns_loaded": columns_loaded,
            "validation_summary": validation_summary,
        }
        (staging_dir / PARQUET_MANIFEST_NAME).write_text(
            json.dumps(manifest, indent=2), encoding="utf-8"
        )
        _publish_staging_directory(staging_dir, out_dir)
        return manifest
    except MemoryError as exc:
        raise MemoryError(
            f"Out of memory while staging '{path.name}' (chunksize={chunksize}, max_rows={max_rows})."
        ) from exc
    finally:
        if tracemalloc.is_tracing():
            tracemalloc.stop()
        if staging_dir.exists():
            shutil.rmtree(staging_dir, ignore_errors=True)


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
    """Stream-validate, stage to partitioned Parquet, and load a training DataFrame.

    Delegates chunked validation, schema adaptation, locality-complete sampling,
    and Parquet partitioning to :func:`stage_to_partitioned_parquet`, then reads
    the staged partitions into memory with ``materialized_in_memory=True``.
    """
    path = Path(file_path)
    if not path.exists():
        raise FileNotFoundError(f"Dataset file not found: {path}")

    t_start = time.perf_counter()
    tracemalloc.start()
    try:
        with tempfile.TemporaryDirectory(prefix="ml-loader-") as staging_dir:
            manifest = stage_to_partitioned_parquet(
                path,
                staging_dir,
                target_col=target_col,
                group_col=group_col,
                chunksize=chunksize,
                max_rows=max_rows,
                validate_contract=validate_contract,
                adapt_legacy_to_punjab=adapt_legacy_to_punjab,
                execution_mode=execution_mode,
                random_seed=random_seed,
            )
            part_paths, _ = verify_parquet_partitions(staging_dir)
            final_df = (
                pd.concat(
                    (pd.read_parquet(part_path) for part_path in part_paths),
                    ignore_index=True,
                )
                if part_paths
                else pd.DataFrame(columns=manifest["columns_loaded"])
            )

        _, peak_bytes = tracemalloc.get_traced_memory()
        manifest["materialized_in_memory"] = True
        manifest["partitioned_parquet_dir"] = None
        manifest["total_ingestion_sec"] = round(time.perf_counter() - t_start, 4)
        manifest["peak_traced_memory_mb"] = max(
            manifest.get("peak_traced_memory_mb", 0.0),
            round(peak_bytes / (1024 * 1024), 3),
        )
        manifest["dataframe_memory_mb"] = round(
            float(final_df.memory_usage(deep=False).sum()) / (1024 * 1024), 3
        )
        return final_df, manifest
    except MemoryError as exc:
        raise MemoryError(
            f"Out of memory while ingesting '{path.name}' (chunksize={chunksize}, max_rows={max_rows}). "
            "Reduce chunksize, set max_rows for bounded-memory exploration, or run in Google Colab high-RAM runtime."
        ) from exc
    finally:
        if tracemalloc.is_tracing():
            tracemalloc.stop()


def load_staged_parquet_dataframe(
    staged_dir: Path | str,
    *,
    expected_target_col: Optional[str] = None,
    expected_group_col: Optional[str] = None,
) -> Tuple[pd.DataFrame, Dict[str, Any]]:
    """Materialize an already-staged, manifest-verified Parquet directory into memory.

    Unlike :func:`load_training_dataframe` (which re-stages its input into a
    temporary directory), this preserves the original staging manifest
    (validation summary, dataset fingerprint, per-part checksums) and fails
    closed when the manifest is absent or declares a different target/group.
    """
    directory = Path(staged_dir)
    t_start = time.perf_counter()
    tracemalloc.start()
    try:
        if not directory.is_dir():
            raise FileNotFoundError(f"Staged Parquet directory not found: {directory}")
        part_paths, manifest = verify_parquet_partitions(directory)
        if manifest is None:
            raise ValueError(
                f"Staged Parquet directory '{directory}' is missing parquet_manifest.json; "
                "re-stage the validated source dataset to establish provenance."
            )
        manifest_target = manifest.get("target_col")
        if expected_target_col is not None and manifest_target != expected_target_col:
            raise ValueError(
                f"Staged Parquet manifest target_col '{manifest_target}' does not match "
                f"requested target '{expected_target_col}'."
            )
        manifest_group = manifest.get("group_column")
        if expected_group_col is not None and manifest_group != expected_group_col:
            raise ValueError(
                f"Staged Parquet manifest group_column '{manifest_group}' does not match "
                f"requested group column '{expected_group_col}'."
            )
        final_df = (
            pd.concat(
                (pd.read_parquet(part_path) for part_path in part_paths),
                ignore_index=True,
            )
            if part_paths
            else pd.DataFrame()
        )
        if "loaded_rows" in manifest and len(final_df) != int(manifest["loaded_rows"]):
            raise ValueError(
                f"Staged Parquet materialized {len(final_df)} rows but manifest "
                f"loaded_rows is {manifest['loaded_rows']}."
            )
        _, peak_bytes = tracemalloc.get_traced_memory()
        resolved = dict(manifest)
        resolved["materialized_in_memory"] = True
        resolved["partitioned_parquet_dir"] = str(directory)
        resolved["materialization_sec"] = round(time.perf_counter() - t_start, 4)
        resolved["materialization_peak_traced_memory_mb"] = round(
            peak_bytes / (1024 * 1024), 3
        )
        resolved["dataframe_memory_mb"] = round(
            float(final_df.memory_usage(deep=False).sum()) / (1024 * 1024), 3
        )
        return final_df, resolved
    finally:
        if tracemalloc.is_tracing():
            tracemalloc.stop()

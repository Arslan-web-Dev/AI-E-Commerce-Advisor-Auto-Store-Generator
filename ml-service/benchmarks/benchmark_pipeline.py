"""Reproducible RSS/runtime benchmark runner for the staged ML pipeline.

Every number written by this script is measured during the run.  The
``full_1748000`` profile fails closed with a clear pending error when the real
1,748,000-row dataset is absent; it never synthesizes or substitutes a result.

Usage (from the repository root, with ``ML_SERVICE_API_KEY`` set):

    python ml-service/benchmarks/benchmark_pipeline.py --profile smoke_synthetic
    python ml-service/benchmarks/benchmark_pipeline.py --profile full_1748000 \\
        --dataset-path /path/to/Punjab_Full_Dataset_1_748_000_Complete.csv \\
        --output ml-service/benchmarks/results/full_1748000.json
"""

from __future__ import annotations

import argparse
import ctypes
import datetime
import json
import os
import platform
import sys
import tempfile
import threading
import time
import tracemalloc
from pathlib import Path
from typing import Any, Dict, Optional

import numpy as np
import pandas as pd

BENCHMARKS_DIR = Path(__file__).resolve().parent
ML_SERVICE_DIR = BENCHMARKS_DIR.parent
REPO_ROOT = ML_SERVICE_DIR.parent
if str(ML_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_SERVICE_DIR))

DEFAULT_CONFIG_PATH = BENCHMARKS_DIR / "benchmark_config.json"


def _process_rss_bytes() -> Optional[int]:
    """Return current process RSS in bytes using available platform APIs."""
    try:
        import psutil  # type: ignore

        return int(psutil.Process(os.getpid()).memory_info().rss)
    except Exception:
        pass
    if sys.platform == "win32":
        try:
            from ctypes import wintypes

            class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
                _fields_ = [
                    ("cb", wintypes.DWORD),
                    ("PageFaultCount", wintypes.DWORD),
                    ("PeakWorkingSetSize", ctypes.c_size_t),
                    ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t),
                    ("PeakPagefileUsage", ctypes.c_size_t),
                ]

            counters = PROCESS_MEMORY_COUNTERS()
            counters.cb = ctypes.sizeof(PROCESS_MEMORY_COUNTERS)
            kernel32 = ctypes.windll.kernel32
            psapi = ctypes.windll.psapi
            kernel32.GetCurrentProcess.restype = wintypes.HANDLE
            psapi.GetProcessMemoryInfo.argtypes = [
                wintypes.HANDLE,
                ctypes.POINTER(PROCESS_MEMORY_COUNTERS),
                wintypes.DWORD,
            ]
            psapi.GetProcessMemoryInfo.restype = wintypes.BOOL
            process = kernel32.GetCurrentProcess()
            ok = psapi.GetProcessMemoryInfo(
                process, ctypes.byref(counters), counters.cb
            )
            if ok:
                return int(counters.WorkingSetSize)
        except Exception:
            pass
    try:
        import resource  # type: ignore

        usage = resource.getrusage(resource.RUSAGE_SELF)
        divisor = 1024 * 1024 if sys.platform == "darwin" else 1024
        return int(usage.ru_maxrss * divisor)
    except Exception:
        return None


class _RssSampler:
    """Daemon thread sampling process RSS so transient peaks are captured."""

    def __init__(self, interval_sec: float = 0.02):
        self.interval_sec = max(0.005, float(interval_sec))
        self.samples: list[int] = []
        self.baseline_bytes: Optional[int] = None
        self.peak_bytes: Optional[int] = None
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None

    def _sample(self) -> None:
        rss = _process_rss_bytes()
        if rss is not None:
            self.samples.append(rss)
            self.peak_bytes = rss if self.peak_bytes is None else max(self.peak_bytes, rss)

    def _run(self) -> None:
        while not self._stop.is_set():
            self._sample()
            self._stop.wait(self.interval_sec)

    def __enter__(self) -> "_RssSampler":
        self.baseline_bytes = _process_rss_bytes()
        if self.baseline_bytes is not None:
            self.samples.append(self.baseline_bytes)
            self.peak_bytes = self.baseline_bytes
        self._thread = threading.Thread(target=self._run, name="rss-sampler", daemon=True)
        self._thread.start()
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=2.0)
        self._sample()

    def summary(self) -> Dict[str, Any]:
        def mb(value: Optional[int]) -> Optional[float]:
            return round(value / (1024 * 1024), 3) if value is not None else None

        return {
            "rss_baseline_mb": mb(self.baseline_bytes),
            "rss_peak_mb": mb(self.peak_bytes),
            "rss_peak_delta_mb": (
                round((self.peak_bytes - self.baseline_bytes) / (1024 * 1024), 3)
                if self.peak_bytes is not None and self.baseline_bytes is not None
                else None
            ),
            "rss_samples": len(self.samples),
            "sampling_method": (
                "psutil"
                if _has_psutil()
                else ("win32_GetProcessMemoryInfo" if sys.platform == "win32" else "resource_rusage")
            ),
            "sampling_interval_sec": self.interval_sec,
        }


def _has_psutil() -> bool:
    try:
        import psutil  # noqa: F401  # type: ignore

        return True
    except Exception:
        return False


def _library_versions() -> Dict[str, Optional[str]]:
    import joblib
    import pyarrow
    import sklearn

    from models.candidate_models import XGBOOST_VERSION

    return {
        "python": platform.python_version(),
        "scikit_learn": sklearn.__version__,
        "pandas": pd.__version__,
        "numpy": np.__version__,
        "pyarrow": getattr(pyarrow, "__version__", None),
        "joblib": joblib.__version__,
        "xgboost": XGBOOST_VERSION,
    }


def _hardware_metadata() -> Dict[str, Any]:
    memory_total_mb = None
    if _has_psutil():
        try:
            import psutil  # type: ignore

            memory_total_mb = round(psutil.virtual_memory().total / (1024 * 1024), 1)
        except Exception:
            memory_total_mb = None
    return {
        "platform": platform.platform(),
        "system": platform.system(),
        "machine": platform.machine(),
        "processor": platform.processor() or None,
        "cpu_count": os.cpu_count(),
        "memory_total_mb": memory_total_mb,
    }


def generate_synthetic_punjab_scenario_csv(
    path: Path | str,
    *,
    rows: int = 1500,
    num_localities: int = 24,
    random_seed: int = 42,
) -> Path:
    """Write a deterministic canonical 30-column punjab-scenario-v1 CSV fixture."""
    from datasets.contract import PUNJAB_35_CATEGORIES, RAW_COLUMNS

    path = Path(path)
    if rows < 1:
        raise ValueError("rows must be >= 1.")
    if num_localities < 2:
        raise ValueError("num_localities must be >= 2.")
    rng = np.random.default_rng(random_seed)
    categories = sorted(PUNJAB_35_CATEGORIES.items())
    districts = ["Lahore", "Rawalpindi", "Faisalabad", "Multan", "Gujranwala", "Sialkot"]
    divisions = ["Lahore", "Rawalpindi", "Faisalabad", "Multan", "Gujranwala", "Gujranwala"]
    size_classes = ["Big", "Medium", "Small"]
    records = []
    for idx in range(rows):
        cid, cname = categories[idx % len(categories)]
        loc = idx % num_localities
        dist_idx = loc % len(districts)
        area = int(220 + (idx % 14) * 45 + rng.integers(0, 30))
        rent = int(80_000 + dist_idx * 22_000 + rng.integers(0, 12_000))
        security = rent * 3
        fitout = int(280_000 + (idx % 5) * 90_000)
        equipment = int(450_000 + (idx % 7) * 120_000)
        inventory = int(350_000 + (idx % 6) * 110_000)
        licensing = int(25_000 + (idx % 4) * 9_000)
        working_capital = int(300_000 + (idx % 5) * 70_000)
        staff = int(2 + (idx % 7))
        payroll = staff * 36_000
        utilities = int(18_000 + (idx % 5) * 3_500)
        other_opex = int(22_000 + (idx % 4) * 5_000)
        sales = int(
            1_050_000
            + equipment * 0.40
            + inventory * 0.50
            + rng.integers(-45_000, 95_000)
        )
        cogs = int(round(sales * (0.54 + (idx % 5) * 0.035)))
        gross_margin = round(((sales - cogs) / sales) * 100.0, 2)
        net_operating_profit = int(sales - cogs - (rent + payroll + utilities + other_opex))
        records.append(
            {
                "scenario_id": f"PB-BEN-{idx + 1:07d}",
                "category_id": cid,
                "business_category": cname,
                "business_subtype": f"bench-sub-{(idx % 3) + 1}",
                "locality_id": f"PB-BEN-{loc + 1:04d}",
                "locality_name": f"{districts[dist_idx]} Benchmark Locality {loc + 1}",
                "district": districts[dist_idx],
                "division": divisions[dist_idx],
                "locality_size_class": size_classes[loc % len(size_classes)],
                "observation_date": "2026-12-02",
                "business_area_sqft": area,
                "monthly_rent_pkr": rent,
                "security_advance_pkr": security,
                "fitout_setup_pkr": fitout,
                "equipment_setup_pkr": equipment,
                "opening_inventory_pkr": inventory,
                "licensing_registration_pkr": licensing,
                "working_capital_pkr": working_capital,
                "staff_count": staff,
                "monthly_payroll_pkr": payroll,
                "monthly_utilities_pkr": utilities,
                "monthly_other_opex_pkr": other_opex,
                "monthly_sales_pkr": sales,
                "monthly_cogs_pkr": cogs,
                "gross_margin_pct": gross_margin,
                "net_operating_profit_pkr": net_operating_profit,
                "source_record_id": np.nan,
                "evidence_class": "synthetic",
                "verification_status": "synthetic_not_verified",
                "scenario_generation_note": "Deterministic benchmark synthetic fixture.",
            }
        )
    path.parent.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(records, columns=list(RAW_COLUMNS)).to_csv(path, index=False)
    return path


def load_benchmark_config(config_path: Optional[Path | str] = None) -> Dict[str, Any]:
    path = Path(config_path) if config_path else DEFAULT_CONFIG_PATH
    if not path.is_file():
        raise FileNotFoundError(f"Benchmark config not found: {path}")
    payload = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(payload, dict) or not isinstance(payload.get("profiles"), dict):
        raise ValueError(f"Invalid benchmark config at {path}: missing profiles mapping.")
    return payload


def _resolve_profile_dataset_path(
    profile: Dict[str, Any], dataset_path: Optional[Path | str] = None
) -> Optional[Path]:
    raw = dataset_path if dataset_path is not None else profile.get("dataset_path")
    if raw is None:
        return None
    candidate = Path(raw)
    if not candidate.is_absolute():
        candidate = REPO_ROOT / candidate
    return candidate


def run_benchmark(
    profile_name: str,
    *,
    config_path: Optional[Path | str] = None,
    dataset_path: Optional[Path | str] = None,
    output_path: Optional[Path | str] = None,
    work_dir: Optional[Path | str] = None,
) -> Dict[str, Any]:
    """Run one benchmark profile and return measured results.

    Raises ``FileNotFoundError`` (without writing output) when a configured
    profile requires a real dataset that is absent.
    """
    from datasets.scalable_loader import (
        load_training_dataframe,
        stage_to_partitioned_parquet,
        verify_parquet_partitions,
    )
    from models.trainer import train_and_compare_models, train_incremental_from_parquet

    config = load_benchmark_config(config_path)
    profiles = config["profiles"]
    if profile_name not in profiles:
        raise KeyError(
            f"Unknown benchmark profile '{profile_name}'. Available: {sorted(profiles)}"
        )
    profile = dict(profiles[profile_name])
    resolved_dataset = _resolve_profile_dataset_path(profile, dataset_path)

    temp_root: Optional[tempfile.TemporaryDirectory] = None
    if work_dir is None:
        temp_root = tempfile.TemporaryDirectory(prefix=f"ml-bench-{profile_name}-")
        run_dir = Path(temp_root.name)
    else:
        run_dir = Path(work_dir)
        run_dir.mkdir(parents=True, exist_ok=True)
    try:
        if resolved_dataset is None:
            synthetic_cfg = profile.get("synthetic") or {}
            if not synthetic_cfg:
                raise ValueError(
                    f"Profile '{profile_name}' has no dataset_path and no synthetic config."
                )
            resolved_dataset = generate_synthetic_punjab_scenario_csv(
                run_dir / "synthetic_benchmark_source.csv",
                rows=int(synthetic_cfg.get("rows", 1500)),
                num_localities=int(synthetic_cfg.get("num_localities", 24)),
                random_seed=int(synthetic_cfg.get("random_seed", 42)),
            )
            dataset_origin = "synthetic_generated"
        else:
            if not resolved_dataset.exists():
                if profile.get("fail_closed_if_missing", True):
                    raise FileNotFoundError(
                        f"BENCHMARK PENDING: profile '{profile_name}' requires the real "
                        f"{profile.get('expected_rows', 'expected-row')}-row dataset at "
                        f"'{resolved_dataset}', which is absent. No synthetic substitute or "
                        "fabricated benchmark result was produced."
                    )
                raise FileNotFoundError(f"Benchmark dataset not found: {resolved_dataset}")
            dataset_origin = "supplied_dataset"

        target_col = str(profile["target_col"])
        problem_type = str(profile.get("problem_type", "regression"))
        group_col = str(profile.get("group_column", "locality_id"))
        chunksize = int(profile.get("chunksize", 50000))
        max_rows = profile.get("max_rows")
        expected_rows = profile.get("expected_rows")
        execution_strategy = str(profile.get("execution_strategy", "out_of_core"))
        staged_dir = run_dir / "staged_parquet"
        artifacts_dir = run_dir / "artifacts"
        dataset_ref = resolved_dataset.name

        rss = _RssSampler()
        tracemalloc.start()
        t_total = time.perf_counter()
        with rss:
            t_stage = time.perf_counter()
            staging_manifest = stage_to_partitioned_parquet(
                resolved_dataset,
                staged_dir,
                target_col=target_col,
                group_col=group_col,
                chunksize=chunksize,
                max_rows=int(max_rows) if max_rows is not None else None,
                validate_contract=True,
                execution_mode="colab" if sys.platform != "win32" else "local",
            )
            stage_sec = round(time.perf_counter() - t_stage, 4)
            verify_parquet_partitions(staged_dir)
            measured_rows = int(staging_manifest["total_rows_in_source"])
            if profile.get("require_expected_rows", False) and expected_rows is not None:
                if measured_rows != int(expected_rows):
                    raise ValueError(
                        f"Benchmark row-count mismatch for profile '{profile_name}': "
                        f"expected {expected_rows}, measured {measured_rows}. Refusing to "
                        "label a different-sized run as the requested benchmark."
                    )

            t_train = time.perf_counter()
            if execution_strategy == "out_of_core":
                training_result = train_incremental_from_parquet(
                    staged_dir,
                    target_col=target_col,
                    problem_type=problem_type,
                    group_column=group_col,
                    batch_size=int(profile.get("batch_size", chunksize)),
                    test_size=float(profile.get("test_size", 0.2)),
                    artifacts_dir=artifacts_dir,
                    dataset_ref=dataset_ref,
                    dataset_info={
                        "is_sample": True,
                        "data_source": "synthetic"
                        if dataset_origin == "synthetic_generated"
                        else "uploaded_unverified",
                    },
                    dataset_manifest=staging_manifest,
                    preprocessing_sample_size=int(
                        profile.get("preprocessing_sample_size", 20000)
                    ),
                    evaluation_reservoir_size=int(
                        profile.get("evaluation_reservoir_size", 20000)
                    ),
                )
            elif execution_strategy == "in_memory":
                loaded_df, loaded_manifest = load_training_dataframe(
                    resolved_dataset,
                    target_col=target_col,
                    group_col=group_col,
                    chunksize=chunksize,
                    max_rows=int(max_rows) if max_rows is not None else None,
                    validate_contract=True,
                    execution_mode="colab" if sys.platform != "win32" else "local",
                )
                training_result = train_and_compare_models(
                    df=loaded_df,
                    target_col=target_col,
                    problem_type=problem_type,
                    candidate_algorithms=profile.get("candidates") or ["ridge"],
                    validation_strategy="grouped_by_locality",
                    group_column=group_col,
                    cv_folds=int(profile.get("cv_folds", 3)),
                    test_size=float(profile.get("test_size", 0.2)),
                    artifacts_dir=artifacts_dir,
                    dataset_fingerprint=loaded_manifest["dataset_fingerprint"],
                    dataset_ref=dataset_ref,
                    dataset_info={
                        "is_sample": True,
                        "data_source": "synthetic"
                        if dataset_origin == "synthetic_generated"
                        else "uploaded_unverified",
                    },
                    dataset_manifest=loaded_manifest,
                )
            else:
                raise ValueError(
                    "execution_strategy must be 'out_of_core' or 'in_memory'."
                )
            train_sec = round(time.perf_counter() - t_train, 4)
            total_runtime_sec = round(time.perf_counter() - t_total, 4)
            _, peak_traced_bytes = tracemalloc.get_traced_memory()
            tracemalloc.stop()

        artifact_size_bytes = (
            Path(training_result["artifact_path"]).stat().st_size
            if Path(training_result["artifact_path"]).is_file()
            else None
        )
        result: Dict[str, Any] = {
            "schema_version": "ml-pipeline-benchmark-result-v1",
            "profile": profile_name,
            "benchmark_status": "completed",
            "generated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "dataset_origin": dataset_origin,
            "dataset_file": resolved_dataset.name,
            "rows_measured": measured_rows,
            "expected_rows": int(expected_rows) if expected_rows is not None else None,
            "locality_count_source_estimate": profile.get("synthetic", {}).get(
                "num_localities"
            )
            if isinstance(profile.get("synthetic"), dict)
            else None,
            "chunksize": chunksize,
            "execution_strategy": execution_strategy,
            "staging": {
                "duration_sec": stage_sec,
                "partition_count": int(staging_manifest["partition_count"]),
                "validation_duration_sec": staging_manifest.get("validation_duration_sec"),
                "validation_throughput_rows_per_sec": staging_manifest.get(
                    "validation_throughput_rows_per_sec"
                ),
                "peak_traced_memory_mb": staging_manifest.get("peak_traced_memory_mb"),
                "sampling_applied": staging_manifest.get("sampling_applied"),
            },
            "training": {
                "duration_sec": train_sec,
                "best_algorithm": training_result.get("best_algorithm"),
                "training_execution_strategy": training_result.get(
                    "training_execution_strategy"
                ),
                "materialized_in_memory": training_result.get(
                    "materialized_in_memory"
                ),
                "cv_metrics_available": training_result.get("cv_metrics_available"),
                "peak_traced_memory_mb": training_result.get("peak_traced_memory_mb"),
                "artifact_size_bytes": artifact_size_bytes,
                "holdout_metrics": training_result.get("test_metrics"),
                "total_measured_runtime_sec": training_result.get(
                    "total_runtime_sec"
                ),
            },
            "runtime": {
                "total_sec": total_runtime_sec,
                "stage_sec": stage_sec,
                "train_sec": train_sec,
                "throughput_rows_per_sec": round(
                    measured_rows / max(total_runtime_sec, 1e-9), 2
                ),
                "process_peak_traced_memory_mb": round(
                    peak_traced_bytes / (1024 * 1024), 3
                ),
            },
            "rss": rss.summary(),
            "hardware": _hardware_metadata(),
            "library_versions": _library_versions(),
            "notes": [
                "All runtime, RSS and metric values were measured during this execution.",
                "Optional during-import/compilation allocations may precede the sampler baseline.",
            ],
        }
        if output_path is not None:
            out = Path(output_path)
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(json.dumps(result, indent=2), encoding="utf-8")
        return result
    finally:
        if tracemalloc.is_tracing():
            tracemalloc.stop()
        if temp_root is not None:
            temp_root.cleanup()


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", help="Benchmark profile name (e.g. smoke_synthetic).")
    parser.add_argument("--config", default=str(DEFAULT_CONFIG_PATH), help="Config JSON path.")
    parser.add_argument("--dataset-path", help="Override the profile dataset path.")
    parser.add_argument("--output", help="Write measured JSON result to this path.")
    parser.add_argument("--work-dir", help="Persistent work directory for staged artifacts.")
    parser.add_argument("--list-profiles", action="store_true", help="List profiles and exit.")
    args = parser.parse_args(argv)

    if args.list_profiles:
        config = load_benchmark_config(args.config)
        for name, profile in config["profiles"].items():
            print(f"{name}: {profile.get('description', '')}")
        return 0
    if not args.profile:
        parser.error("--profile is required unless --list-profiles is used.")
    try:
        result = run_benchmark(
            args.profile,
            config_path=args.config,
            dataset_path=args.dataset_path,
            output_path=args.output,
            work_dir=args.work_dir,
        )
    except FileNotFoundError as exc:
        print(str(exc), file=sys.stderr)
        return 2
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

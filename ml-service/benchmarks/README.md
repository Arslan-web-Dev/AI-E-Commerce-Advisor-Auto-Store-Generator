# Reproducible ML Pipeline Benchmarks

`benchmark_pipeline.py` measures runtime and process RSS for the staged Parquet ingestion +
training pipeline. It never embeds or invents results: every value in an output JSON file is
measured during that run.

## Profiles (`benchmark_config.json`)

- `smoke_synthetic` — deterministic synthetic `punjab-scenario-v1` fixture (1,500 rows,
  24 localities, 35 categories), staged to partitioned Parquet and trained out-of-core.
  Intended for local verification and CI.
- `full_1748000` — real 1,748,000-row Punjab dataset profile. Requires the dataset to exist at
  `Punjab_Full_Dataset_1_748_000_Complete/Punjab_Full_Dataset_1_748_000_Complete.csv`
  (or `--dataset-path`). If the file is absent, the command exits non-zero with
  `BENCHMARK PENDING` and writes no result file. If a supplied file's measured row count is not
  exactly 1,748,000, it fails closed rather than mislabeling the run.

## Usage

Run from the repository root with `ML_SERVICE_API_KEY` configured (the same requirement as
importing `ml-service/datasets` and `ml-service/models`):

```powershell
$env:ML_SERVICE_API_KEY = "<32-char-local-secret>"
.\.venv\Scripts\python.exe ml-service\benchmarks\benchmark_pipeline.py --profile smoke_synthetic
.\.venv\Scripts\python.exe ml-service\benchmarks\benchmark_pipeline.py --profile full_1748000 --dataset-path "C:\path\to\full.csv" --output ml-service\benchmarks\results\full_1748000.json
```

## Measured fields

- `rows_measured`, `staging.duration_sec`, `staging.validation_throughput_rows_per_sec`,
  `staging.partition_count`, `staging.peak_traced_memory_mb`
- `training.duration_sec`, `training.training_execution_strategy`,
  `training.peak_traced_memory_mb`, `training.artifact_size_bytes`,
  `training.holdout_metrics`
- `rss.rss_baseline_mb`, `rss.rss_peak_mb`, `rss.rss_peak_delta_mb`, sample count and method
- `hardware` and `library_versions` for reproducibility

RSS sampling uses `psutil` when installed; otherwise it uses Win32 `GetProcessMemoryInfo` on
Windows or `resource.getrusage` on POSIX. No `psutil` dependency is required.

The full 1,748,000-row numbers remain **pending** until the real dataset is supplied in an
appropriate execution environment.

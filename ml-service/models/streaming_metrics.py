"""Bounded-memory streaming evaluation metrics for out-of-core holdout scoring.

The exact metric families (confusion matrix, classification accuracy/precision/
recall/F1, log loss, binary Brier score and regression error/R2 aggregates) are
computed from running sufficient statistics.  Order-dependent diagnostics
(AUC/PR-AUC and residual median/p95) use a deterministic bounded priority
reservoir keyed by a stable per-row hash, so memory is O(reservoir_capacity)
regardless of holdout size.  When the holdout has no more rows than the
reservoir capacity, every diagnostic is exact and matches the in-memory
evaluators.  For larger holdouts, the reservoir is disclosed in metadata rather
than silently implied to be exact.
"""

from __future__ import annotations

from typing import Any, Dict, List, Mapping, Optional, Sequence

import numpy as np
from sklearn.metrics import (
    average_precision_score,
    roc_auc_score,
)
from sklearn.preprocessing import label_binarize


_MASK64 = (1 << 64) - 1


def _splitmix64(indices: np.ndarray, seed: int) -> np.ndarray:
    """Deterministic uint64 hash used for bounded priority sampling."""
    x = np.asarray(indices, dtype=np.uint64).astype(np.uint64, copy=False)
    x = x + np.uint64(seed & _MASK64)
    with np.errstate(over="ignore"):
        x = x + np.uint64(0x9E3779B97F4A7C15)
        x = (x ^ (x >> np.uint64(30))) * np.uint64(0xBF58476D1CE4E5B9)
        x = (x ^ (x >> np.uint64(27))) * np.uint64(0x94D049BB133111EB)
        x = x ^ (x >> np.uint64(31))
    return x


class _BoundedPriorityReservoir:
    """Keep the K rows with the smallest deterministic 64-bit row hash."""

    def __init__(self, capacity: int, seed: int = 42):
        self.capacity = max(0, int(capacity))
        self.seed = int(seed)
        self.keys = np.empty(0, dtype=np.uint64)
        self.indices = np.empty(0, dtype=np.uint64)
        self.values: Optional[np.ndarray] = None
        self.seen = 0

    @property
    def truncated(self) -> bool:
        return self.seen > self.capacity

    def _sorted_order(self) -> np.ndarray:
        # Tie-break on the unique global row index so reservoir contents are
        # independent of batch boundaries even in the (negligible) event of a
        # 64-bit hash collision.
        return np.lexsort((self.indices, self.keys))

    def _merge(
        self,
        new_keys: np.ndarray,
        new_indices: np.ndarray,
        new_values: np.ndarray,
    ) -> None:
        if len(new_keys) == 0 or self.capacity <= 0:
            return
        if len(self.keys) and self.values is not None:
            keys = np.concatenate([self.keys, new_keys])
            indices = np.concatenate([self.indices, new_indices])
            values = np.concatenate([self.values, new_values], axis=0)
        else:
            keys = new_keys
            indices = new_indices
            values = new_values
        if len(keys) > self.capacity:
            order = np.lexsort((indices, keys))[: self.capacity]
            keys = keys[order]
            indices = indices[order]
            values = values[order]
        self.keys = keys
        self.indices = indices
        self.values = values

    def update(self, global_indices: np.ndarray, values: np.ndarray) -> None:
        idx = np.asarray(global_indices, dtype=np.uint64)
        n = int(len(idx))
        if n == 0:
            return
        self.seen += n
        if self.capacity <= 0:
            return
        keys = _splitmix64(idx, self.seed)
        self._merge(keys, idx, np.asarray(values))

    def sorted_values(self) -> Optional[np.ndarray]:
        if self.values is None or len(self.keys) == 0:
            return None
        order = self._sorted_order()
        return self.values[order]

    def metadata(self) -> Dict[str, Any]:
        return {
            "capacity": self.capacity,
            "seen": self.seen,
            "retained": int(len(self.keys)),
            "exact": self.seen <= self.capacity,
        }


class _WelfordAccumulator:
    """Numerically stable running count/mean/M2 accumulator."""

    def __init__(self) -> None:
        self.count = 0
        self.mean = 0.0
        self.m2 = 0.0

    def update(self, values: np.ndarray) -> None:
        batch = np.asarray(values, dtype=float).reshape(-1)
        n_b = int(batch.size)
        if n_b == 0:
            return
        mean_b = float(np.mean(batch))
        m2_b = float(np.sum((batch - mean_b) ** 2))
        if self.count == 0:
            self.count = n_b
            self.mean = mean_b
            self.m2 = m2_b
            return
        n_a = self.count
        n_total = n_a + n_b
        delta = mean_b - self.mean
        self.mean = self.mean + delta * (n_b / n_total)
        self.m2 = self.m2 + m2_b + (delta * delta) * (n_a * n_b / n_total)
        self.count = n_total

    @property
    def variance(self) -> float:
        return self.m2 / self.count if self.count > 0 else 0.0

    @property
    def std(self) -> float:
        return float(np.sqrt(max(0.0, self.variance)))


# Backwards-compatible private alias for the earlier implementation.
_PriorityReservoir = _BoundedPriorityReservoir


class StreamingRegressionEvaluator:
    """Accumulate regression holdout metrics without retaining all rows."""

    def __init__(self, *, reservoir_capacity: int = 20_000, random_seed: int = 42):
        self.reservoir_capacity = max(0, int(reservoir_capacity))
        self.random_seed = int(random_seed)
        self.residuals = _BoundedPriorityReservoir(self.reservoir_capacity, self.random_seed)
        self._abs_error_sample = _BoundedPriorityReservoir(
            self.reservoir_capacity, self.random_seed + 1
        )
        self._sample_offset = 0
        self.count = 0
        self.sum_abs = 0.0
        self.sum_sq = 0.0
        self.sum_abs_y = 0.0
        self.smape_sum = 0.0
        self.smape_count = 0
        self.mape_sum = 0.0
        self.mape_count = 0
        self.zero_count = 0
        self._y_stats = _WelfordAccumulator()
        self._residual_stats = _WelfordAccumulator()
        self.residual_min: Optional[float] = None
        self.residual_max: Optional[float] = None

    def update(self, y_true: Any, y_pred: Any) -> None:
        y_t = np.asarray(y_true, dtype=float).reshape(-1)
        y_p = np.asarray(y_pred, dtype=float).reshape(-1)
        if y_t.shape != y_p.shape:
            raise ValueError("y_true and y_pred must have the same shape.")
        n = int(y_t.size)
        if n == 0:
            return
        residuals = y_t - y_p
        abs_err = np.abs(residuals)
        self.count += n
        self.sum_abs += float(np.sum(abs_err))
        self.sum_sq += float(np.sum(residuals * residuals))
        self.sum_abs_y += float(np.sum(np.abs(y_t)))
        self._y_stats.update(y_t)
        self._residual_stats.update(residuals)

        smape_denom = (np.abs(y_t) + np.abs(y_p)) / 2.0
        smape_mask = smape_denom > 0
        if np.any(smape_mask):
            self.smape_sum += float(
                np.sum(abs_err[smape_mask] / smape_denom[smape_mask]) * 100.0
            )
            self.smape_count += int(np.sum(smape_mask))

        nonzero_mask = np.abs(y_t) > 1e-9
        if np.any(nonzero_mask):
            self.mape_sum += float(
                np.sum(abs_err[nonzero_mask] / np.abs(y_t[nonzero_mask])) * 100.0
            )
            self.mape_count += int(np.sum(nonzero_mask))
        self.zero_count += int(np.sum(~nonzero_mask))

        batch_min = float(np.min(residuals))
        batch_max = float(np.max(residuals))
        self.residual_min = (
            batch_min if self.residual_min is None else min(self.residual_min, batch_min)
        )
        self.residual_max = (
            batch_max if self.residual_max is None else max(self.residual_max, batch_max)
        )

        row_indices = np.arange(self._sample_offset, self._sample_offset + n, dtype=np.uint64)
        self._sample_offset += n
        self._abs_error_sample.update(row_indices, abs_err)
        self.residuals.update(row_indices, residuals)

    def finalize(self) -> Dict[str, Any]:
        if self.count <= 0:
            raise ValueError("Cannot evaluate regression metrics on zero rows.")
        n = float(self.count)
        mae = self.sum_abs / n
        mse = self.sum_sq / n
        rmse = float(np.sqrt(mse))

        # Match sklearn's force_finite behaviour for degenerate targets (e.g. a
        # single holdout row or a constant target): perfect predictions score
        # 1.0, otherwise 0.0.
        sst = self._y_stats.m2
        if sst <= 0:
            r2 = 1.0 if self.sum_sq <= 0 else 0.0
        else:
            r2 = float(1.0 - (self.sum_sq / sst))
        residual_variance_numerator = self._residual_stats.m2
        if sst <= 0:
            explained_variance = 1.0 if residual_variance_numerator <= 0 else 0.0
        else:
            explained_variance = float(1.0 - (residual_variance_numerator / sst))

        wape_pct = (
            round(float((self.sum_abs / self.sum_abs_y) * 100.0), 4)
            if self.sum_abs_y > 0
            else None
        )
        smape_pct = (
            round(float(self.smape_sum / self.smape_count), 4)
            if self.smape_count > 0
            else 0.0
        )
        mape_nonzero_pct = (
            round(float(self.mape_sum / self.mape_count), 4)
            if self.mape_count > 0
            else None
        )

        abs_sample = self._abs_error_sample.sorted_values()
        residual_sample = self.residuals.sorted_values()
        p95_abs = (
            round(float(np.percentile(abs_sample, 95)), 4)
            if abs_sample is not None and len(abs_sample)
            else 0.0
        )
        median_residual = (
            round(float(np.median(residual_sample)), 4)
            if residual_sample is not None and len(residual_sample)
            else 0.0
        )

        return {
            "mae": round(float(mae), 4),
            "mse": round(float(mse), 4),
            "rmse": round(float(rmse), 4),
            "r2": round(r2, 4),
            "explained_variance": round(explained_variance, 4),
            "wape_pct": wape_pct,
            "smape_pct": smape_pct,
            "mape_nonzero_pct": mape_nonzero_pct,
            "zero_target_count": int(self.zero_count),
            "residual_analysis": {
                "mean": round(float(self._residual_stats.mean), 4),
                "std": round(float(self._residual_stats.std), 4),
                "median": median_residual,
                "min": round(float(self.residual_min), 4) if self.residual_min is not None else 0.0,
                "max": round(float(self.residual_max), 4) if self.residual_max is not None else 0.0,
                "p95_abs_error": p95_abs,
            },
        }

    def metadata(self) -> Dict[str, Any]:
        return {
            "evaluation_mode": "bounded_memory_streaming",
            "rows": self.count,
            "exact_metrics": [
                "mae", "mse", "rmse", "r2", "explained_variance",
                "wape_pct", "smape_pct", "mape_nonzero_pct", "zero_target_count",
                "residual_analysis.mean", "residual_analysis.std",
                "residual_analysis.min", "residual_analysis.max",
            ],
            "bounded_reservoir_metrics": [
                "residual_analysis.median", "residual_analysis.p95_abs_error",
            ],
            "residual_reservoir": self.residuals.metadata(),
            "abs_error_reservoir": self._abs_error_sample.metadata(),
        }


class StreamingClassificationEvaluator:
    """Accumulate classification holdout metrics without retaining all rows."""

    def __init__(
        self,
        labels: Sequence[str],
        *,
        reservoir_capacity: int = 20_000,
        random_seed: int = 42,
    ):
        self.labels = [str(label) for label in labels]
        if not self.labels:
            raise ValueError("Classification streaming evaluator requires explicit labels.")
        if len(set(self.labels)) != len(self.labels):
            raise ValueError("Classification streaming evaluator labels must be unique.")
        self.label_to_index = {label: idx for idx, label in enumerate(self.labels)}
        n_labels = len(self.labels)
        self.confusion = np.zeros((n_labels, n_labels), dtype=np.int64)
        self.class_counts = np.zeros(n_labels, dtype=np.int64)
        # Predictions made on rows whose true label is outside the dev vocabulary
        # still count as false positives for the predicted dev class, matching
        # sklearn's union-of-labels weighted metrics.
        self.unseen_row_pred_counts = np.zeros(n_labels, dtype=np.int64)
        self.total = 0
        self.unseen_true_counts: Dict[str, int] = {}
        self.unseen_total = 0

        self.probability_rows = 0
        self.probability_known_rows = 0
        self.binary_brier_sum = 0.0
        self.logloss_sum = 0.0
        self.reservoir_capacity = max(0, int(reservoir_capacity))
        self.probability_reservoir = _BoundedPriorityReservoir(
            self.reservoir_capacity, int(random_seed) + 3
        )
        self._prob_sample_offset = 0

    def _encode(
        self,
        values: Any,
        field: str,
        *,
        allow_unknown: bool = False,
        track_unknown: bool = False,
    ) -> np.ndarray:
        arr = np.asarray(values, dtype=object)
        flat = arr.reshape(-1)
        codes = np.empty(len(flat), dtype=np.int64)
        for idx, value in enumerate(flat):
            key = str(value)
            code = self.label_to_index.get(key)
            if code is None:
                if allow_unknown:
                    codes[idx] = -1
                    if track_unknown:
                        self.unseen_true_counts[key] = self.unseen_true_counts.get(key, 0) + 1
                        self.unseen_total += 1
                    continue
                raise ValueError(
                    f"Holdout {field} contains class '{key}' not present in the dev class vocabulary."
                )
            codes[idx] = code
        return codes

    def update(self, y_true: Any, y_pred: Any, y_prob: Any = None) -> None:
        # Rows whose true label never appeared in the dev class vocabulary are
        # counted as misclassified (the fitted model cannot predict them) but
        # are disclosed separately instead of being silently folded into the
        # model's class vocabulary.
        y_true_codes = self._encode(
            y_true, "y_true", allow_unknown=True, track_unknown=True
        )
        y_pred_codes = self._encode(y_pred, "y_pred")
        n = int(len(y_true_codes))
        if n == 0:
            return
        if len(y_pred_codes) != n:
            raise ValueError("y_true and y_pred must have the same length.")
        known_mask = y_true_codes >= 0
        known_true = y_true_codes[known_mask]
        known_pred = y_pred_codes[known_mask]
        if len(known_true):
            np.add.at(self.confusion, (known_true, known_pred), 1)
            self.class_counts += np.bincount(known_true, minlength=len(self.labels))
        unseen_mask = ~known_mask
        if np.any(unseen_mask):
            np.add.at(
                self.unseen_row_pred_counts,
                y_pred_codes[unseen_mask],
                1,
            )
        self.total += n

        if y_prob is None:
            return

        prob = np.asarray(y_prob, dtype=float)
        if prob.ndim != 2 or prob.shape[0] != n or prob.shape[1] != len(self.labels):
            raise ValueError(
                f"Probability matrix shape {prob.shape} does not match "
                f"({n}, {len(self.labels)})."
            )
        self.probability_rows += n
        self.probability_known_rows += int(np.sum(known_mask))
        if len(self.labels) == 2 and len(known_true):
            p_pos = np.clip(prob[known_mask, 1], 1e-15, 1.0 - 1e-15)
            y_bin = (known_true == 1).astype(float)
            self.binary_brier_sum += float(np.sum((y_bin - p_pos) ** 2))
            self.logloss_sum += float(
                -np.sum(y_bin * np.log(p_pos) + (1.0 - y_bin) * np.log(1.0 - p_pos))
            )
        elif len(self.labels) > 2 and len(known_true):
            p_clipped = np.clip(prob[known_mask], 1e-15, 1.0)
            p_norm = p_clipped / p_clipped.sum(axis=1, keepdims=True)
            row_p = p_norm[np.arange(len(known_true)), known_true]
            self.logloss_sum += float(-np.sum(np.log(np.clip(row_p, 1e-15, 1.0))))

        row_indices = np.arange(
            self._prob_sample_offset, self._prob_sample_offset + n, dtype=np.uint64
        )
        self._prob_sample_offset += n
        if len(known_true):
            combined = np.column_stack(
                [known_true.astype(float), prob[known_mask]]
            )
            self.probability_reservoir.update(row_indices[known_mask], combined)

    def _prob_sample_arrays(self) -> tuple[Optional[np.ndarray], Optional[np.ndarray]]:
        combined = self.probability_reservoir.sorted_values()
        if combined is None or len(combined) == 0:
            return None, None
        y_codes = combined[:, 0].astype(np.int64)
        probs = combined[:, 1:]
        return y_codes, probs

    def _prf_arrays(self) -> Dict[str, np.ndarray]:
        cm = self.confusion
        tp = np.diag(cm).astype(float)
        predicted = (cm.sum(axis=0) + self.unseen_row_pred_counts).astype(float)
        support = cm.sum(axis=1).astype(float)
        fp = predicted - tp
        fn = support - tp
        precision = np.divide(tp, tp + fp, out=np.zeros_like(tp), where=(tp + fp) > 0)
        recall = np.divide(tp, tp + fn, out=np.zeros_like(tp), where=(tp + fn) > 0)
        f1 = np.divide(
            2.0 * tp,
            2.0 * tp + fp + fn,
            out=np.zeros_like(tp),
            where=(2.0 * tp + fp + fn) > 0,
        )
        return {
            "tp": tp,
            "fp": fp,
            "fn": fn,
            "support": support,
            "predicted": predicted,
            "precision": precision,
            "recall": recall,
            "f1": f1,
        }

    def _auc_metrics(self) -> tuple[Optional[float], Optional[float]]:
        y_codes, probs = self._prob_sample_arrays()
        if y_codes is None or probs is None:
            return None, None
        full_unique = int(np.count_nonzero(self.class_counts))
        if full_unique <= 1:
            return None, None
        visible_unique = int(len(np.unique(y_codes)))
        if visible_unique <= 1:
            return None, None
        roc_auc: Optional[float] = None
        pr_auc: Optional[float] = None
        try:
            if len(self.labels) == 2:
                y_bin = (y_codes == 1).astype(int)
                p_pos = np.clip(probs[:, 1], 1e-15, 1.0 - 1e-15)
                roc_auc = float(roc_auc_score(y_bin, p_pos))
                pr_auc = float(average_precision_score(y_bin, p_pos))
            else:
                p_clipped = np.clip(probs, 1e-15, 1.0)
                p_norm = p_clipped / p_clipped.sum(axis=1, keepdims=True)
                y_str = np.asarray([self.labels[code] for code in y_codes], dtype=object)
                roc_auc = float(
                    roc_auc_score(
                        y_str,
                        p_norm,
                        labels=self.labels,
                        multi_class="ovr",
                        average="weighted",
                    )
                )
                y_bin_multi = label_binarize(y_str, classes=self.labels)
                pr_auc = float(
                    average_precision_score(y_bin_multi, p_norm, average="weighted")
                )
        except Exception:
            roc_auc = None
            pr_auc = None
        return roc_auc, pr_auc

    def finalize(self) -> Dict[str, Any]:
        if self.total <= 0:
            raise ValueError("Cannot evaluate classification metrics on zero rows.")
        n = float(self.total)
        cm = self.confusion
        known_total = float(np.sum(cm))
        accuracy = float(np.trace(cm) / n)
        prf = self._prf_arrays()
        support = prf["support"]
        weighted_total = float(np.sum(support))
        if weighted_total > 0:
            p_weighted = float(np.sum(prf["precision"] * support) / weighted_total)
            r_weighted = float(np.sum(prf["recall"] * support) / weighted_total)
            f1_weighted = float(np.sum(prf["f1"] * support) / weighted_total)
        else:
            p_weighted = r_weighted = f1_weighted = 0.0
        if self.unseen_total > 0:
            # An unseen true label is a misclassification with zero precision,
            # recall and F1; sklearn weighted averages include its support.
            p_weighted *= weighted_total / n
            r_weighted *= weighted_total / n
            f1_weighted *= weighted_total / n
        # Matches sklearn average="macro" (no labels= argument) over the union of
        # classes present in holdout true/predicted labels; unseen holdout labels
        # contribute a zero F1 but still count in the macro denominator.
        present_mask = (support > 0) | (prf["predicted"] > 0)
        macro_denominator = int(np.sum(present_mask)) + len(self.unseen_true_counts)
        f1_macro = (
            float(np.sum(prf["f1"][present_mask]) / macro_denominator)
            if macro_denominator > 0
            else 0.0
        )

        known_unique = int(np.count_nonzero(self.class_counts))
        roc_auc, pr_auc = self._auc_metrics()
        brier = None
        logloss_val = None
        if self.probability_known_rows > 0 and known_unique > 1:
            if len(self.labels) == 2:
                brier = float(self.binary_brier_sum / self.probability_known_rows)
            logloss_val = float(self.logloss_sum / self.probability_known_rows)

        class_counts_by_label = {
            label: int(self.class_counts[idx])
            for idx, label in enumerate(self.labels)
            if self.class_counts[idx] > 0
        }
        for label, count in self.unseen_true_counts.items():
            class_counts_by_label[label] = class_counts_by_label.get(label, 0) + int(count)
        class_balance = {
            label: {
                "count": int(count),
                "proportion": round(float(count / n), 4),
            }
            for label, count in sorted(class_counts_by_label.items())
        }
        per_class = {
            label: {
                "precision": round(float(prf["precision"][idx]), 4),
                "recall": round(float(prf["recall"][idx]), 4),
                "f1": round(float(prf["f1"][idx]), 4),
                "support": int(self.class_counts[idx]),
            }
            for idx, label in enumerate(self.labels)
        }

        result = {
            "accuracy": round(accuracy, 4),
            "precision": round(p_weighted, 4),
            "recall": round(r_weighted, 4),
            "f1": round(f1_weighted, 4),
            "f1_macro": round(f1_macro, 4),
            "roc_auc": round(roc_auc, 4) if roc_auc is not None else None,
            "pr_auc": round(pr_auc, 4) if pr_auc is not None else None,
            "brier_score": round(brier, 4) if brier is not None else None,
            "log_loss": round(logloss_val, 4) if logloss_val is not None else None,
            "confusion_matrix": self.confusion.tolist(),
            "class_labels": list(self.labels),
            "class_balance": class_balance,
            "per_class_metrics": per_class,
            "unseen_holdout_label_count": int(self.unseen_total),
            "unseen_holdout_labels": dict(sorted(self.unseen_true_counts.items())),
        }
        return result

    def metadata(self) -> Dict[str, Any]:
        return {
            "evaluation_mode": "bounded_memory_streaming",
            "rows": self.total,
            "probability_rows": self.probability_rows,
            "probability_known_rows": self.probability_known_rows,
            "unseen_holdout_label_count": int(self.unseen_total),
            "exact_metrics": [
                "accuracy", "precision", "recall", "f1", "f1_macro",
                "confusion_matrix", "class_balance", "per_class_metrics",
                "log_loss", "brier_score(binary)",
            ],
            "bounded_reservoir_metrics": ["roc_auc", "pr_auc"],
            "probability_reservoir": self.probability_reservoir.metadata(),
            "auc_is_exact": self.probability_reservoir.seen <= self.probability_reservoir.capacity,
            "note": (
                "AUC/PR-AUC are exact when the probability reservoir was not truncated; "
                "otherwise they are computed on a deterministic bounded sample. "
                "Holdout labels absent from the dev vocabulary are disclosed separately "
                "and scored as misclassifications."
            ),
        }


class StreamingCategoryBreakdown:
    """Bounded-memory per-category holdout metrics matching ``evaluate_by_category``."""

    def __init__(
        self,
        problem_type: str,
        *,
        class_labels: Optional[Sequence[str]] = None,
    ):
        if problem_type not in {"classification", "regression"}:
            raise ValueError("problem_type must be 'classification' or 'regression'.")
        self.problem_type = problem_type
        if problem_type == "classification":
            if not class_labels:
                raise ValueError("classification category breakdown requires class_labels.")
            self.labels = [str(label) for label in class_labels]
            self.label_to_index = {label: idx for idx, label in enumerate(self.labels)}
            n_labels = len(self.labels)
            self._class_confusions: Dict[str, np.ndarray] = {}
            self._class_unseen_pred_counts: Dict[str, np.ndarray] = {}
            self._class_support: Dict[str, int] = {}
            self._class_correct: Dict[str, int] = {}
        else:
            self._reg_stats: Dict[str, Dict[str, Any]] = {}

    def update(self, y_true: Any, y_pred: Any, categories: Sequence[Any]) -> None:
        y_true_arr = np.asarray(y_true, dtype=object).reshape(-1)
        y_pred_arr = np.asarray(y_pred, dtype=object).reshape(-1)
        cats = np.asarray([str(c) for c in categories], dtype=object).reshape(-1)
        n = len(y_true_arr)
        if len(y_pred_arr) != n or len(cats) != n:
            raise ValueError("category breakdown inputs must have the same length.")
        if n == 0:
            return
        if self.problem_type == "classification":
            true_codes = np.fromiter(
                (self.label_to_index.get(str(value), -1) for value in y_true_arr),
                dtype=np.int64,
                count=n,
            )
            pred_codes = np.empty(n, dtype=np.int64)
            for idx in range(n):
                key = str(y_pred_arr[idx])
                code = self.label_to_index.get(key)
                if code is None:
                    raise ValueError(
                        "Category breakdown encountered a predicted class outside the dev vocabulary."
                    )
                pred_codes[idx] = code
            known_true_mask = true_codes >= 0
            for cat in pd_unique_ordered(cats):
                mask = cats == cat
                n_rows = int(np.sum(mask))
                if n_rows == 0:
                    continue
                row_cm = self._class_confusions.get(cat)
                if row_cm is None:
                    row_cm = np.zeros((len(self.labels), len(self.labels)), dtype=np.int64)
                    self._class_confusions[cat] = row_cm
                known_in_cat = mask & known_true_mask
                if np.any(known_in_cat):
                    np.add.at(
                        row_cm,
                        (true_codes[known_in_cat], pred_codes[known_in_cat]),
                        1,
                    )
                unseen_in_cat = mask & ~known_true_mask
                if np.any(unseen_in_cat):
                    unseen_preds = self._class_unseen_pred_counts.get(cat)
                    if unseen_preds is None:
                        unseen_preds = np.zeros(len(self.labels), dtype=np.int64)
                        self._class_unseen_pred_counts[cat] = unseen_preds
                    np.add.at(unseen_preds, pred_codes[unseen_in_cat], 1)
                # Unseen true labels are retained in support as misclassifications
                # (zero F1 and zero accuracy contribution) rather than dropped.
                self._class_support[cat] = self._class_support.get(cat, 0) + n_rows
                self._class_correct[cat] = self._class_correct.get(cat, 0) + int(
                    np.sum(known_in_cat & (true_codes == pred_codes))
                )
        else:
            y_t = np.asarray(y_true, dtype=float).reshape(-1)
            y_p = np.asarray(y_pred, dtype=float).reshape(-1)
            for cat in pd_unique_ordered(cats):
                mask = cats == cat
                if not np.any(mask):
                    continue
                stats = self._reg_stats.get(cat)
                if stats is None:
                    stats = {
                        "welford": _WelfordAccumulator(),
                        "sum_abs": 0.0,
                        "sum_sq": 0.0,
                    }
                    self._reg_stats[cat] = stats
                residuals = y_t[mask] - y_p[mask]
                stats["welford"].update(y_t[mask])
                stats["sum_abs"] += float(np.sum(np.abs(residuals)))
                stats["sum_sq"] += float(np.sum(residuals * residuals))

    def finalize(self) -> Dict[str, Dict[str, Any]]:
        if self.problem_type == "classification":
            breakdown: Dict[str, Dict[str, Any]] = {}
            for cat in sorted(self._class_support):
                cm = self._class_confusions[cat]
                support_total = int(self._class_support[cat])
                tp = np.diag(cm).astype(float)
                unseen_preds = self._class_unseen_pred_counts.get(cat)
                predicted = (
                    cm.sum(axis=0).astype(float)
                    + (unseen_preds.astype(float) if unseen_preds is not None else 0.0)
                )
                support = cm.sum(axis=1).astype(float)
                fp = predicted - tp
                fn = support - tp
                f1 = np.divide(
                    2.0 * tp,
                    2.0 * tp + fp + fn,
                    out=np.zeros_like(tp),
                    where=(2.0 * tp + fp + fn) > 0,
                )
                if support_total > 0:
                    f1_weighted = float(np.sum(f1 * support) / float(support_total))
                else:
                    f1_weighted = 0.0
                breakdown[cat] = {
                    "support": support_total,
                    "accuracy": round(
                        float(self._class_correct[cat] / support_total), 4
                    )
                    if support_total
                    else 0.0,
                    "f1": round(f1_weighted, 4),
                }
            return breakdown

        breakdown = {}
        for cat in sorted(self._reg_stats):
            stats = self._reg_stats[cat]
            n = stats["welford"].count
            if n <= 0:
                continue
            mae = stats["sum_abs"] / n
            rmse = float(np.sqrt(stats["sum_sq"] / n))
            r2: Optional[float]
            if n >= 2 and stats["welford"].m2 > 0:
                r2 = round(float(1.0 - stats["sum_sq"] / stats["welford"].m2), 4)
            else:
                r2 = None
            breakdown[cat] = {
                "support": int(n),
                "mae": round(float(mae), 4),
                "rmse": round(float(rmse), 4),
                "r2": r2,
            }
        return breakdown


def pd_unique_ordered(values: np.ndarray) -> List[Any]:
    """Return unique values in stable first-appearance order without importing pandas."""
    seen = set()
    ordered: List[Any] = []
    for value in values.tolist():
        if value not in seen:
            seen.add(value)
            ordered.append(value)
    return ordered


__all__ = [
    "StreamingCategoryBreakdown",
    "StreamingClassificationEvaluator",
    "StreamingRegressionEvaluator",
]

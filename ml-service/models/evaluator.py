import numpy as np
import pandas as pd
from typing import Dict, Any, List, Optional, Sequence
from sklearn.metrics import (
    accuracy_score, precision_score, recall_score, f1_score,
    roc_auc_score, average_precision_score, brier_score_loss, log_loss, confusion_matrix,
    mean_absolute_error, mean_squared_error, r2_score, explained_variance_score
)
from sklearn.preprocessing import label_binarize


def evaluate_classification(y_true, y_pred, y_prob=None, labels: Optional[List[str]] = None) -> Dict[str, Any]:
    y_true_arr = np.asarray(y_true)
    y_pred_arr = np.asarray(y_pred)
    label_list = [str(l) for l in labels] if labels is not None else [str(c) for c in np.unique(y_true_arr)]

    acc = float(accuracy_score(y_true_arr, y_pred_arr))
    p_weighted = float(precision_score(y_true_arr, y_pred_arr, average='weighted', zero_division=0))
    r_weighted = float(recall_score(y_true_arr, y_pred_arr, average='weighted', zero_division=0))
    f1_weighted = float(f1_score(y_true_arr, y_pred_arr, average='weighted', zero_division=0))
    f1_macro = float(f1_score(y_true_arr, y_pred_arr, average='macro', zero_division=0))

    cm = confusion_matrix(y_true_arr, y_pred_arr, labels=label_list).tolist() if label_list else confusion_matrix(y_true_arr, y_pred_arr).tolist()

    # Class balance and per-class metrics
    total_n = len(y_true_arr)
    unique_vals, counts = np.unique(y_true_arr.astype(str), return_counts=True)
    class_balance = {
        str(cls_name): {
            "count": int(cnt),
            "proportion": round(float(cnt / total_n), 4) if total_n > 0 else 0.0,
        }
        for cls_name, cnt in zip(unique_vals, counts)
    }

    p_per = precision_score(y_true_arr.astype(str), y_pred_arr.astype(str), labels=label_list, average=None, zero_division=0)
    r_per = recall_score(y_true_arr.astype(str), y_pred_arr.astype(str), labels=label_list, average=None, zero_division=0)
    f1_per = f1_score(y_true_arr.astype(str), y_pred_arr.astype(str), labels=label_list, average=None, zero_division=0)
    per_class = {
        cls_name: {
            "precision": round(float(p_per[idx]), 4),
            "recall": round(float(r_per[idx]), 4),
            "f1": round(float(f1_per[idx]), 4),
            "support": class_balance.get(cls_name, {}).get("count", 0),
        }
        for idx, cls_name in enumerate(label_list)
    }

    roc_auc = None
    pr_auc = None
    brier = None
    logloss_val = None
    n_unique = len(np.unique(y_true_arr))
    if y_prob is not None and n_unique > 1:
        y_prob_arr = np.asarray(y_prob, dtype=float)
        try:
            if n_unique == 2 and y_prob_arr.ndim == 2 and y_prob_arr.shape[1] >= 2:
                if len(label_list) == 2:
                    pos_label = label_list[1]
                    pos_index = 1
                else:
                    pos_label = str(np.unique(y_true_arr.astype(str))[1])
                    pos_index = label_list.index(pos_label) if pos_label in label_list else 1
                if pos_index >= y_prob_arr.shape[1]:
                    pos_index = y_prob_arr.shape[1] - 1
                y_bin = (y_true_arr.astype(str) == pos_label).astype(int)
                p_pos = np.clip(y_prob_arr[:, pos_index], 1e-15, 1.0 - 1e-15)
                roc_auc = float(roc_auc_score(y_bin, p_pos))
                pr_auc = float(average_precision_score(y_bin, p_pos))
                brier = float(brier_score_loss(y_bin, p_pos))
                logloss_val = float(log_loss(y_bin, np.column_stack([1.0 - p_pos, p_pos])))
            elif y_prob_arr.ndim == 2 and y_prob_arr.shape[1] == len(label_list):
                p_clipped = np.clip(y_prob_arr, 1e-15, 1.0)
                p_norm = p_clipped / p_clipped.sum(axis=1, keepdims=True)
                roc_auc = float(roc_auc_score(y_true_arr.astype(str), p_norm, labels=label_list, multi_class='ovr', average='weighted'))
                y_bin_multi = label_binarize(y_true_arr.astype(str), classes=label_list)
                pr_auc = float(average_precision_score(y_bin_multi, p_norm, average='weighted'))
                logloss_val = float(log_loss(y_true_arr.astype(str), p_norm, labels=label_list))
        except Exception:
            pass

    return {
        "accuracy": round(acc, 4),
        "precision": round(p_weighted, 4),
        "recall": round(r_weighted, 4),
        "f1": round(f1_weighted, 4),
        "f1_macro": round(f1_macro, 4),
        "roc_auc": round(roc_auc, 4) if roc_auc is not None else None,
        "pr_auc": round(pr_auc, 4) if pr_auc is not None else None,
        "brier_score": round(brier, 4) if brier is not None else None,
        "log_loss": round(logloss_val, 4) if logloss_val is not None else None,
        "confusion_matrix": cm,
        "class_labels": label_list,
        "class_balance": class_balance,
        "per_class_metrics": per_class,
    }


def evaluate_regression(y_true, y_pred) -> Dict[str, Any]:
    y_t = np.asarray(y_true, dtype=float)
    y_p = np.asarray(y_pred, dtype=float)

    mae = float(mean_absolute_error(y_t, y_p))
    mse = float(mean_squared_error(y_t, y_p))
    rmse = float(np.sqrt(mse))
    r2 = float(r2_score(y_t, y_p))
    ev = float(explained_variance_score(y_t, y_p))

    residuals = y_t - y_p
    abs_err = np.abs(residuals)
    denom_sum = float(np.sum(np.abs(y_t)))
    wape_pct = round(float((np.sum(abs_err) / denom_sum) * 100.0), 4) if denom_sum > 0 else None

    smape_denom = (np.abs(y_t) + np.abs(y_p)) / 2.0
    smape_mask = smape_denom > 0
    smape_pct = round(float(np.mean(abs_err[smape_mask] / smape_denom[smape_mask]) * 100.0), 4) if np.any(smape_mask) else 0.0

    nonzero_mask = np.abs(y_t) > 1e-9
    zero_count = int(np.sum(~nonzero_mask))
    mape_nonzero_pct = (
        round(float(np.mean(abs_err[nonzero_mask] / np.abs(y_t[nonzero_mask])) * 100.0), 4)
        if np.any(nonzero_mask)
        else None
    )

    residual_analysis = {
        "mean": round(float(np.mean(residuals)), 4) if len(residuals) else 0.0,
        "std": round(float(np.std(residuals)), 4) if len(residuals) else 0.0,
        "median": round(float(np.median(residuals)), 4) if len(residuals) else 0.0,
        "min": round(float(np.min(residuals)), 4) if len(residuals) else 0.0,
        "max": round(float(np.max(residuals)), 4) if len(residuals) else 0.0,
        "p95_abs_error": round(float(np.percentile(abs_err, 95)), 4) if len(abs_err) else 0.0,
    }

    return {
        "mae": round(mae, 4),
        "mse": round(mse, 4),
        "rmse": round(rmse, 4),
        "r2": round(r2, 4),
        "explained_variance": round(ev, 4),
        "wape_pct": wape_pct,
        "smape_pct": smape_pct,
        "mape_nonzero_pct": mape_nonzero_pct,
        "zero_target_count": zero_count,
        "residual_analysis": residual_analysis,
    }


def evaluate_by_category(
    y_true: Sequence[Any],
    y_pred: Sequence[Any],
    categories: Sequence[Any],
    problem_type: str,
) -> Dict[str, Dict[str, Any]]:
    """Compute per-category holdout performance breakdown without mutating metrics."""
    df_eval = pd.DataFrame({
        "y_true": list(y_true),
        "y_pred": list(y_pred),
        "category": [str(c) for c in categories],
    })
    breakdown: Dict[str, Dict[str, Any]] = {}
    for cat_name, group in df_eval.groupby("category", sort=True):
        if group.empty:
            continue
        if problem_type == "classification":
            breakdown[str(cat_name)] = {
                "support": int(len(group)),
                "accuracy": round(float(accuracy_score(group["y_true"], group["y_pred"])), 4),
                "f1": round(float(f1_score(group["y_true"], group["y_pred"], average="weighted", zero_division=0)), 4),
            }
        else:
            yt = group["y_true"].astype(float).to_numpy()
            yp = group["y_pred"].astype(float).to_numpy()
            breakdown[str(cat_name)] = {
                "support": int(len(group)),
                "mae": round(float(mean_absolute_error(yt, yp)), 4),
                "rmse": round(float(np.sqrt(mean_squared_error(yt, yp))), 4),
                "r2": round(float(r2_score(yt, yp)), 4) if len(group) >= 2 and np.var(yt) > 0 else None,
            }
    return breakdown

"""Google Trends adapter with explicit live/cached/baseline provenance.

Only genuine ``pytrends`` responses are labelled as live Google Trends
observations and written to the fresh cache. When live data is unavailable a
stale live cache is preferred; the last resort is a deterministic empirical
baseline that is labelled synthetic everywhere it is returned.
"""

import copy
import hashlib
import json
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

from config import CACHE_DIR

try:
    from pytrends.request import TrendReq
    PYTRENDS_AVAILABLE = True
except ImportError:
    PYTRENDS_AVAILABLE = False

CACHE_FILE = CACHE_DIR / "trends_cache.json"
DEFAULT_TTL_HOURS = 24
LIVE_SOURCE = "live_google_trends"
EMPIRICAL_SOURCE = "empirical_market_baseline"
BASELINE_DISCLAIMER = (
    "Deterministic illustrative baseline; not live Google Trends observations "
    "and not verified market evidence."
)


def _get_cache_key(keywords: List[str], geo: str, timeframe: str) -> str:
    sorted_kw = ",".join(sorted([k.strip().lower() for k in keywords]))
    raw = f"{sorted_kw}|{geo}|{timeframe}"
    return hashlib.md5(raw.encode()).hexdigest()


def _load_cache_file() -> Dict[str, Any]:
    if not CACHE_FILE.exists():
        return {}
    try:
        with open(CACHE_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _is_live_cached_payload(payload: Any) -> bool:
    """Never return an old synthetic/empirical payload as live observations."""
    if not isinstance(payload, dict):
        return False
    if str(payload.get("source", "")) != LIVE_SOURCE:
        return False
    provenance = payload.get("data_provenance") or {}
    if isinstance(provenance, dict) and provenance.get("is_synthetic") is True:
        return False
    return payload.get("is_synthetic") is not True


def _read_cache(cache_key: str, allow_stale: bool = False) -> Optional[Tuple[Dict[str, Any], bool]]:
    """Return (payload, is_stale) only for genuine cached live observations."""
    data = _load_cache_file()
    entry = data.get(cache_key)
    if not entry or not isinstance(entry, dict):
        return None
    payload = entry.get("payload")
    if not _is_live_cached_payload(payload):
        return None
    try:
        expires_at = datetime.fromisoformat(entry["expires_at"])
    except Exception:
        return None

    if datetime.now() < expires_at:
        return payload, False
    if allow_stale:
        return payload, True
    return None


def _write_cache(cache_key: str, payload: Dict[str, Any], ttl_hours: int = DEFAULT_TTL_HOURS):
    # Defensive: baseline payloads must never become a "live" cache entry.
    if not _is_live_cached_payload(payload):
        return
    try:
        data = _load_cache_file()
        expires_at = (datetime.now() + timedelta(hours=ttl_hours)).isoformat()
        data[cache_key] = {
            "expires_at": expires_at,
            "payload": payload,
            "stored_at": datetime.now().isoformat(),
        }
        CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
        with open(CACHE_FILE, "w", encoding="utf-8") as f:
            json.dump(data, f)
    except Exception:
        pass


def _label_payload(
    payload: Dict[str, Any],
    *,
    source: str,
    is_cached: bool,
    is_stale: bool,
    is_synthetic: bool,
    observations_are_live: bool,
    reason: Optional[str] = None,
) -> Dict[str, Any]:
    """Stamp provenance on the envelope and every observation/derived value."""
    result = copy.deepcopy(payload)
    is_baseline = source == EMPIRICAL_SOURCE
    provenance = {
        "source": source,
        "label": (
            "synthetic empirical baseline"
            if is_baseline else
            ("cached Google Trends observations" if is_cached else "live Google Trends observations")
        ),
        "is_synthetic": is_synthetic,
        "is_empirical_fallback": is_baseline,
        "observations_are_live": observations_are_live,
        "is_cached": is_cached,
        "is_stale": is_stale,
    }
    result.update({
        "source": source,
        "is_cached": is_cached,
        "is_stale": is_stale,
        "is_synthetic": is_synthetic,
        "is_empirical_fallback": is_baseline,
        "observations_are_live": observations_are_live,
        "data_provenance": provenance,
    })
    if reason:
        result["fallback_reason"] = reason
    if is_baseline:
        result["disclaimer"] = BASELINE_DISCLAIMER

    observation_source = (
        "synthetic_empirical_baseline" if is_baseline
        else ("cached_google_trends" if is_cached else "live_google_trends")
    )
    for row in result.get("interest_over_time") or []:
        if isinstance(row, dict):
            row["observation_source"] = observation_source
            row["is_synthetic"] = is_synthetic
            row["observations_are_live"] = observations_are_live

    for analytics in (result.get("analytics") or {}).values():
        if isinstance(analytics, dict):
            analytics["is_synthetic"] = is_synthetic
            analytics["data_provenance"] = provenance

    for related in (result.get("related_queries") or {}).values():
        if not isinstance(related, dict):
            continue
        related["is_synthetic"] = is_synthetic
        related["data_provenance"] = provenance
        for bucket in ("top", "rising"):
            for item in related.get(bucket) or []:
                if isinstance(item, dict):
                    item["is_synthetic"] = is_synthetic
                    item["observation_source"] = (
                        "synthetic_baseline" if is_baseline else "google_trends_related_queries"
                    )
    return result


def fetch_google_trends(
    keywords: List[str],
    geo: str = "PK",
    timeframe: str = "today 12-m",
    category: int = 0,
) -> Dict[str, Any]:
    """Fetch live Trends data, prefer stale cache, then use labelled baseline."""
    cache_key = _get_cache_key(keywords, geo, timeframe)
    cached = _read_cache(cache_key, allow_stale=False)
    if cached:
        payload, _is_stale = cached
        return _label_payload(
            payload,
            source=LIVE_SOURCE,
            is_cached=True,
            is_stale=False,
            is_synthetic=False,
            observations_are_live=False,
        )

    clean_keywords = [k.strip() for k in keywords if k.strip()][:5]
    if not clean_keywords:
        raise ValueError("At least one valid search keyword must be provided.")

    interest_data: List[Dict[str, Any]] = []
    related_queries_map: Dict[str, Any] = {}
    live_error: Optional[str] = None

    if PYTRENDS_AVAILABLE:
        try:
            pytrend = TrendReq(hl='en-US', tz=300, timeout=(10, 25), retries=2, backoff_factor=1.5)
            pytrend.build_payload(kw_list=clean_keywords, cat=category, timeframe=timeframe, geo=geo)

            iot_df = pytrend.interest_over_time()
            if not iot_df.empty:
                for date_idx, row in iot_df.iterrows():
                    entry = {"date": date_idx.strftime("%Y-%m-%d")}
                    for kw in clean_keywords:
                        if kw in row:
                            entry[kw] = int(row[kw])
                    interest_data.append(entry)

            try:
                rq_dict = pytrend.related_queries()
                for kw, val in rq_dict.items():
                    top_list = []
                    rising_list = []
                    if val.get("top") is not None and not val["top"].empty:
                        top_list = val["top"].head(5).to_dict(orient="records")
                    if val.get("rising") is not None and not val["rising"].empty:
                        rising_list = val["rising"].head(5).to_dict(orient="records")
                    related_queries_map[kw] = {"top": top_list, "rising": rising_list}
            except Exception:
                pass

            if not interest_data:
                live_error = "empty_interest_over_time"
        except Exception as e:
            live_error = str(e)
    else:
        live_error = "pytrends_unavailable"

    # Prefer stale *live* cache over inventing observations.
    if live_error or not interest_data:
        stale = _read_cache(cache_key, allow_stale=True)
        if stale:
            payload, _ = stale
            return _label_payload(
                payload,
                source=LIVE_SOURCE,
                is_cached=True,
                is_stale=True,
                is_synthetic=False,
                observations_are_live=False,
                reason=live_error or "empty_live_response",
            )

        interest_data, related_queries_map = _generate_empirical_trends(
            clean_keywords, timeframe
        )
        raw_result = {
            "geo": geo,
            "timeframe": timeframe,
            "keywords": clean_keywords,
            "interest_over_time": interest_data,
            "related_queries": related_queries_map,
            "analytics": _analyze_trend_trajectories(interest_data, clean_keywords),
            "fetched_at": datetime.now().isoformat(),
        }
        return _label_payload(
            raw_result,
            source=EMPIRICAL_SOURCE,
            is_cached=False,
            is_stale=False,
            is_synthetic=True,
            observations_are_live=False,
            reason=live_error or "empty_live_response",
        )

    analytics = _analyze_trend_trajectories(interest_data, clean_keywords)
    result = {
        "geo": geo,
        "timeframe": timeframe,
        "keywords": clean_keywords,
        "interest_over_time": interest_data,
        "related_queries": related_queries_map,
        "analytics": analytics,
        "fetched_at": datetime.now().isoformat(),
    }
    labelled = _label_payload(
        result,
        source=LIVE_SOURCE,
        is_cached=False,
        is_stale=False,
        is_synthetic=False,
        observations_are_live=True,
    )
    _write_cache(cache_key, labelled, ttl_hours=DEFAULT_TTL_HOURS)
    return labelled


def _analyze_trend_trajectories(interest_data: List[Dict[str, Any]], keywords: List[str]) -> Dict[str, Any]:
    trajectories = {}
    if not interest_data:
        return trajectories

    df = pd.DataFrame(interest_data)
    for kw in keywords:
        if kw not in df.columns:
            continue
        series = df[kw].astype(float)
        x = np.arange(len(series))
        y = series.values

        if len(x) > 1:
            slope, _intercept = np.polyfit(x, y, 1)
        else:
            slope = 0.0

        avg_val = float(series.mean())
        max_idx = int(series.argmax())
        peak_date = df.iloc[max_idx]["date"] if "date" in df.columns else "N/A"

        try:
            peak_month = datetime.strptime(peak_date, "%Y-%m-%d").strftime("%B")
        except Exception:
            peak_month = "N/A"

        if slope > 0.35:
            direction = "rapidly_rising"
        elif slope > 0.08:
            direction = "rising"
        elif slope < -0.35:
            direction = "rapidly_falling"
        elif slope < -0.08:
            direction = "falling"
        else:
            direction = "stable"

        trajectories[kw] = {
            "average_interest": round(avg_val, 1),
            "trend_slope": round(float(slope), 3),
            "trend_direction": direction,
            "peak_month": peak_month,
            "peak_value": int(series.max()),
            "latest_value": int(series.iloc[-1]) if len(series) > 0 else 0,
        }

    return trajectories


def _generate_empirical_trends(keywords: List[str], timeframe: str) -> tuple:
    """Deterministic synthetic baseline used only when live + stale are absent."""
    weeks = 52
    end_date = datetime.now()
    dates = [(end_date - timedelta(weeks=weeks - i)).strftime("%Y-%m-%d") for i in range(weeks)]

    interest_data = []
    seed = int(hashlib.md5(",".join(sorted(keywords)).encode()).hexdigest()[:8], 16) % (2**31)
    rng = np.random.default_rng(seed)

    for i, d in enumerate(dates):
        entry = {"date": d}
        t = i / weeks
        for kw in keywords:
            base = 45.0 + 15.0 * np.sin(2 * np.pi * t) + float(rng.normal(0, 2.0))
            entry[kw] = int(max(5, min(100, base)))
        interest_data.append(entry)

    related = {}
    for kw in keywords:
        related[kw] = {
            "top": [
                {"query": f"best {kw} online pakistan", "value": 100},
                {"query": f"{kw} price in pakistan", "value": 85},
                {"query": f"buy {kw} cash on delivery", "value": 72},
            ],
            "rising": [
                {"query": f"new {kw} 2026 collection", "value": 250},
                {"query": f"{kw} wholesale pakistan", "value": 180},
            ],
            "is_synthetic": True,
            "data_provenance": {
                "source": EMPIRICAL_SOURCE,
                "label": "synthetic empirical baseline",
                "is_synthetic": True,
            },
        }

    return interest_data, related

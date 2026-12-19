"""Cross-language loader for the versioned Punjab category registry.

The single canonical registry is ``config/category-registry/punjab-categories-v1.json``.
Both the Next.js application and this ML service read that file. Loading fails
closed: a malformed registry raises instead of silently routing categories.

The registry intentionally embeds no synthetic medians or market assumptions.
Category finance is calculated from explicit user inputs; missing inputs are
reported, never imputed.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Optional

REPO_ROOT = Path(__file__).resolve().parents[2]
REGISTRY_PATH = REPO_ROOT / "config" / "category-registry" / "punjab-categories-v1.json"

EXPECTED_REGISTRY_VERSION = "punjab-categories-v1"
EXPECTED_SCHEMA_VERSION = "punjab-scenario-v1"
EXPECTED_CATEGORY_COUNT = 35
EXPECTED_CATEGORY_IDS = tuple(f"BIZ-{index:03d}" for index in range(1, 36))

CATEGORY_ID_PATTERN = re.compile(r"^BIZ-\d{3}$")
_NAME_CLEANUP = re.compile(r"[^a-z0-9]+")


def normalize_category_name(value: str) -> str:
    """Mirror of the TypeScript normaliser (``&`` and ``and`` are equivalent)."""
    text = value.strip().lower().replace("&", " and ")
    text = _NAME_CLEANUP.sub(" ", text)
    return " ".join(text.split())


def _validate(registry: Dict[str, Any]) -> List[str]:
    errors: List[str] = []

    if registry.get("registry_version") != EXPECTED_REGISTRY_VERSION:
        errors.append(f"Unexpected registry_version: {registry.get('registry_version')}")
    if registry.get("schema_version") != EXPECTED_SCHEMA_VERSION:
        errors.append(f"Unexpected schema_version: {registry.get('schema_version')}")

    categories = registry.get("categories")
    if not isinstance(categories, list):
        return errors + ["categories must be a list"]
    if registry.get("category_count") != EXPECTED_CATEGORY_COUNT:
        errors.append(f"category_count must be {EXPECTED_CATEGORY_COUNT}")
    if len(categories) != EXPECTED_CATEGORY_COUNT:
        errors.append(f"Expected {EXPECTED_CATEGORY_COUNT} categories, found {len(categories)}")

    ids: List[str] = []
    slugs: List[str] = []
    names: List[str] = []
    subcategory_ids: List[str] = []
    parent_categories = registry.get("parent_categories") or {}
    input_profiles = registry.get("input_profiles") or {}
    legacy_aliases = registry.get("legacy_category_aliases") or {}
    finance_methodology = (registry.get("financial_configuration") or {}).get(
        "methodology_version"
    )

    for category in categories:
        category_id = category.get("category_id", "")
        ids.append(category_id)
        slugs.append(str(category.get("slug", "")).lower())
        names.append(normalize_category_name(str(category.get("display_name", ""))))
        if not CATEGORY_ID_PATTERN.match(category_id):
            errors.append(f"Invalid category_id: {category_id}")
        if not category.get("active"):
            errors.append(f"{category_id} is not active")
        if category.get("parent_category_id") not in parent_categories:
            errors.append(
                f"{category_id} references unknown parent {category.get('parent_category_id')}"
            )
        if category.get("input_profile_id") not in input_profiles:
            errors.append(
                f"{category_id} references unknown input profile "
                f"{category.get('input_profile_id')}"
            )

        subcategories = category.get("subcategories") or []
        if not subcategories:
            errors.append(f"{category_id} has no registered subcategory")
        for subcategory in subcategories:
            subcategory_ids.append(subcategory.get("subcategory_id", ""))
        if [sub.get("subcategory_id") for sub in subcategories] != category.get(
            "subcategory_ids"
        ):
            errors.append(f"{category_id} subcategory IDs are inconsistent")

        finance = category.get("financial_configuration") or {}
        if finance.get("financial_profile_id") != category.get("input_profile_id"):
            errors.append(f"{category_id} financial profile does not match its input profile")
        if finance.get("reference_values_embedded") is not False:
            errors.append(f"{category_id} must not embed reference values")
        if finance.get("missing_input_policy") != "report_missing_never_impute_or_invent":
            errors.append(f"{category_id} has an unsafe missing-input policy")
        if finance.get("methodology_version") != finance_methodology:
            errors.append(f"{category_id} financial methodology version is inconsistent")

        requirements = category.get("input_requirements") or {}
        required = requirements.get("required_financial_inputs") or []
        optional = requirements.get("optional_financial_inputs") or []
        if not required:
            errors.append(f"{category_id} has no required financial inputs")
        overlap = sorted(set(required) & set(optional))
        if overlap:
            errors.append(
                f"{category_id} lists inputs as both required and optional: {overlap}"
            )

    if len(ids) != len(set(ids)):
        errors.append("Duplicate category_id values")
    if len(slugs) != len(set(slugs)):
        errors.append("Duplicate category slugs")
    if len(names) != len(set(names)):
        errors.append("Duplicate category display names")
    if len(subcategory_ids) != len(set(subcategory_ids)):
        errors.append("Duplicate subcategory_id values")
    if tuple(ids) != EXPECTED_CATEGORY_IDS:
        errors.append("Registry category IDs are not the canonical BIZ-001..BIZ-035 sequence")

    canonical_names = set(names)
    for legacy, target in legacy_aliases.items():
        if target not in set(ids):
            errors.append(f"Legacy alias {legacy!r} points to unknown category {target}")
        if normalize_category_name(legacy) in canonical_names:
            errors.append(f"Legacy alias {legacy!r} shadows a canonical display name")

    for parent_id, parent in parent_categories.items():
        category_ids = parent.get("category_ids") or []
        if not category_ids:
            errors.append(f"Parent category {parent_id} has no categories")
        for category_id in category_ids:
            category = next((c for c in categories if c.get("category_id") == category_id), None)
            if category is None or category.get("parent_category_id") != parent_id:
                errors.append(
                    f"Parent category {parent_id} contains an inconsistent category {category_id}"
                )

    return errors


@lru_cache(maxsize=1)
def load_registry() -> Dict[str, Any]:
    """Load and validate the canonical registry. Raises ``ValueError`` if invalid."""
    if not REGISTRY_PATH.exists():
        raise ValueError(f"Category registry not found: {REGISTRY_PATH}")
    with REGISTRY_PATH.open("r", encoding="utf-8") as handle:
        registry = json.load(handle)
    errors = _validate(registry)
    if errors:
        raise ValueError(
            f"Invalid category registry {registry.get('registry_version')}: " + "; ".join(errors)
        )
    return registry


def validate_registry(registry: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Return ``{valid, errors}`` without raising, for governance tests."""
    candidate = registry if registry is not None else load_registry()
    errors = _validate(candidate)
    return {"valid": not errors, "errors": errors}


def get_registry() -> Dict[str, Any]:
    return load_registry()


def get_registry_version() -> str:
    return str(load_registry()["registry_version"])


def get_categories() -> List[Dict[str, Any]]:
    return list(load_registry()["categories"])


def get_active_categories() -> List[Dict[str, Any]]:
    return [category for category in get_categories() if category.get("active")]


def get_category_ids() -> List[str]:
    return [category["category_id"] for category in get_categories()]


def get_category_names() -> List[str]:
    return [category["display_name"] for category in get_categories()]


def get_parent_categories() -> Dict[str, Any]:
    return dict(load_registry()["parent_categories"])


def get_categories_for_parent(parent_category_id: str) -> List[Dict[str, Any]]:
    parent = load_registry()["parent_categories"].get(parent_category_id)
    if not parent:
        return []
    by_id = {category["category_id"]: category for category in get_categories()}
    return [by_id[category_id] for category_id in parent["category_ids"] if category_id in by_id]


def get_legacy_aliases() -> Dict[str, str]:
    return dict(load_registry()["legacy_category_aliases"])


def get_category(category_id: str) -> Optional[Dict[str, Any]]:
    target = category_id.strip().upper()
    return next(
        (category for category in get_categories() if category["category_id"] == target),
        None,
    )


def get_category_by_slug(slug: str) -> Optional[Dict[str, Any]]:
    target = slug.strip().lower()
    return next(
        (category for category in get_categories() if category["slug"].lower() == target),
        None,
    )


def resolve_category(value: Optional[str]) -> Optional[Dict[str, Any]]:
    """Resolve an ID, slug, canonical name or preserved legacy alias."""
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()

    by_id = get_category(text)
    if by_id:
        return by_id
    by_slug = get_category_by_slug(text)
    if by_slug:
        return by_slug

    target = normalize_category_name(text)
    for category in get_categories():
        if normalize_category_name(category["display_name"]) == target:
            return category
        if any(normalize_category_name(legacy) == target for legacy in category["legacy_names"]):
            return category
    return None


def resolve_category_id(value: Optional[str]) -> Optional[str]:
    category = resolve_category(value)
    return category["category_id"] if category else None


def is_registered_category(value: Optional[str]) -> bool:
    return resolve_category(value) is not None


def get_input_profile(profile_id: str) -> Optional[Dict[str, Any]]:
    return load_registry()["input_profiles"].get(profile_id)


def get_category_input_profile(category_id_or_name: str) -> Optional[Dict[str, Any]]:
    category = resolve_category(category_id_or_name)
    return get_input_profile(category["input_profile_id"]) if category else None


def get_category_financial_configuration(category_id_or_name: str) -> Optional[Dict[str, Any]]:
    category = resolve_category(category_id_or_name)
    return category["financial_configuration"] if category else None


def get_registered_category_names(*, include_legacy: bool = True) -> List[str]:
    names: List[str] = []
    seen = set()
    for category in get_active_categories():
        candidates = [category["display_name"]]
        if include_legacy:
            candidates.extend(category["legacy_names"])
        for candidate in candidates:
            key = normalize_category_name(candidate)
            if key and key not in seen:
                seen.add(key)
                names.append(candidate)
    return names


def canonicalize_category_value(
    value: Optional[str],
    *,
    allow_legacy_aliases: bool = True,
) -> Dict[str, Any]:
    """Resolve a category ID, slug, canonical display name or approved legacy alias.

    Fails closed by raising ``ValueError`` for any empty or unregistered string.
    Never guesses or silently maps unapproved names to fallback categories.
    """
    if not isinstance(value, str) or not value.strip():
        raise ValueError("business_category must be a non-empty registered category.")

    text = value.strip()
    by_id = get_category(text)
    if by_id:
        return {
            "category_id": by_id["category_id"],
            "display_name": by_id["display_name"],
            "slug": by_id["slug"],
            "input_profile_id": by_id["input_profile_id"],
            "resolved_from": "category_id",
            "is_legacy_alias": False,
        }

    by_slug = get_category_by_slug(text)
    if by_slug:
        return {
            "category_id": by_slug["category_id"],
            "display_name": by_slug["display_name"],
            "slug": by_slug["slug"],
            "input_profile_id": by_slug["input_profile_id"],
            "resolved_from": "slug",
            "is_legacy_alias": False,
        }

    normalized = normalize_category_name(text)
    for category in get_categories():
        if normalize_category_name(category["display_name"]) == normalized:
            return {
                "category_id": category["category_id"],
                "display_name": category["display_name"],
                "slug": category["slug"],
                "input_profile_id": category["input_profile_id"],
                "resolved_from": "canonical_display_name",
                "is_legacy_alias": False,
            }
        if allow_legacy_aliases and any(
            normalize_category_name(legacy) == normalized
            for legacy in category["legacy_names"]
        ):
            return {
                "category_id": category["category_id"],
                "display_name": category["display_name"],
                "slug": category["slug"],
                "input_profile_id": category["input_profile_id"],
                "resolved_from": "legacy_alias",
                "is_legacy_alias": True,
            }

    raise ValueError(
        f"Unregistered business_category '{value}'. Expected one of the 35 canonical "
        "Punjab categories (BIZ-001..BIZ-035) or an approved legacy alias."
    )


def normalize_category_columns(
    df: Any,
    *,
    category_col: str = "business_category",
    category_id_col: str = "category_id",
    allow_legacy_aliases: bool = True,
    inplace: bool = False,
) -> tuple[Any, Dict[str, Any]]:
    """Validate and canonicalize category columns on a pandas DataFrame.

    Raises ``ValueError`` if ``business_category`` is missing, contains null or
    unregistered values, or disagrees with ``category_id``.
    """
    if category_col not in df.columns:
        raise ValueError(f"{category_col} is required and must match the 35-category Punjab registry.")

    target_df = df if inplace else df.copy()
    raw_series = target_df[category_col]
    if raw_series.isna().any():
        missing_count = int(raw_series.isna().sum())
        raise ValueError(f"{category_col} contains {missing_count} null/missing value(s).")

    unique_raw = [str(v) for v in raw_series.unique().tolist()]
    resolved_map: Dict[str, Dict[str, Any]] = {}
    legacy_aliases_mapped: Dict[str, str] = {}
    invalid_values: List[str] = []

    for raw_val in unique_raw:
        try:
            info = canonicalize_category_value(
                raw_val, allow_legacy_aliases=allow_legacy_aliases
            )
            resolved_map[raw_val] = info
            if info["is_legacy_alias"]:
                legacy_aliases_mapped[raw_val] = info["display_name"]
        except ValueError:
            invalid_values.append(raw_val)

    if invalid_values:
        raise ValueError(
            f"{category_col} contains unregistered categories: {sorted(invalid_values)}. "
            "Use canonical Punjab 35-category IDs/names or approved legacy aliases."
        )

    if category_id_col in target_df.columns:
        id_series = target_df[category_id_col]
        if id_series.isna().any():
            raise ValueError(f"{category_id_col} contains null value(s).")
        pairs = (
            target_df[[category_id_col, category_col]]
            .astype(str)
            .drop_duplicates()
            .itertuples(index=False)
        )
        mismatches: List[tuple[str, str]] = []
        for cid_val, cat_val in pairs:
            cid_info = canonicalize_category_value(cid_val, allow_legacy_aliases=False)
            cat_info = resolved_map[cat_val]
            if cid_info["category_id"] != cat_info["category_id"]:
                mismatches.append((cid_val, cat_val))
        if mismatches:
            raise ValueError(
                f"{category_id_col}/{category_col} pair mismatch(es): {mismatches}"
            )

    canonical_series = raw_series.astype(str).map(lambda val: resolved_map[val]["display_name"])
    target_df[category_col] = canonical_series
    if category_id_col in target_df.columns:
        target_df[category_id_col] = raw_series.astype(str).map(
            lambda val: resolved_map[val]["category_id"]
        )

    report = {
        "registry_version": get_registry_version(),
        "categories_observed": sorted({info["category_id"] for info in resolved_map.values()}),
        "category_count_observed": len({info["category_id"] for info in resolved_map.values()}),
        "legacy_aliases_mapped": legacy_aliases_mapped,
    }
    return target_df, report

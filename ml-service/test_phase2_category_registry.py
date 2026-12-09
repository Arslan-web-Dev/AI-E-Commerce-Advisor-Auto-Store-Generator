"""Phase 2 tests: versioned Punjab 35-category registry (Python side).

Run from the repository root:
    .venv/Scripts/python.exe ml-service/test_phase2_category_registry.py
"""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
ML_SERVICE_DIR = REPO_ROOT / "ml-service"
sys.path.insert(0, str(ML_SERVICE_DIR))

from datasets import category_registry as registry_module  # noqa: E402
from datasets.contract import (  # noqa: E402
    EXPECTED_CATEGORY_COUNT,
    PUNJAB_35_CATEGORIES,
    SCHEMA_VERSION,
)

FAILURES = []


def check(label: str, condition: bool, detail: str = "") -> None:
    if condition:
        print(f"PASS: {label}")
        return
    message = f"FAIL: {label}" + (f" — {detail}" if detail else "")
    FAILURES.append(message)
    print(message)


print("\n================ PHASE 2 CATEGORY REGISTRY (PYTHON) ================")

registry = registry_module.load_registry()
categories = registry_module.get_categories()

check("registry version is punjab-categories-v1", registry_module.get_registry_version() == "punjab-categories-v1")
check("schema version matches the data contract", registry["schema_version"] == SCHEMA_VERSION)
check("exactly 35 categories are registered", len(categories) == EXPECTED_CATEGORY_COUNT == 35)
check(
    "category IDs are the canonical BIZ-001..BIZ-035 sequence",
    [c["category_id"] for c in categories] == [f"BIZ-{i:03d}" for i in range(1, 36)],
)
check(
    "display names match the data contract exactly",
    {c["category_id"]: c["display_name"] for c in categories} == PUNJAB_35_CATEGORIES,
)

# Identity uniqueness.
ids = [c["category_id"] for c in categories]
slugs = [c["slug"].casefold() for c in categories]
names = [registry_module.normalize_category_name(c["display_name"]) for c in categories]
subcategory_ids = [sub["subcategory_id"] for c in categories for sub in c["subcategories"]]
check("category IDs are unique", len(ids) == len(set(ids)))
check("category slugs are unique", len(slugs) == len(set(slugs)))
check("category display names are unique", len(names) == len(set(names)))
check("subcategory IDs are unique", len(subcategory_ids) == len(set(subcategory_ids)))

# Governance: parents, profiles, subcategories, active status.
check(
    "every category is active and has a subcategory",
    all(c["active"] and c["subcategories"] for c in categories),
)
check(
    "every category references a registered parent",
    all(c["parent_category_id"] in registry["parent_categories"] for c in categories),
)
check(
    "every category references a registered input profile",
    all(c["input_profile_id"] in registry["input_profiles"] for c in categories),
)
parent_coverage = [
    category_id
    for parent in registry["parent_categories"].values()
    for category_id in parent["category_ids"]
]
check(
    "parent categories cover every category exactly once",
    sorted(parent_coverage) == sorted(ids),
)

# Backward-compatible legacy aliases.
legacy = registry_module.get_legacy_aliases()
expected_legacy = {
    "Grocery / General Stores": "BIZ-001",
    "Clothing / Footwear": "BIZ-002",
    "Mobile Phones / Accessories": "BIZ-003",
    "Restaurants / Cafes": "BIZ-008",
    "Pharmacies / Medical Stores": "BIZ-019",
}
check("exactly the five legacy aliases are preserved", legacy == expected_legacy)
check(
    "legacy aliases resolve to their canonical category",
    all(registry_module.resolve_category_id(name) == target for name, target in expected_legacy.items()),
)
check(
    "canonical names resolve case-insensitively",
    registry_module.resolve_category_id("GROCERY AND GENERAL STORES") == "BIZ-001",
)
check(
    "slugs resolve to their canonical category",
    registry_module.resolve_category_id("it-services-software-digital-agencies") == "BIZ-024",
)
check("unregistered names are rejected", registry_module.resolve_category("Space Tourism") is None)
check(
    "legacy and canonical names never shadow each other",
    len({registry_module.normalize_category_name(n) for n in registry_module.get_registered_category_names()})
    == 40,
)

# Financial configuration: structural only, never invented values.
check(
    "no category embeds synthetic reference values",
    all(c["financial_configuration"]["reference_values_embedded"] is False for c in categories),
)
check(
    "financial assumption policy forbids invented market assumptions",
    registry["financial_configuration"]["assumption_policy"]
    == "no_market_assumptions_use_user_inputs_or_report_missing",
)
check(
    "no embedded market assumptions flag is set",
    registry["financial_configuration"]["embedded_market_assumptions"] is False,
)
check(
    "missing inputs are reported, never imputed",
    all(
        c["financial_configuration"]["missing_input_policy"]
        == "report_missing_never_impute_or_invent"
        for c in categories
    ),
)
known_inputs = {
    field
    for profile in registry["input_profiles"].values()
    for field in profile["required_financial_inputs"] + profile["optional_financial_inputs"]
}
check(
    "every required/optional financial input is a known field",
    all(
        set(c["input_requirements"]["required_financial_inputs"])
        | set(c["input_requirements"]["optional_financial_inputs"])
        <= known_inputs
        for c in categories
    ),
)
check(
    "required and optional inputs never overlap",
    all(
        not (
            set(c["input_requirements"]["required_financial_inputs"])
            & set(c["input_requirements"]["optional_financial_inputs"])
        )
        for c in categories
    ),
)
check(
    "every category has at least one required financial input",
    all(c["input_requirements"]["required_financial_inputs"] for c in categories),
)

# Online-only categories do not force physical premises.
online = registry_module.get_category("BIZ-032")
check(
    "e-commerce premises are optional while inventory remains required",
    online["financial_configuration"]["premises_requirement"] == "optional"
    and online["financial_configuration"]["inventory_requirement"] == "required",
)

# Failed-closed validator detects corruption.
mutated = json.loads(json.dumps(registry))
mutated["categories"][0]["financial_configuration"]["reference_values_embedded"] = True
mutation_result = registry_module.validate_registry(mutated)
check(
    "validator rejects an embedded reference value",
    mutation_result["valid"] is False
    and any("reference values" in error for error in mutation_result["errors"]),
)

missing = json.loads(json.dumps(registry))
missing["categories"].pop()
check(
    "validator rejects a missing category",
    registry_module.validate_registry(missing)["valid"] is False,
)

# Committed JSON is exactly reproducible from the generator.
generator_path = REPO_ROOT / "scripts" / "generate_category_registry.py"
spec = importlib.util.spec_from_file_location("generate_category_registry", generator_path)
generator = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(generator)
committed = json.loads(registry_module.REGISTRY_PATH.read_text(encoding="utf-8"))
check("committed registry matches a fresh generator build", generator.build_registry() == committed)

print("\n---------------------------------------------------------------")
if FAILURES:
    print(f"{len(FAILURES)} FAILURE(S)")
    for failure in FAILURES:
        print(f"  {failure}")
    sys.exit(1)
print("ALL PHASE 2 PYTHON REGISTRY TESTS PASSED")

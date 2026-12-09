"""Generate the versioned Punjab 35-category registry.

The registry is a *governance artifact*: stable category identity, legacy
aliases, parent groups, subcategories, input requirements and the financial
configuration schema. It deliberately embeds **no** market assumptions and no
synthetic medians. Category-level finance must come from user-supplied inputs;
missing inputs are reported, never imputed.

Run from the repository root:
    .venv/Scripts/python.exe scripts/generate_category_registry.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any, Dict, List

REPO_ROOT = Path(__file__).resolve().parent.parent
ML_SERVICE_DIR = REPO_ROOT / "ml-service"
sys.path.insert(0, str(ML_SERVICE_DIR))

from datasets.contract import (  # noqa: E402
    DATASET_NAME,
    EXPECTED_CATEGORY_COUNT,
    PUNJAB_35_CATEGORIES,
    SCHEMA_VERSION,
)

REGISTRY_VERSION = "punjab-categories-v1"
OUTPUT_PATH = REPO_ROOT / "config" / "category-registry" / "punjab-categories-v1.json"

IDENTITY_INPUTS: List[str] = [
    "category_id",
    "business_category",
    "business_subtype",
    "locality_id",
    "locality_name",
    "district",
    "division",
    "locality_size_class",
]

BASE_FINANCIAL_INPUTS: List[str] = [
    "business_area_sqft",
    "monthly_rent_pkr",
    "security_advance_pkr",
    "fitout_setup_pkr",
    "equipment_setup_pkr",
    "opening_inventory_pkr",
    "licensing_registration_pkr",
    "working_capital_pkr",
    "staff_count",
    "monthly_payroll_pkr",
    "monthly_utilities_pkr",
    "monthly_other_opex_pkr",
    "monthly_sales_pkr",
    "monthly_cogs_pkr",
]

DERIVED_OUTPUTS: List[str] = [
    "initial_investment",
    "total_monthly_operating_cost",
    "gross_profit",
    "net_operating_profit",
    "break_even_point",
    "roi",
    "cash_runway",
]

NON_NEGATIVE_FINANCIAL_INPUTS = [
    field for field in BASE_FINANCIAL_INPUTS if field != "business_area_sqft"
]

FINANCIAL_VALIDATION = {
    "currency": "PKR",
    "missing_input_policy": "report_missing_never_impute_or_invent",
    "non_negative_fields": NON_NEGATIVE_FINANCIAL_INPUTS,
    "positive_fields": ["business_area_sqft"],
    "integer_fields": list(BASE_FINANCIAL_INPUTS),
    "percentage_fields": {"gross_margin_pct": [0.0, 100.0]},
    "derived_fields_are_not_inputs": [
        "gross_margin_pct",
        "net_operating_profit_pkr",
        *DERIVED_OUTPUTS,
    ],
}

PARENT_CATEGORIES: Dict[str, Dict[str, Any]] = {
    "retail-fmcg": {
        "display_name": "Retail, FMCG & Consumer Goods",
        "description": "Physical and consumer-facing retail formats.",
    },
    "food-hospitality": {
        "display_name": "Food & Hospitality",
        "description": "Restaurants, bakeries, catering, hotels and guest houses.",
    },
    "agriculture-livestock": {
        "display_name": "Agriculture & Livestock",
        "description": "Agricultural inputs, machinery, dairy, poultry and livestock.",
    },
    "food-processing": {
        "display_name": "Food Processing & Packaging",
        "description": "Processing, preservation and packaging of food products.",
    },
    "health-wellness": {
        "display_name": "Health, Beauty & Wellness",
        "description": "Pharmacies, clinics, salons, barbershops and fitness centers.",
    },
    "education-training": {
        "display_name": "Education & Training",
        "description": "Private schools, academies and tuition centers.",
    },
    "professional-digital": {
        "display_name": "Professional & Digital Services",
        "description": "IT services, software houses and digital agencies.",
    },
    "automotive-logistics": {
        "display_name": "Automotive & Logistics",
        "description": "Auto repair, spare parts, workshops, transport and logistics.",
    },
    "construction-real-estate": {
        "display_name": "Construction & Real Estate",
        "description": "Construction contracting and real estate services.",
    },
    "energy-environment": {
        "display_name": "Energy & Environment",
        "description": "Solar energy installation and recycling/waste management.",
    },
    "textile-manufacturing": {
        "display_name": "Textile & Manufacturing",
        "description": "Tailoring, textile production, printing and packaging.",
    },
    "ecommerce": {
        "display_name": "E-Commerce",
        "description": "Online stores and digitally delivered retail.",
    },
    "tourism-travel": {
        "display_name": "Tourism & Travel",
        "description": "Tourism and travel services.",
    },
    "repair-services": {
        "display_name": "Repair Services",
        "description": "Repair of household appliances and related services.",
    },
}

# Profile assignment is an application input contract, not a market assumption.
CATEGORY_PROFILES: Dict[str, str] = {
    "BIZ-001": "physical_retail",
    "BIZ-002": "physical_retail",
    "BIZ-003": "physical_retail",
    "BIZ-004": "physical_retail",
    "BIZ-005": "physical_retail",
    "BIZ-006": "physical_retail",
    "BIZ-007": "physical_retail",
    "BIZ-008": "food_service",
    "BIZ-009": "food_service",
    "BIZ-010": "food_service",
    "BIZ-011": "food_service",
    "BIZ-012": "food_service",
    "BIZ-013": "agriculture_production",
    "BIZ-014": "agriculture_production",
    "BIZ-015": "agriculture_production",
    "BIZ-016": "agriculture_production",
    "BIZ-017": "agriculture_production",
    "BIZ-018": "food_processing",
    "BIZ-019": "health_service",
    "BIZ-020": "health_service",
    "BIZ-021": "health_service",
    "BIZ-022": "health_service",
    "BIZ-023": "education_service",
    "BIZ-024": "office_service",
    "BIZ-025": "automotive_service",
    "BIZ-026": "automotive_service",
    "BIZ-027": "construction_service",
    "BIZ-028": "construction_service",
    "BIZ-029": "energy_installation",
    "BIZ-030": "textile_production",
    "BIZ-031": "textile_production",
    "BIZ-032": "online_retail",
    "BIZ-033": "tourism_service",
    "BIZ-034": "waste_management",
    "BIZ-035": "repair_service",
}

CATEGORY_META: Dict[str, Dict[str, Any]] = {
    "BIZ-001": {"slug": "grocery-general-stores", "parent": "retail-fmcg", "legacy": ["Grocery / General Stores"]},
    "BIZ-002": {"slug": "clothing-footwear", "parent": "retail-fmcg", "legacy": ["Clothing / Footwear"]},
    "BIZ-003": {"slug": "mobile-phones-accessories", "parent": "retail-fmcg", "legacy": ["Mobile Phones / Accessories"]},
    "BIZ-004": {"slug": "electronics-home-appliances", "parent": "retail-fmcg", "legacy": []},
    "BIZ-005": {"slug": "hardware-paint-building-materials", "parent": "retail-fmcg", "legacy": []},
    "BIZ-006": {"slug": "furniture-home-furnishings", "parent": "retail-fmcg", "legacy": []},
    "BIZ-007": {"slug": "cosmetics-personal-care", "parent": "retail-fmcg", "legacy": []},
    "BIZ-008": {"slug": "restaurants-cafes", "parent": "food-hospitality", "legacy": ["Restaurants / Cafes"]},
    "BIZ-009": {"slug": "bakeries-confectionery", "parent": "food-hospitality", "legacy": []},
    "BIZ-010": {"slug": "fast-food-takeaway", "parent": "food-hospitality", "legacy": []},
    "BIZ-011": {"slug": "catering-services", "parent": "food-hospitality", "legacy": []},
    "BIZ-012": {"slug": "hotels-guest-houses", "parent": "food-hospitality", "legacy": []},
    "BIZ-013": {"slug": "agricultural-inputs", "parent": "agriculture-livestock", "legacy": []},
    "BIZ-014": {"slug": "agricultural-machinery-equipment", "parent": "agriculture-livestock", "legacy": []},
    "BIZ-015": {"slug": "dairy-farming-milk-collection", "parent": "agriculture-livestock", "legacy": []},
    "BIZ-016": {"slug": "poultry-farming", "parent": "agriculture-livestock", "legacy": []},
    "BIZ-017": {"slug": "livestock-farming-animal-feed", "parent": "agriculture-livestock", "legacy": []},
    "BIZ-018": {"slug": "food-processing-packaging", "parent": "food-processing", "legacy": []},
    "BIZ-019": {"slug": "pharmacies-medical-stores", "parent": "health-wellness", "legacy": ["Pharmacies / Medical Stores"]},
    "BIZ-020": {"slug": "clinics-diagnostic-laboratories", "parent": "health-wellness", "legacy": []},
    "BIZ-021": {"slug": "beauty-salons-barbershops", "parent": "health-wellness", "legacy": []},
    "BIZ-022": {"slug": "fitness-centers-gyms", "parent": "health-wellness", "legacy": []},
    "BIZ-023": {"slug": "private-schools-academies-tuition-centers", "parent": "education-training", "legacy": []},
    "BIZ-024": {"slug": "it-services-software-digital-agencies", "parent": "professional-digital", "legacy": []},
    "BIZ-025": {"slug": "auto-repair-spare-parts-workshops", "parent": "automotive-logistics", "legacy": []},
    "BIZ-026": {"slug": "transport-logistics", "parent": "automotive-logistics", "legacy": []},
    "BIZ-027": {"slug": "construction-contracting", "parent": "construction-real-estate", "legacy": []},
    "BIZ-028": {"slug": "real-estate-services", "parent": "construction-real-estate", "legacy": []},
    "BIZ-029": {"slug": "solar-energy-installation-sales", "parent": "energy-environment", "legacy": []},
    "BIZ-030": {"slug": "tailoring-textile-production", "parent": "textile-manufacturing", "legacy": []},
    "BIZ-031": {"slug": "printing-packaging", "parent": "textile-manufacturing", "legacy": []},
    "BIZ-032": {"slug": "ecommerce-online-stores", "parent": "ecommerce", "legacy": []},
    "BIZ-033": {"slug": "tourism-travel-services", "parent": "tourism-travel", "legacy": []},
    "BIZ-034": {"slug": "recycling-waste-management", "parent": "energy-environment", "legacy": []},
    "BIZ-035": {"slug": "repair-household-appliances", "parent": "repair-services", "legacy": []},
}

# Structural requirements only. These say which inputs a category must collect,
# not what a category will earn or spend.
PREMISES_FIELDS = {
    "business_area_sqft",
    "monthly_rent_pkr",
    "security_advance_pkr",
    "fitout_setup_pkr",
}
INVENTORY_FIELDS = {"opening_inventory_pkr"}
EQUIPMENT_FIELDS = {"equipment_setup_pkr"}
STAFF_FIELDS = {"staff_count", "monthly_payroll_pkr"}


def _requirement(profile_required: List[str], fields: set[str]) -> str:
    required = bool(fields & set(profile_required))
    if required:
        return "required"
    return "optional"


INPUT_PROFILES: Dict[str, Dict[str, Any]] = {
    "physical_retail": {
        "description": "A physical retail outlet with premises, fit-out, inventory and operating staff.",
        "required_financial_inputs": BASE_FINANCIAL_INPUTS,
        "optional_financial_inputs": [],
    },
    "food_service": {
        "description": "A food service or hospitality operation with premises, equipment, inventory and staff.",
        "required_financial_inputs": BASE_FINANCIAL_INPUTS,
        "optional_financial_inputs": [],
    },
    "agriculture_production": {
        "description": "An agriculture or livestock operation with land/premises, equipment and working capital.",
        "required_financial_inputs": BASE_FINANCIAL_INPUTS,
        "optional_financial_inputs": [],
    },
    "food_processing": {
        "description": "A food processing operation with premises, processing equipment, inventory and staff.",
        "required_financial_inputs": BASE_FINANCIAL_INPUTS,
        "optional_financial_inputs": [],
    },
    "health_service": {
        "description": "A health, beauty or wellness service with premises, equipment and staff; resale inventory may be absent.",
        "required_financial_inputs": [f for f in BASE_FINANCIAL_INPUTS if f not in INVENTORY_FIELDS],
        "optional_financial_inputs": sorted(INVENTORY_FIELDS),
    },
    "education_service": {
        "description": "An education service with premises, fit-out, equipment and staff; resale inventory may be absent.",
        "required_financial_inputs": [f for f in BASE_FINANCIAL_INPUTS if f not in INVENTORY_FIELDS],
        "optional_financial_inputs": sorted(INVENTORY_FIELDS),
    },
    "office_service": {
        "description": "A professional office with premises, equipment and staff; fit-out and resale inventory may be limited.",
        "required_financial_inputs": [
            f
            for f in BASE_FINANCIAL_INPUTS
            if f not in {"fitout_setup_pkr", *INVENTORY_FIELDS}
        ],
        "optional_financial_inputs": ["fitout_setup_pkr", *sorted(INVENTORY_FIELDS)],
    },
    "automotive_service": {
        "description": "An automotive workshop or logistics operation with premises, equipment, spare inventory and staff.",
        "required_financial_inputs": BASE_FINANCIAL_INPUTS,
        "optional_financial_inputs": [],
    },
    "construction_service": {
        "description": "A construction or real estate service with premises, equipment and staff; resale inventory may be absent.",
        "required_financial_inputs": [f for f in BASE_FINANCIAL_INPUTS if f not in INVENTORY_FIELDS],
        "optional_financial_inputs": sorted(INVENTORY_FIELDS),
    },
    "energy_installation": {
        "description": "A solar installation business with premises, equipment, stock and installation staff.",
        "required_financial_inputs": BASE_FINANCIAL_INPUTS,
        "optional_financial_inputs": [],
    },
    "textile_production": {
        "description": "A textile or printing production business with premises, equipment, inventory and staff.",
        "required_financial_inputs": BASE_FINANCIAL_INPUTS,
        "optional_financial_inputs": [],
    },
    "online_retail": {
        "description": "An online store where physical premises may be limited but inventory and working capital are required.",
        "required_financial_inputs": [
            f for f in BASE_FINANCIAL_INPUTS if f not in PREMISES_FIELDS
        ],
        "optional_financial_inputs": sorted(PREMISES_FIELDS),
    },
    "tourism_service": {
        "description": "A tourism or travel service with premises, fit-out, equipment and staff; resale inventory may be absent.",
        "required_financial_inputs": [f for f in BASE_FINANCIAL_INPUTS if f not in INVENTORY_FIELDS],
        "optional_financial_inputs": sorted(INVENTORY_FIELDS),
    },
    "waste_management": {
        "description": "A recycling or waste management operation with premises, equipment, working capital and staff.",
        "required_financial_inputs": BASE_FINANCIAL_INPUTS,
        "optional_financial_inputs": [],
    },
    "repair_service": {
        "description": "A repair service with premises, tools/equipment, spare parts and staff.",
        "required_financial_inputs": BASE_FINANCIAL_INPUTS,
        "optional_financial_inputs": [],
    },
}


def _profile_financial_configuration(profile_id: str) -> Dict[str, Any]:
    profile = INPUT_PROFILES[profile_id]
    required = profile["required_financial_inputs"]
    return {
        "financial_profile_id": profile_id,
        "premises_requirement": _requirement(required, PREMISES_FIELDS),
        "inventory_requirement": _requirement(required, INVENTORY_FIELDS),
        "equipment_requirement": _requirement(required, EQUIPMENT_FIELDS),
        "staff_requirement": _requirement(required, STAFF_FIELDS),
        "reference_values_embedded": False,
        "missing_input_policy": "report_missing_never_impute_or_invent",
        "methodology_version": "financial-feasibility-v1",
    }


def build_registry() -> Dict[str, Any]:
    categories: List[Dict[str, Any]] = []
    for category_id in sorted(PUNJAB_35_CATEGORIES):
        display_name = PUNJAB_35_CATEGORIES[category_id]
        meta = CATEGORY_META[category_id]
        profile_id = CATEGORY_PROFILES[category_id]
        profile = INPUT_PROFILES[profile_id]
        subcategory_id = f"{category_id.lower()}-standard"

        categories.append(
            {
                "category_id": category_id,
                "slug": meta["slug"],
                "display_name": display_name,
                "legacy_names": list(meta["legacy"]),
                "parent_category_id": meta["parent"],
                "subcategory_ids": [subcategory_id],
                "subcategories": [
                    {
                        "subcategory_id": subcategory_id,
                        "display_name": "Standard small-format business scenario",
                        "dataset_value": "standard small-format business scenario",
                        "source": f"{SCHEMA_VERSION}.business_subtype",
                        "active": True,
                    }
                ],
                "active": True,
                "input_profile_id": profile_id,
                "input_requirements": {
                    "required_context_inputs": IDENTITY_INPUTS,
                    "required_financial_inputs": profile["required_financial_inputs"],
                    "optional_financial_inputs": profile["optional_financial_inputs"],
                    "derived_outputs": DERIVED_OUTPUTS,
                },
                "financial_configuration": _profile_financial_configuration(profile_id),
            }
        )

    legacy_aliases = {
        legacy: category_id
        for category_id, meta in CATEGORY_META.items()
        for legacy in meta["legacy"]
    }

    return {
        "registry_version": REGISTRY_VERSION,
        "schema_version": SCHEMA_VERSION,
        "currency": "PKR",
        "category_count": EXPECTED_CATEGORY_COUNT,
        "source": {
            "dataset_name": DATASET_NAME,
            "dataset_schema": SCHEMA_VERSION,
            "category_source": "ml-service/datasets/contract.py::PUNJAB_35_CATEGORIES",
            "evidence_class": "synthetic",
            "verification_status": "synthetic_not_verified",
            "reference_values_embedded": False,
            "note": (
                "The source dataset is synthetic planning data. The registry embeds no "
                "synthetic medians and treats no value as observed market evidence or a "
                "silent financial default."
            ),
        },
        "registry_rules": {
            "category_id_pattern": r"^BIZ-\d{3}$",
            "category_count": EXPECTED_CATEGORY_COUNT,
            "display_name_source": SCHEMA_VERSION,
            "parent_category_required": True,
            "legacy_alias_targets_must_exist": True,
            "active_categories_must_have_unique_ids_and_names": True,
            "legacy_alias_must_not_shadow_canonical_name": True,
            "financial_reference_values_are_not_defaults": True,
        },
        "financial_configuration": {
            "methodology_version": "financial-feasibility-v1",
            "currency": "PKR",
            "assumption_policy": "no_market_assumptions_use_user_inputs_or_report_missing",
            "embedded_market_assumptions": False,
            "provided_inputs_are_user_supplied": True,
            "derived_outputs": DERIVED_OUTPUTS,
            "validation": FINANCIAL_VALIDATION,
            "note": (
                "Category finance is calculated only from explicit user inputs. When an "
                "input is missing the financial engine reports it as missing; it never "
                "substitutes a synthetic median or an invented market assumption."
            ),
        },
        "input_profiles": {
            profile_id: {
                "description": profile["description"],
                "required_context_inputs": IDENTITY_INPUTS,
                "required_financial_inputs": profile["required_financial_inputs"],
                "optional_financial_inputs": profile["optional_financial_inputs"],
                "derived_outputs": DERIVED_OUTPUTS,
                "financial_validation": FINANCIAL_VALIDATION,
                "missing_input_policy": "report_missing_never_impute_or_invent",
            }
            for profile_id, profile in INPUT_PROFILES.items()
        },
        "parent_categories": {
            parent_id: {
                **parent,
                "category_ids": [
                    category_id
                    for category_id in sorted(PUNJAB_35_CATEGORIES)
                    if CATEGORY_META[category_id]["parent"] == parent_id
                ],
            }
            for parent_id, parent in PARENT_CATEGORIES.items()
        },
        "legacy_category_aliases": legacy_aliases,
        "categories": categories,
    }


def _validate(registry: Dict[str, Any]) -> None:
    errors: List[str] = []
    ids = [category["category_id"] for category in registry["categories"]]
    names = [category["display_name"].casefold() for category in registry["categories"]]
    slugs = [category["slug"].casefold() for category in registry["categories"]]

    if len(ids) != EXPECTED_CATEGORY_COUNT:
        errors.append(f"Expected {EXPECTED_CATEGORY_COUNT} categories, found {len(ids)}.")
    if len(set(ids)) != len(ids):
        errors.append("Duplicate category_id values.")
    if len(set(names)) != len(names):
        errors.append("Duplicate display names.")
    if len(set(slugs)) != len(slugs):
        errors.append("Duplicate slugs.")
    if set(ids) != set(PUNJAB_35_CATEGORIES):
        errors.append("Registry category IDs do not match the data contract.")
    if set(names) != {name.casefold() for name in PUNJAB_35_CATEGORIES.values()}:
        errors.append("Registry display names do not match the data contract.")

    canonical = {name.casefold() for name in PUNJAB_35_CATEGORIES.values()}
    for legacy, target in registry["legacy_category_aliases"].items():
        if target not in set(ids):
            errors.append(f"Legacy alias {legacy!r} points to unknown category {target}.")
        if legacy.casefold() in canonical:
            errors.append(f"Legacy alias {legacy!r} shadows a canonical display name.")

    parent_ids = set(registry["parent_categories"])
    for category in registry["categories"]:
        if category["parent_category_id"] not in parent_ids:
            errors.append(
                f"{category['category_id']} references unknown parent "
                f"{category['parent_category_id']}."
            )
        if category["input_profile_id"] not in registry["input_profiles"]:
            errors.append(
                f"{category['category_id']} references unknown input profile "
                f"{category['input_profile_id']}."
            )
        if not category["active"]:
            errors.append(f"{category['category_id']} must be active in {REGISTRY_VERSION}.")
        if category["financial_configuration"]["reference_values_embedded"]:
            errors.append(f"{category['category_id']} embeds reference values.")
        if category["subcategory_ids"] != [
            sub["subcategory_id"] for sub in category["subcategories"]
        ]:
            errors.append(f"{category['category_id']} subcategory IDs are inconsistent.")

    if errors:
        raise SystemExit("Registry validation failed:\n- " + "\n- ".join(errors))


def main() -> None:
    registry = build_registry()
    _validate(registry)
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(
        json.dumps(registry, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {OUTPUT_PATH.relative_to(REPO_ROOT)}")
    print(
        f"Categories: {len(registry['categories'])}; "
        f"legacy aliases: {len(registry['legacy_category_aliases'])}; "
        f"parents: {len(registry['parent_categories'])}"
    )


if __name__ == "__main__":
    main()

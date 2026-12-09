# Punjab 35-Category Registry (`punjab-categories-v1`)

`punjab-categories-v1.json` is the single canonical category registry shared by
the Next.js application (`src/lib/categories/registry.ts`), the Python ML service
(`ml-service/datasets/category_registry.py`) and the governance tests.

It is generated from the Phase 1 data contract
(`ml-service/datasets/contract.py::PUNJAB_35_CATEGORIES`) and must not be
hand-edited.

```bash
.venv/Scripts/python.exe scripts/generate_category_registry.py
```

## What the registry contains

- Stable category IDs `BIZ-001` … `BIZ-035`.
- Canonical dataset display names from `punjab-scenario-v1`.
- The five preserved legacy wizard names as aliases (`Grocery / General Stores`,
  `Clothing / Footwear`, `Mobile Phones / Accessories`, `Restaurants / Cafes`,
  `Pharmacies / Medical Stores`).
- Parent groups and one registered subcategory per category.
- Active status and registry/schema versions.
- Category-specific **input requirements**: required context fields, required
  and optional financial fields, and derived outputs.
- A structural **financial configuration**: which categories require premises,
  inventory, equipment and staff.

## What the registry deliberately does not contain

- No synthetic medians or reference-slice statistics.
- No market assumptions, margin bands, rent estimates or demand forecasts.
- No ground-truth labels.

The source dataset is synthetic planning data (`synthetic_not_verified`). Its
values are never treated as observed evidence or as silent financial defaults.
The financial engine must calculate only from explicit user inputs and report
missing inputs as missing.

## Governance rules enforced by the loader

The TypeScript and Python loaders both fail closed when the registry is
malformed. They reject:

- a category count other than 35;
- duplicate IDs, slugs, display names or subcategory IDs;
- unknown parent categories or input profiles;
- legacy aliases that point to a missing category or shadow a canonical name;
- any category that embeds reference values;
- required/optional financial inputs that overlap or reference unknown fields.

## Changing the registry

1. Change the data contract first, not this JSON.
2. Bump `REGISTRY_VERSION` in `scripts/generate_category_registry.py` when the
   category set or alias semantics change.
3. Regenerate the JSON.
4. Run:
   - `node tests/phase2-category-registry.test.mjs`
   - `.venv/Scripts/python.exe ml-service/test_phase2_category_registry.py`
   - `npx tsc --noEmit`

Deactivating a category is a governance decision, not a code edit: keep the
entry and set `active` only through a reviewed registry version so existing
projects continue to resolve their stored category value.

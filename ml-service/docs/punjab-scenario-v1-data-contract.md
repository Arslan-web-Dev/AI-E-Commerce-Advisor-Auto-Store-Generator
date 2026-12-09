# Punjab Scenario Dataset Data Contract (`punjab-scenario-v1`)

**Dataset Name:** Punjab Business Feasibility Urban Locality Scenario Dataset  
**Schema Version:** `punjab-scenario-v1`  
**Record Identifier:** `scenario_id`  
**Total Raw Columns:** 30  
**Business Categories:** 35 (`BIZ-001` through `BIZ-035`)  
**Implementation:** `ml-service/datasets/contract.py`  
**Integration:** `ml-service/datasets/manager.py`  

---

## 1. Raw Column Dictionary (All 30 Columns Preserved)

| # | Column Name | Logical Type | Column Group | Required Value | Numeric Bounds / Vocabulary | Feature Governance Default |
|---:|---|---|---|---|---|---|
| 1 | `scenario_id` | `string` | Identifiers | Yes (unique) | Non-empty unique string | **Excluded** (identifier) |
| 2 | `category_id` | `string` | Category | Yes | `BIZ-001` .. `BIZ-035` | Allowed categorical |
| 3 | `business_category` | `string` | Category | Yes | 35 approved Punjab categories | Allowed categorical |
| 4 | `business_subtype` | `string` | Category | Yes | Non-empty string | Excluded if constant in slice |
| 5 | `locality_id` | `string` | Geography | Yes | `PB-UL-*` identifier | Allowed categorical / group key |
| 6 | `locality_name` | `string` | Geography | Yes | PBS urban locality name | Allowed categorical |
| 7 | `district` | `string` | Geography | Yes | Punjab district name | Allowed categorical |
| 8 | `division` | `string` | Geography | Yes | Punjab division name | Allowed categorical |
| 9 | `locality_size_class` | `string` | Geography | Yes | `Big`, `Medium`, `Small` | Excluded if constant in slice |
| 10 | `observation_date` | `date_string` | Provenance & Metadata | Yes | `YYYY-MM-DD` | **Excluded** (metadata) |
| 11 | `business_area_sqft` | `integer` | Investment | Yes | `[1, 1e6]` | Allowed numeric |
| 12 | `monthly_rent_pkr` | `integer` | Operating Costs | Yes | `[0, 1e11]` | Allowed numeric (target-checked) |
| 13 | `security_advance_pkr` | `integer` | Investment | Yes | `[0, 1e12]` | Allowed numeric |
| 14 | `fitout_setup_pkr` | `integer` | Investment | Yes | `[0, 1e12]` | Excluded if constant in slice |
| 15 | `equipment_setup_pkr` | `integer` | Investment | Yes | `[0, 1e12]` | Allowed numeric |
| 16 | `opening_inventory_pkr` | `integer` | Investment | Yes | `[0, 1e12]` | Allowed numeric |
| 17 | `licensing_registration_pkr` | `integer` | Investment | Yes | `[0, 1e10]` | Allowed numeric |
| 18 | `working_capital_pkr` | `integer` | Investment | Yes | `[0, 1e12]` | Allowed numeric |
| 19 | `staff_count` | `integer` | Operating Costs | Yes | `[0, 100000]` | Allowed numeric |
| 20 | `monthly_payroll_pkr` | `integer` | Operating Costs | Yes | `[0, 1e11]` | Allowed numeric (target-checked) |
| 21 | `monthly_utilities_pkr` | `integer` | Operating Costs | Yes | `[0, 1e10]` | Allowed numeric (target-checked) |
| 22 | `monthly_other_opex_pkr` | `integer` | Operating Costs | Yes | `[0, 1e11]` | Allowed numeric (target-checked) |
| 23 | `monthly_sales_pkr` | `integer` | Revenue | Yes | `[0, 1e12]` | Allowed numeric (target-checked) |
| 24 | `monthly_cogs_pkr` | `integer` | Revenue | Yes | `[0, 1e12]` | Allowed numeric (target-checked) |
| 25 | `gross_margin_pct` | `float` | Revenue (Derived) | Yes | `[0.0, 100.0]` | Allowed numeric (target-checked) |
| 26 | `net_operating_profit_pkr` | `integer` | Revenue (Derived) | Yes | `[-1e12, 1e12]` | Allowed numeric (target-checked) |
| 27 | `source_record_id` | `nullable_identifier` | Identifiers | Optional (nullable) | Null in synthetic scenarios | **Excluded** (identifier + 100% missing) |
| 28 | `evidence_class` | `string` | Provenance & Metadata | Yes | `synthetic`, `observed`, `verified`, `hybrid` | **Excluded** (provenance) |
| 29 | `verification_status` | `string` | Provenance & Metadata | Yes | `synthetic_not_verified`, `verified`, `pending_verification`, `rejected` | **Excluded** (metadata) |
| 30 | `scenario_generation_note` | `string` | Provenance & Metadata | Yes | Descriptive provenance note | **Excluded** (metadata) |

---

## 2. Identifier Treatment

- **`scenario_id`**: Primary scenario record identifier (`PB-B01-PB-UL-...`). Validated for non-nullness and uniqueness across all chunks. **Never** permitted as a predictive ML feature.
- **`source_record_id`**: Preserved verbatim in raw datasets and schema contracts. It is **100% null (87,400 / 87,400)** in `Punjab_Dataset_Part_01_of_20.csv` because synthetic scenarios are generated from tier/category assumptions rather than linked to observed external business records. It is **excluded** from ML features (`excluded_feature_columns`) and surfaced in `source_record_id_status`.

---

## 3. Missing-Value & Constant-Column Treatment

- The 29 non-identifier columns in `NON_NULL_REQUIRED_COLUMNS` fail contract validation if any `NULL`/`NaN` is present.
- `source_record_id` is explicitly permitted to be null (`OPTIONAL_VALUE_COLUMNS`), and 100% missingness emits an explicit governance warning rather than failing schema validity.
- Constant (zero-variance) columns are detected during validation, reported in `constant_columns`, surfaced as warnings, and automatically added to `excluded_feature_columns` by `resolve_feature_governance()`.

---

## 4. Provenance & Governance Rules

- Original CSV files and raw columns are **never modified or stripped**.
- `evidence_class` and `verification_status` are provenance metadata, never model predictors.
- When `evidence_class` is `synthetic` or `verification_status` is `synthetic_not_verified`:
  - `approved_for_production` remains `False`.
  - `is_production_labelled` remains `False`.
  - `label_approval_status` remains `BLOCKED`.
  - Validation warns explicitly that synthetic planning scenarios are not observed market evidence or ground-truth ML labels.

---

## 5. Feature Inclusion & Target-Specific Leakage Prevention

`resolve_feature_governance(target_col, constant_columns, available_columns)` enforces:

1. **Always excluded (`BASE_EXCLUDED_FEATURE_COLUMNS`)**:
   - Identifiers: `scenario_id`, `source_record_id`
   - Provenance & metadata: `observation_date`, `evidence_class`, `verification_status`, `scenario_generation_note`
   - Any zero-variance `constant_columns` in the active dataset slice.
2. **Target-specific leakage exclusions (`TARGET_LEAKAGE_MAP`)** — financial columns are **not** blindly dropped; only deterministic formula/accounting companions of the selected target are excluded:
   - Target `net_operating_profit_pkr`: excludes `monthly_sales_pkr`, `monthly_cogs_pkr`, `gross_margin_pct`, `monthly_rent_pkr`, `monthly_payroll_pkr`, `monthly_utilities_pkr`, `monthly_other_opex_pkr`.
   - Target `gross_margin_pct`: excludes `monthly_sales_pkr`, `monthly_cogs_pkr`, `net_operating_profit_pkr`.
   - Target `monthly_sales_pkr`: excludes `monthly_cogs_pkr`, `gross_margin_pct`, `net_operating_profit_pkr`.
   - Target `monthly_cogs_pkr`: excludes `monthly_sales_pkr`, `gross_margin_pct`, `net_operating_profit_pkr`.
   - Feasibility targets (`feasibility_score`, `feasibility_class`, `calculated_feasibility_score`, `calculated_feasibility_class`): exclude all feasibility target aliases.
   - Ground-truth outcome target (`observed_business_outcome`): excludes `observed_business_outcome`.

---

## 6. Measured Validation Results — Batch 1 (`Punjab_Dataset_Part_01_of_20.csv`)

Validated via chunked streaming (`validate_scenario_csv(..., chunksize=20000)`):

- **Schema version**: `punjab-scenario-v1`
- **Valid**: `true`
- **Total records**: `87,400`
- **Total columns**: `30`
- **Categories present**: `35` / `35` (`BIZ-001` .. `BIZ-035`)
- **Duplicate `scenario_id`s**: `0`
- **Duplicate full records**: `0`
- **`source_record_id` missingness**: `87,400` / `87,400` (`100.0%`)
- **Constant columns in Batch 1 slice**: `business_subtype`, `locality_size_class`, `observation_date`, `fitout_setup_pkr`, `evidence_class`, `verification_status`, `scenario_generation_note`
- **Errors**: `[]`
- **Warnings**:
  1. Constant (zero-variance) columns detected (7 columns above).
  2. `source_record_id` is 100% missing (preserved in raw data, excluded from ML features).
  3. `synthetic_not_verified` provenance warning (not observed market evidence or ground-truth labels).

/**
 * Versioned Punjab 35-category registry.
 *
 * Canonical data lives in `config/category-registry/punjab-categories-v1.json`
 * so the Next.js application, the Python ML service and governance tests all
 * read exactly the same registry. Category identity is stable; the five legacy
 * wizard names are retained as aliases only.
 *
 * The registry contains no market assumptions and no synthetic medians. Category
 * finance is calculated from explicit user inputs; missing inputs are reported,
 * never imputed.
 */

import registryJson from '../../../config/category-registry/punjab-categories-v1.json';

export interface CategorySubcategory {
  subcategory_id: string;
  display_name: string;
  dataset_value: string;
  source: string;
  active: boolean;
}

export interface CategoryInputRequirements {
  required_context_inputs: string[];
  required_financial_inputs: string[];
  optional_financial_inputs: string[];
  derived_outputs: string[];
}

export type RequirementLevel = 'required' | 'optional';

export interface CategoryFinancialConfiguration {
  financial_profile_id: string;
  premises_requirement: RequirementLevel;
  inventory_requirement: RequirementLevel;
  equipment_requirement: RequirementLevel;
  staff_requirement: RequirementLevel;
  reference_values_embedded: boolean;
  missing_input_policy: string;
  methodology_version: string;
}

export interface CategoryRegistryEntry {
  category_id: string;
  slug: string;
  display_name: string;
  legacy_names: string[];
  parent_category_id: string;
  subcategory_ids: string[];
  subcategories: CategorySubcategory[];
  active: boolean;
  input_profile_id: string;
  input_requirements: CategoryInputRequirements;
  financial_configuration: CategoryFinancialConfiguration;
}

export interface CategoryInputProfile {
  description: string;
  required_context_inputs: string[];
  required_financial_inputs: string[];
  optional_financial_inputs: string[];
  derived_outputs: string[];
  missing_input_policy: string;
  financial_validation: {
    currency: string;
    missing_input_policy: string;
    non_negative_fields: string[];
    positive_fields: string[];
    integer_fields: string[];
    percentage_fields: Record<string, [number, number]>;
    derived_fields_are_not_inputs: string[];
  };
}

export interface ParentCategory {
  display_name: string;
  description: string;
  category_ids: string[];
}

export interface CategoryRegistry {
  registry_version: string;
  schema_version: string;
  currency: string;
  category_count: number;
  source: {
    dataset_name: string;
    dataset_schema: string;
    category_source: string;
    evidence_class: string;
    verification_status: string;
    reference_values_embedded: boolean;
    note: string;
  };
  registry_rules: {
    category_id_pattern: string;
    category_count: number;
    display_name_source: string;
    parent_category_required: boolean;
    legacy_alias_targets_must_exist: boolean;
    active_categories_must_have_unique_ids_and_names: boolean;
    legacy_alias_must_not_shadow_canonical_name: boolean;
    financial_reference_values_are_not_defaults: boolean;
  };
  financial_configuration: {
    methodology_version: string;
    currency: string;
    assumption_policy: string;
    embedded_market_assumptions: boolean;
    provided_inputs_are_user_supplied: boolean;
    derived_outputs: string[];
    validation: CategoryInputProfile['financial_validation'];
    note: string;
  };
  input_profiles: Record<string, CategoryInputProfile>;
  parent_categories: Record<string, ParentCategory>;
  legacy_category_aliases: Record<string, string>;
  categories: CategoryRegistryEntry[];
}

export type CategoryMatchSource = 'category_id' | 'slug' | 'display_name' | 'legacy_name';

export interface CategoryResolution {
  category: CategoryRegistryEntry;
  matched_by: CategoryMatchSource;
  matched_value: string;
}

const REGISTRY = registryJson as unknown as CategoryRegistry;

export const CATEGORY_REGISTRY_VERSION = REGISTRY.registry_version;
export const CATEGORY_REGISTRY_SCHEMA_VERSION = REGISTRY.schema_version;
export const CATEGORY_REGISTRY = REGISTRY;

export const EXPECTED_CATEGORY_IDS: readonly string[] = Array.from(
  { length: 35 },
  (_, index) => `BIZ-${String(index + 1).padStart(3, '0')}`
);

const CATEGORIES_BY_ID = new Map<string, CategoryRegistryEntry>();
const CATEGORIES_BY_NORMALIZED_NAME = new Map<string, CategoryRegistryEntry>();
const CATEGORIES_BY_SLUG = new Map<string, CategoryRegistryEntry>();

/** Normalises names for alias matching while preserving `&` / `and` equivalence. */
export function normalizeCategoryName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

for (const category of REGISTRY.categories) {
  CATEGORIES_BY_ID.set(category.category_id.toUpperCase(), category);
  CATEGORIES_BY_SLUG.set(category.slug.toLowerCase(), category);
  for (const name of [category.display_name, ...category.legacy_names]) {
    const key = normalizeCategoryName(name);
    if (key && !CATEGORIES_BY_NORMALIZED_NAME.has(key)) {
      CATEGORIES_BY_NORMALIZED_NAME.set(key, category);
    }
  }
}

/** Resolve an ID, slug, canonical display name or preserved legacy name. */
export function resolveCategory(input: string | null | undefined): CategoryResolution | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  const byId = CATEGORIES_BY_ID.get(trimmed.toUpperCase());
  if (byId) {
    return { category: byId, matched_by: 'category_id', matched_value: trimmed };
  }

  const bySlug = CATEGORIES_BY_SLUG.get(trimmed.toLowerCase());
  if (bySlug) {
    return { category: bySlug, matched_by: 'slug', matched_value: trimmed };
  }

  const byName = CATEGORIES_BY_NORMALIZED_NAME.get(normalizeCategoryName(trimmed));
  if (byName) {
    const canonical = normalizeCategoryName(byName.display_name);
    const matched_by: CategoryMatchSource =
      canonical === normalizeCategoryName(trimmed) ? 'display_name' : 'legacy_name';
    return { category: byName, matched_by, matched_value: trimmed };
  }

  return null;
}

export function resolveCategoryId(input: string | null | undefined): string | null {
  return resolveCategory(input)?.category.category_id ?? null;
}

/** Returns the canonical dataset display name, or null when unregistered. */
export function canonicalCategoryName(input: string | null | undefined): string | null {
  return resolveCategory(input)?.category.display_name ?? null;
}

export function getCategoryById(categoryId: string): CategoryRegistryEntry | null {
  return CATEGORIES_BY_ID.get(categoryId.trim().toUpperCase()) ?? null;
}

export function getCategoryByName(categoryName: string): CategoryRegistryEntry | null {
  return resolveCategory(categoryName)?.category ?? null;
}

export function getCategoryBySlug(slug: string): CategoryRegistryEntry | null {
  return CATEGORIES_BY_SLUG.get(slug.trim().toLowerCase()) ?? null;
}

export function isRegisteredCategory(input: string | null | undefined): boolean {
  return resolveCategory(input) !== null;
}

export function getActiveCategories(): CategoryRegistryEntry[] {
  return REGISTRY.categories.filter((category) => category.active);
}

export function getActiveCategoryIds(): string[] {
  return getActiveCategories().map((category) => category.category_id);
}

export function getParentCategory(parentCategoryId: string): ParentCategory | null {
  return REGISTRY.parent_categories[parentCategoryId] ?? null;
}

export function getCategoriesForParent(parentCategoryId: string): CategoryRegistryEntry[] {
  const parent = getParentCategory(parentCategoryId);
  if (!parent) return [];
  return parent.category_ids
    .map((categoryId) => getCategoryById(categoryId))
    .filter((category): category is CategoryRegistryEntry => category !== null);
}

export function getInputProfile(profileId: string): CategoryInputProfile | null {
  return REGISTRY.input_profiles[profileId] ?? null;
}

export function getCategoryInputProfile(categoryIdOrName: string): CategoryInputProfile | null {
  const category = getCategoryByName(categoryIdOrName) ?? getCategoryById(categoryIdOrName);
  return category ? getInputProfile(category.input_profile_id) : null;
}

export function getCategoryFinancialConfiguration(
  categoryIdOrName: string
): CategoryFinancialConfiguration | null {
  const category = getCategoryByName(categoryIdOrName) ?? getCategoryById(categoryIdOrName);
  return category?.financial_configuration ?? null;
}

export function getRegisteredCategoryNames(options?: {
  includeLegacy?: boolean;
  activeOnly?: boolean;
}): string[] {
  const includeLegacy = options?.includeLegacy ?? true;
  const categories = options?.activeOnly === false ? REGISTRY.categories : getActiveCategories();
  const names = new Set<string>();
  for (const category of categories) {
    names.add(category.display_name);
    if (includeLegacy) {
      for (const legacy of category.legacy_names) names.add(legacy);
    }
  }
  return Array.from(names);
}

/** Structural and governance checks. Returns explicit errors instead of guessing. */
export function validateCategoryRegistry(): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (REGISTRY.registry_version !== 'punjab-categories-v1') {
    errors.push(`Unexpected registry_version: ${REGISTRY.registry_version}`);
  }
  if (REGISTRY.schema_version !== 'punjab-scenario-v1') {
    errors.push(`Unexpected schema_version: ${REGISTRY.schema_version}`);
  }
  if (REGISTRY.category_count !== 35 || REGISTRY.categories.length !== 35) {
    errors.push(`Expected 35 categories, found ${REGISTRY.categories.length}.`);
  }

  const seenIds = new Set<string>();
  const seenSlugs = new Set<string>();
  const seenDisplayNames = new Set<string>();
  const seenSubcategoryIds = new Set<string>();
  const knownFinancialInputs = new Set(
    Object.values(REGISTRY.input_profiles).flatMap((profile) => [
      ...profile.required_financial_inputs,
      ...profile.optional_financial_inputs,
    ])
  );

  for (const category of REGISTRY.categories) {
    if (!/^BIZ-\d{3}$/.test(category.category_id)) {
      errors.push(`Invalid category_id: ${category.category_id}`);
    }
    if (seenIds.has(category.category_id)) {
      errors.push(`Duplicate category_id: ${category.category_id}`);
    }
    seenIds.add(category.category_id);

    const slugKey = category.slug.toLowerCase();
    if (seenSlugs.has(slugKey)) {
      errors.push(`Duplicate category slug: ${category.slug}`);
    }
    seenSlugs.add(slugKey);

    const nameKey = normalizeCategoryName(category.display_name);
    if (seenDisplayNames.has(nameKey)) {
      errors.push(`Duplicate display_name: ${category.display_name}`);
    }
    seenDisplayNames.add(nameKey);

    if (!category.active) {
      errors.push(`${category.category_id} is not active.`);
    }
    if (!REGISTRY.parent_categories[category.parent_category_id]) {
      errors.push(
        `${category.category_id} references unknown parent ${category.parent_category_id}.`
      );
    }
    if (!REGISTRY.input_profiles[category.input_profile_id]) {
      errors.push(
        `${category.category_id} references unknown input profile ${category.input_profile_id}.`
      );
    }
    if (category.subcategories.length === 0) {
      errors.push(`${category.category_id} has no registered subcategory.`);
    }
    const subcategoryIds = category.subcategories.map((sub) => sub.subcategory_id);
    if (subcategoryIds.join('|') !== category.subcategory_ids.join('|')) {
      errors.push(`${category.category_id} subcategory IDs are inconsistent.`);
    }
    for (const subcategoryId of subcategoryIds) {
      if (seenSubcategoryIds.has(subcategoryId)) {
        errors.push(`Duplicate subcategory_id: ${subcategoryId}`);
      }
      seenSubcategoryIds.add(subcategoryId);
    }

    const finance = category.financial_configuration;
    if (finance.financial_profile_id !== category.input_profile_id) {
      errors.push(`${category.category_id} financial profile does not match its input profile.`);
    }
    if (finance.reference_values_embedded) {
      errors.push(`${category.category_id} must not embed reference values.`);
    }
    if (finance.missing_input_policy !== 'report_missing_never_impute_or_invent') {
      errors.push(`${category.category_id} has an unsafe missing-input policy.`);
    }
    if (finance.methodology_version !== REGISTRY.financial_configuration.methodology_version) {
      errors.push(`${category.category_id} financial methodology version is inconsistent.`);
    }

    const { required_financial_inputs, optional_financial_inputs } =
      category.input_requirements;
    if (required_financial_inputs.length === 0) {
      errors.push(`${category.category_id} has no required financial inputs.`);
    }
    const overlap = required_financial_inputs.filter((field) =>
      optional_financial_inputs.includes(field)
    );
    if (overlap.length > 0) {
      errors.push(
        `${category.category_id} lists inputs as both required and optional: ${overlap.join(', ')}`
      );
    }
    for (const field of [...required_financial_inputs, ...optional_financial_inputs]) {
      if (!knownFinancialInputs.has(field)) {
        errors.push(`${category.category_id} references unknown financial input ${field}.`);
      }
    }
  }

  for (const expectedId of EXPECTED_CATEGORY_IDS) {
    if (!seenIds.has(expectedId)) errors.push(`Missing expected category_id: ${expectedId}`);
  }

  const canonicalNameKeys = new Set(
    REGISTRY.categories.map((category) => normalizeCategoryName(category.display_name))
  );
  for (const [legacyName, categoryId] of Object.entries(REGISTRY.legacy_category_aliases)) {
    if (!seenIds.has(categoryId)) {
      errors.push(`Legacy alias "${legacyName}" points to unknown category ${categoryId}.`);
    }
    if (canonicalNameKeys.has(normalizeCategoryName(legacyName))) {
      errors.push(`Legacy alias "${legacyName}" shadows a canonical display name.`);
    }
    const resolution = resolveCategory(legacyName);
    if (!resolution || resolution.category.category_id !== categoryId) {
      errors.push(`Legacy alias "${legacyName}" does not resolve to ${categoryId}.`);
    }
  }

  for (const [parentId, parent] of Object.entries(REGISTRY.parent_categories)) {
    if (parent.category_ids.length === 0) {
      errors.push(`Parent category ${parentId} has no categories.`);
    }
    for (const categoryId of parent.category_ids) {
      const category = CATEGORIES_BY_ID.get(categoryId);
      if (!category || category.parent_category_id !== parentId) {
        errors.push(`Parent category ${parentId} contains an inconsistent category ${categoryId}.`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

// Fail closed: a malformed registry must never silently power category routing.
const validation = validateCategoryRegistry();
if (!validation.valid) {
  throw new Error(
    `Invalid category registry ${REGISTRY.registry_version}: ${validation.errors.join('; ')}`
  );
}

/**
 * Phase 2 regression suite: versioned Punjab 35-category registry.
 *
 * Run with: node tests/phase2-category-registry.test.mjs
 *
 * These are static/governance assertions over the committed registry plus the
 * TypeScript loader. Runtime Python coverage lives in
 * `ml-service/test_phase2_category_registry.py`.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

console.log('\n================ PHASE 2 CATEGORY REGISTRY ================');

const registryPath = path.resolve('config/category-registry/punjab-categories-v1.json');
const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
const contractCode = fs.readFileSync(path.resolve('ml-service/datasets/contract.py'), 'utf8');
const loaderCode = fs.readFileSync(path.resolve('apps/backend/src/lib/categories/registry.ts'), 'utf8');
const validationCode = fs.readFileSync(path.resolve('apps/backend/src/lib/validation/project.ts'), 'utf8');
const projectTypesCode = fs.readFileSync(path.resolve('apps/backend/src/types/project.ts'), 'utf8');

// 1. Contract parity
console.log('\n[1/7] Verifying the registry matches the 35-category data contract...');
const contractBlock = contractCode.slice(
  contractCode.indexOf('PUNJAB_35_CATEGORIES'),
  contractCode.indexOf('EXPECTED_CATEGORY_NAMES')
);
const contractCategories = Object.fromEntries(
  [...contractBlock.matchAll(/"([^"]+)":\s*"([^"]+)"/g)].map((match) => [match[1], match[2]])
);
assert.strictEqual(Object.keys(contractCategories).length, 35, 'Contract must define 35 categories');
assert.strictEqual(registry.category_count, 35, 'Registry category_count must be 35');
assert.strictEqual(registry.categories.length, 35, 'Registry must contain 35 categories');
assert.deepStrictEqual(
  Object.fromEntries(registry.categories.map((category) => [category.category_id, category.display_name])),
  contractCategories,
  'Registry display names must match the data contract exactly'
);
assert.deepStrictEqual(
  registry.categories.map((category) => category.category_id),
  Array.from({ length: 35 }, (_, index) => `BIZ-${String(index + 1).padStart(3, '0')}`),
  'Category IDs must be the stable BIZ-001..BIZ-035 sequence'
);
console.log('PASS: 35 stable IDs and display names match `punjab-scenario-v1`.');

// 2. Identity, parents, subcategories, active status
console.log('\n[2/7] Verifying identity, parent groups, subcategories and active status...');
const ids = registry.categories.map((category) => category.category_id);
const slugs = registry.categories.map((category) => category.slug.toLowerCase());
const names = registry.categories.map((category) => category.display_name.toLowerCase());
const subcategoryIds = registry.categories.flatMap((category) =>
  category.subcategories.map((subcategory) => subcategory.subcategory_id)
);
assert.strictEqual(new Set(ids).size, ids.length, 'Category IDs must be unique');
assert.strictEqual(new Set(slugs).size, slugs.length, 'Category slugs must be unique');
assert.strictEqual(new Set(names).size, names.length, 'Display names must be unique');
assert.strictEqual(new Set(subcategoryIds).size, subcategoryIds.length, 'Subcategory IDs must be unique');
assert.ok(
  registry.categories.every((category) => category.active === true),
  'Every category must be active in registry v1'
);
assert.ok(
  registry.categories.every((category) => category.parent_category_id in registry.parent_categories),
  'Every category must reference a registered parent'
);
assert.ok(
  registry.categories.every(
    (category) =>
      category.subcategories.length > 0 &&
      category.subcategory_ids.join('|') ===
        category.subcategories.map((subcategory) => subcategory.subcategory_id).join('|')
  ),
  'Every category must own at least one consistent subcategory'
);
const parentCoverage = Object.values(registry.parent_categories).flatMap(
  (parent) => parent.category_ids
);
assert.deepStrictEqual(
  [...parentCoverage].sort(),
  [...ids].sort(),
  'Parent groups must cover every category exactly once'
);
console.log('PASS: All 35 categories are active, uniquely identified and grouped.');

// 3. Backward-compatible legacy aliases
console.log('\n[3/7] Verifying the five legacy aliases remain backward compatible...');
assert.deepStrictEqual(registry.legacy_category_aliases, {
  'Grocery / General Stores': 'BIZ-001',
  'Clothing / Footwear': 'BIZ-002',
  'Mobile Phones / Accessories': 'BIZ-003',
  'Restaurants / Cafes': 'BIZ-008',
  'Pharmacies / Medical Stores': 'BIZ-019',
});
for (const legacyName of Object.keys(registry.legacy_category_aliases)) {
  assert.ok(projectTypesCode.includes(`'${legacyName}'`), `Legacy alias ${legacyName} must stay exported`);
}
assert.ok(
  loaderCode.includes("'legacy_name'") && loaderCode.includes('legacy_names'),
  'The loader must resolve legacy names to canonical categories'
);
console.log('PASS: The original five wizard names resolve without changing stored values.');

// 4. Financial configuration contains structure, not invented assumptions
console.log('\n[4/7] Verifying financial configuration is structural only...');
assert.strictEqual(registry.financial_configuration.currency, 'PKR');
assert.strictEqual(
  registry.financial_configuration.assumption_policy,
  'no_market_assumptions_use_user_inputs_or_report_missing'
);
assert.strictEqual(registry.financial_configuration.embedded_market_assumptions, false);
assert.strictEqual(registry.financial_configuration.provided_inputs_are_user_supplied, true);
assert.strictEqual(registry.source.reference_values_embedded, false);
assert.ok(
  !JSON.stringify(registry).includes('median_scenario_values'),
  'The registry must not embed synthetic medians'
);
assert.ok(
  !JSON.stringify(registry).includes('rows_in_reference_slice'),
  'The registry must not embed reference-slice counts as financial values'
);
for (const category of registry.categories) {
  const finance = category.financial_configuration;
  assert.ok(finance, `${category.category_id} must have financial configuration`);
  assert.strictEqual(finance.reference_values_embedded, false);
  assert.strictEqual(finance.missing_input_policy, 'report_missing_never_impute_or_invent');
  assert.ok(
    ['required', 'optional'].includes(finance.premises_requirement),
    `${category.category_id} premises requirement must be explicit`
  );
  assert.ok(
    ['required', 'optional'].includes(finance.inventory_requirement),
    `${category.category_id} inventory requirement must be explicit`
  );
}
const online = registry.categories.find((category) => category.category_id === 'BIZ-032');
assert.strictEqual(online.financial_configuration.premises_requirement, 'optional');
assert.strictEqual(online.financial_configuration.inventory_requirement, 'required');
console.log('PASS: No synthetic medians or market assumptions are embedded.');

// 5. Category-specific input requirements
console.log('\n[5/7] Verifying category-specific input requirements...');
const knownInputs = new Set(
  Object.values(registry.input_profiles).flatMap((profile) => [
    ...profile.required_financial_inputs,
    ...profile.optional_financial_inputs,
  ])
);
for (const category of registry.categories) {
  const requirements = category.input_requirements;
  assert.ok(requirements.required_financial_inputs.length > 0, `${category.category_id} needs inputs`);
  assert.deepStrictEqual(
    requirements.required_financial_inputs.filter((field) =>
      requirements.optional_financial_inputs.includes(field)
    ),
    [],
    `${category.category_id} must not list a field as both required and optional`
  );
  for (const field of [
    ...requirements.required_financial_inputs,
    ...requirements.optional_financial_inputs,
  ]) {
    assert.ok(knownInputs.has(field), `${category.category_id} references unknown input ${field}`);
  }
  assert.strictEqual(
    category.financial_configuration.financial_profile_id,
    category.input_profile_id,
    `${category.category_id} financial profile must match its input profile`
  );
}
console.log('PASS: Every category declares required and optional financial inputs.');

// 6. Fail-closed validation rules in the registry
console.log('\n[6/7] Verifying registry validation is fail-closed...');
assert.strictEqual(registry.registry_rules.category_count, 35);
assert.strictEqual(registry.registry_rules.legacy_alias_targets_must_exist, true);
assert.strictEqual(registry.registry_rules.active_categories_must_have_unique_ids_and_names, true);
assert.strictEqual(registry.registry_rules.legacy_alias_must_not_shadow_canonical_name, true);
assert.strictEqual(registry.registry_rules.financial_reference_values_are_not_defaults, true);
for (const requiredFn of [
  'resolveCategory',
  'resolveCategoryId',
  'canonicalCategoryName',
  'isRegisteredCategory',
  'getCategoryById',
  'getParentCategory',
  'getCategoryInputProfile',
  'getCategoryFinancialConfiguration',
  'validateCategoryRegistry',
]) {
  assert.ok(loaderCode.includes(requiredFn), `Registry loader must export ${requiredFn}`);
}
assert.ok(
  loaderCode.includes("throw new Error(") &&
    loaderCode.includes('Invalid category registry'),
  'The loader must fail closed when the registry is malformed'
);
assert.ok(
  validationCode.includes("from '@/lib/categories/registry'") &&
    validationCode.includes('isRegisteredCategory(category)'),
  'Project validation must use the canonical registry'
);
assert.ok(
  !validationCode.includes('PREDEFINED_CATEGORIES.map'),
  'Project validation must not derive categories from the legacy five-item list'
);
console.log('PASS: Loader, validation rules and project validation share one registry.');

// 7. Cross-language loader exists
console.log('\n[7/7] Verifying the Python loader reads the same registry...');
const pythonLoaderPath = path.resolve('ml-service/datasets/category_registry.py');
assert.ok(fs.existsSync(pythonLoaderPath), 'Python registry loader must exist');
const pythonLoader = fs.readFileSync(pythonLoaderPath, 'utf8');
assert.ok(
  pythonLoader.includes('config') && pythonLoader.includes('punjab-categories-v1.json'),
  'Python loader must read the canonical registry path'
);
for (const requiredFn of [
  'def load_registry',
  'def validate_registry',
  'def resolve_category',
  'def get_category_financial_configuration',
]) {
  assert.ok(pythonLoader.includes(requiredFn), `Python loader must define ${requiredFn}`);
}
console.log('PASS: Next.js and the ML service read the same registry file.');

console.log('\n-----------------------------------------------------------');
console.log('ALL PHASE 2 REGISTRY TESTS PASSED');

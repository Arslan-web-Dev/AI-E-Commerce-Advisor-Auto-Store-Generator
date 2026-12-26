/**
 * Itemized financial & operational inputs (14 fields) — wizard, validation,
 * persistence and preliminary-readiness regression suite.
 *
 * Run with: node --test tests/financial-inputs-wizard.test.mjs
 *
 * Covers:
 * 1. Shared contract parity (frontend mirror === backend mirror) and the exact
 *    14 canonical field keys.
 * 2. Validation semantics: zero allowed for PKR/staff_count, area > 0, whole
 *    numbers, bounds, explicit null / blank = unavailable (never coerced to 0),
 *    invalid values rejected.
 * 3. Project field/step validation (frontend + backend) accepts optional
 *    itemized inputs, validates supplied values, and never forces unknown info.
 * 4. Preliminary readiness integration: complete inputs -> score 100 and
 *    calculated metrics; missing inputs -> 60 with unavailable metrics.
 * 5. Autosave helpers: payload/fingerprint/meaningful-data include the 14 inputs
 *    and distinguish explicit "unavailable" from untouched.
 * 6. Static wiring: wizard step 2 UI, restore, handlers, autosave payload and
 *    API POST/PATCH persistence into `metadata.financial_inputs`.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import './helpers/ts-loader.mjs';

const repoRoot = process.cwd();
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8').replace(/\r\n/g, '\n');
const urlFor = (rel) => pathToFileURL(path.join(repoRoot, rel)).href;

const EXPECTED_FINANCIAL_KEYS = [
  'security_advance_pkr',
  'fitout_setup_pkr',
  'equipment_setup_pkr',
  'opening_inventory_pkr',
  'licensing_registration_pkr',
  'working_capital_pkr',
  'monthly_rent_pkr',
  'monthly_payroll_pkr',
  'monthly_utilities_pkr',
  'monthly_other_opex_pkr',
  'monthly_sales_pkr',
  'monthly_cogs_pkr',
  'staff_count',
  'business_area_sqft',
];

const FULL_FINANCIAL_INPUTS = {
  security_advance_pkr: 200000,
  fitout_setup_pkr: 500000,
  equipment_setup_pkr: 300000,
  opening_inventory_pkr: 400000,
  licensing_registration_pkr: 50000,
  working_capital_pkr: 600000,
  monthly_rent_pkr: 100000,
  monthly_payroll_pkr: 200000,
  monthly_utilities_pkr: 30000,
  monthly_other_opex_pkr: 20000,
  monthly_sales_pkr: 1000000,
  monthly_cogs_pkr: 600000,
  staff_count: 4,
  business_area_sqft: 1000,
};

/* -------------------------------------------------------------------------- */
/* Compile the TypeScript validation + preliminary modules with tsc           */
/* -------------------------------------------------------------------------- */

const require = createRequire(import.meta.url);
const Module = require('node:module');
const originalResolveFilename = Module._resolveFilename;
let aliasCompileDir = null;
let aliasCompileRoot = null;

Module._resolveFilename = function patchedResolve(request, parent, isMain, options) {
  if (typeof request === 'string' && request.startsWith('@/') && aliasCompileDir) {
    const mapped = path.join(aliasCompileDir, aliasCompileRoot, request.slice(2));
    return originalResolveFilename.call(this, mapped, parent, isMain, options);
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

function compileTs(name, files, aliasRoot) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
  const backendTscPath = path.resolve('apps/backend/node_modules/typescript/bin/tsc');
  const tscPath = fs.existsSync(backendTscPath)
    ? backendTscPath
    : path.resolve('node_modules/typescript/bin/tsc');
  const tsconfigPath = path.join(outDir, 'tsconfig.json');
  fs.writeFileSync(
    tsconfigPath,
    JSON.stringify(
      {
        compilerOptions: {
          outDir,
          rootDir: repoRoot,
          baseUrl: repoRoot,
          paths: { '@/*': [`${aliasRoot}/*`] },
          module: 'commonjs',
          target: 'es2022',
          moduleResolution: 'node',
          esModuleInterop: true,
          resolveJsonModule: true,
          skipLibCheck: true,
        },
        files: files.map((rel) => path.join(repoRoot, rel)),
      },
      null,
      2
    )
  );
  execFileSync(process.execPath, [tscPath, '-p', tsconfigPath], { stdio: 'pipe' });
  return outDir;
}

function requireCompiled(outDir, aliasRoot, relCompiledPath) {
  aliasCompileDir = outDir;
  aliasCompileRoot = aliasRoot;
  try {
    return require(path.join(outDir, relCompiledPath));
  } finally {
    aliasCompileDir = null;
    aliasCompileRoot = null;
  }
}

const backendCompileDir = compileTs(
  'financial-inputs-backend',
  [
    'apps/backend/src/lib/finance/financial-inputs.ts',
    'apps/backend/src/lib/validation/project.ts',
    'apps/backend/src/lib/feasibility/preliminary.ts',
  ],
  'apps/backend/src'
);

const frontendCompileDir = compileTs(
  'financial-inputs-frontend',
  [
    'apps/frontend/src/lib/finance/financial-inputs.ts',
    'apps/frontend/src/lib/validation/project.ts',
  ],
  'apps/frontend/src'
);

const backendFinancial = requireCompiled(
  backendCompileDir,
  'apps/backend/src',
  'apps/backend/src/lib/finance/financial-inputs.js'
);
const backendValidation = requireCompiled(
  backendCompileDir,
  'apps/backend/src',
  'apps/backend/src/lib/validation/project.js'
);
const preliminaryModule = requireCompiled(
  backendCompileDir,
  'apps/backend/src',
  'apps/backend/src/lib/feasibility/preliminary.js'
);
const frontendFinancial = requireCompiled(
  frontendCompileDir,
  'apps/frontend/src',
  'apps/frontend/src/lib/finance/financial-inputs.js'
);
const frontendValidation = requireCompiled(
  frontendCompileDir,
  'apps/frontend/src',
  'apps/frontend/src/lib/validation/project.js'
);

// Autosave helpers run directly through Node's built-in type stripping.
const autosave = await import(urlFor('apps/frontend/src/lib/wizard/autosave.ts'));

/* -------------------------------------------------------------------------- */
/* 1. Contract & parity                                                       */
/* -------------------------------------------------------------------------- */

test('shared financial input contract defines exactly the 14 canonical fields', () => {
  assert.deepEqual([...backendFinancial.FINANCIAL_INPUT_KEYS], EXPECTED_FINANCIAL_KEYS);
  assert.deepEqual([...frontendFinancial.FINANCIAL_INPUT_KEYS], EXPECTED_FINANCIAL_KEYS);
  assert.equal(backendFinancial.FINANCIAL_INPUT_DEFINITIONS.length, 14);
  assert.equal(frontendFinancial.FINANCIAL_INPUT_DEFINITIONS.length, 14);

  for (const def of backendFinancial.FINANCIAL_INPUT_DEFINITIONS) {
    assert.ok(def.label.length > 3, `${def.key} needs a human label`);
    assert.ok(def.description.length > 20, `${def.key} needs a helpful description`);
    assert.equal(def.integer, true, `${def.key} must be a whole-number field`);
    assert.ok(def.max > def.min, `${def.key} must define a valid bound range`);
  }

  const area = backendFinancial.FINANCIAL_INPUT_DEFINITION_MAP.business_area_sqft;
  assert.equal(area.allow_zero, false, 'business_area_sqft must be > 0');
  assert.equal(area.min, 1);
  assert.equal(backendFinancial.FINANCIAL_INPUT_DEFINITION_MAP.monthly_rent_pkr.allow_zero, true);
  assert.equal(backendFinancial.FINANCIAL_INPUT_DEFINITION_MAP.staff_count.allow_zero, true);
});

test('frontend and backend financial-inputs modules are byte-identical mirrors', () => {
  const frontendSource = read('apps/frontend/src/lib/finance/financial-inputs.ts');
  const backendSource = read('apps/backend/src/lib/finance/financial-inputs.ts');
  assert.equal(
    frontendSource,
    backendSource,
    'Frontend/backend financial-inputs modules must stay identical'
  );
});

/* -------------------------------------------------------------------------- */
/* 2. Validation semantics                                                    */
/* -------------------------------------------------------------------------- */

test('blank or explicit null means unavailable and is never coerced to zero', () => {
  const result = backendFinancial.validateFinancialInputs({
    monthly_rent_pkr: null,
    monthly_payroll_pkr: '',
    monthly_utilities_pkr: '   ',
    monthly_sales_pkr: undefined,
  });
  assert.equal(result.valid, true);
  assert.deepEqual(result.value, {
    monthly_rent_pkr: null,
    monthly_payroll_pkr: null,
    monthly_utilities_pkr: null,
  });
  assert.equal(Object.prototype.hasOwnProperty.call(result.value, 'monthly_sales_pkr'), false);
  assert.equal(result.value.monthly_rent_pkr === 0, false);
});

test('valid zero values are preserved exactly (not treated as missing)', () => {
  const result = backendFinancial.validateFinancialInputs({
    monthly_rent_pkr: 0,
    staff_count: 0,
    monthly_sales_pkr: '900000',
  });
  assert.equal(result.valid, true);
  assert.deepEqual(result.value, {
    monthly_rent_pkr: 0,
    staff_count: 0,
    monthly_sales_pkr: 900000,
  });
});

test('supplied values enforce whole numbers, positivity, bounds and types', () => {
  const negative = backendFinancial.validateFinancialInputs({ monthly_rent_pkr: -1 });
  assert.equal(negative.valid, false);
  assert.match(negative.errors['financial_inputs.monthly_rent_pkr'], /cannot be negative/);

  const fractional = backendFinancial.validateFinancialInputs({ monthly_rent_pkr: 1234.5 });
  assert.equal(fractional.valid, false);
  assert.match(fractional.errors['financial_inputs.monthly_rent_pkr'], /whole number/);

  const zeroArea = backendFinancial.validateFinancialInputs({ business_area_sqft: 0 });
  assert.equal(zeroArea.valid, false);
  assert.match(zeroArea.errors['financial_inputs.business_area_sqft'], /greater than 0/);

  const notNumber = backendFinancial.validateFinancialInputs({ monthly_sales_pkr: 'abc' });
  assert.equal(notNumber.valid, false);
  assert.match(notNumber.errors['financial_inputs.monthly_sales_pkr'], /valid number/);

  const booleanValue = backendFinancial.validateFinancialInputs({ staff_count: true });
  assert.equal(booleanValue.valid, false);
  assert.match(booleanValue.errors['financial_inputs.staff_count'], /number or explicitly marked/);

  const tooLarge = backendFinancial.validateFinancialInputs({ business_area_sqft: 1_000_001 });
  assert.equal(tooLarge.valid, false);
  assert.match(tooLarge.errors['financial_inputs.business_area_sqft'], /maximum/);

  const tooManyStaff = backendFinancial.validateFinancialInputs({ staff_count: 100001 });
  assert.equal(tooManyStaff.valid, false);
  assert.ok(tooManyStaff.errors['financial_inputs.staff_count']);

  const notObject = backendFinancial.validateFinancialInputs([1, 2, 3]);
  assert.equal(notObject.valid, false);
  assert.ok(notObject.errors.financial_inputs);
});

test('complete valid payload normalizes all 14 inputs and ignores unknown keys', () => {
  const result = backendFinancial.validateFinancialInputs({
    ...FULL_FINANCIAL_INPUTS,
    gross_margin_pct: 40,
    random_key: 'x',
  });
  assert.equal(result.valid, true);
  assert.deepEqual(result.value, FULL_FINANCIAL_INPUTS);
  assert.equal('gross_margin_pct' in result.value, false, 'derived fields are not inputs');
});

test('restore + fingerprint helpers preserve unavailable vs untouched semantics', () => {
  const restored = backendFinancial.normalizeFinancialInputsFromUnknown({
    monthly_rent_pkr: '120000',
    staff_count: null,
    business_area_sqft: 'not-a-number',
    unrelated: 5,
  });
  assert.deepEqual(restored, { monthly_rent_pkr: 120000, staff_count: null });
  assert.deepEqual(backendFinancial.normalizeFinancialInputsFromUnknown('broken'), {});

  assert.equal(backendFinancial.countProvidedFinancialInputs({ monthly_rent_pkr: 0, staff_count: null }), 1);
  assert.equal(backendFinancial.hasAnyFinancialInput({ monthly_rent_pkr: null }), false);
  assert.equal(backendFinancial.hasAnyFinancialInput({ monthly_rent_pkr: 0 }), true);

  const absent = backendFinancial.financialInputsFingerprint({});
  const unavailable = backendFinancial.financialInputsFingerprint({ monthly_rent_pkr: null });
  const supplied = backendFinancial.financialInputsFingerprint({ monthly_rent_pkr: 0 });
  assert.notDeepEqual(absent, unavailable, 'explicit unavailable must differ from untouched');
  assert.notDeepEqual(unavailable, supplied, 'supplied value must differ from unavailable');
});

/* -------------------------------------------------------------------------- */
/* 3. Project validation (backend + frontend parity)                          */
/* -------------------------------------------------------------------------- */

const COMPLETE_PROJECT = {
  title: 'Multan Kirana Store',
  category: 'Grocery / General Stores',
  target_location: 'Hussain Agahi, Multan',
  region: 'Punjab',
  district: 'Multan',
  city: 'Multan',
  country: 'Pakistan',
  lat: 30.1984,
  lng: 71.4687,
  radius_km: 10,
  budget_amount: 500000,
  budget_currency: 'PKR',
  business_scale: 'small',
  business_model: 'hybrid',
  storefront_footprint: 'boutique',
  product_description: 'Neighbourhood grocery store',
};

for (const [label, validation] of [
  ['backend', backendValidation],
  ['frontend', frontendValidation],
]) {
  test(`${label} project validation accepts itemized financial inputs and rejects invalid ones`, () => {
    const valid = validation.validateProjectFields({
      ...COMPLETE_PROJECT,
      financial_inputs: { ...FULL_FINANCIAL_INPUTS, monthly_rent_pkr: null },
    });
    assert.equal(valid.valid, true, JSON.stringify(valid.errors));

    const invalid = validation.validateProjectFields({
      ...COMPLETE_PROJECT,
      financial_inputs: { monthly_rent_pkr: -50, business_area_sqft: 0 },
    });
    assert.equal(invalid.valid, false);
    assert.ok(invalid.errors['financial_inputs.monthly_rent_pkr']);
    assert.ok(invalid.errors['financial_inputs.business_area_sqft']);

    const invalidInMetadata = validation.validateProjectFields({
      ...COMPLETE_PROJECT,
      metadata: { financial_inputs: { staff_count: 2.5 } },
    });
    assert.equal(invalidInMetadata.valid, false);
    assert.ok(invalidInMetadata.errors['financial_inputs.staff_count']);

    const omitted = validation.validateProjectFields({ ...COMPLETE_PROJECT });
    assert.equal(omitted.valid, true, 'financial inputs stay optional for drafts');
  });

  test(`${label} complete project validation never forces unknown financial inputs`, () => {
    // All 14 inputs missing: submission is still allowed; readiness score reports missing inputs.
    const missing = validation.validateCompleteProject({ ...COMPLETE_PROJECT });
    assert.equal(missing.valid, true, JSON.stringify(missing.errors));

    // Explicitly marked unavailable (null) is likewise allowed and not treated as 0.
    const unavailable = validation.validateCompleteProject({
      ...COMPLETE_PROJECT,
      financial_inputs: Object.fromEntries(EXPECTED_FINANCIAL_KEYS.map((key) => [key, null])),
    });
    assert.equal(unavailable.valid, true, JSON.stringify(unavailable.errors));

    // Supplied invalid values still fail submission.
    const invalid = validation.validateCompleteProject({
      ...COMPLETE_PROJECT,
      financial_inputs: { monthly_cogs_pkr: -10 },
    });
    assert.equal(invalid.valid, false);
    assert.ok(invalid.errors['financial_inputs.monthly_cogs_pkr']);
  });
}

test('frontend and backend project validation modules stay in sync on financial inputs', () => {
  for (const rel of [
    'apps/frontend/src/lib/validation/project.ts',
    'apps/backend/src/lib/validation/project.ts',
  ]) {
    const source = read(rel);
    assert.ok(source.includes("import { validateFinancialInputs } from '@/lib/finance/financial-inputs';"));
    assert.ok(source.includes('validateFinancialInputs(rawFinancialInputs)'));
    assert.ok(source.includes('metadataObj.financial_inputs'));
  }
});

/* -------------------------------------------------------------------------- */
/* 4. Preliminary readiness integration                                       */
/* -------------------------------------------------------------------------- */

test('validated complete inputs lift preliminary readiness to 100 with calculated metrics', () => {
  const { buildPreliminaryAssessment } = preliminaryModule;
  const validated = backendFinancial.validateFinancialInputs(FULL_FINANCIAL_INPUTS);
  assert.equal(validated.valid, true);

  const full = buildPreliminaryAssessment({
    ...COMPLETE_PROJECT,
    budget_pkr: 2050000,
    metadata: { financial_inputs: validated.value },
  });
  assert.equal(full.score, 100);
  assert.equal(full.readiness_band, 'inputs_ready_for_detailed_analysis');
  assert.equal(full.score_breakdown.financial_input_availability, 40);
  for (const [name, metric] of Object.entries(full.deterministic_estimates.metrics)) {
    assert.notEqual(metric.status, 'unavailable_missing_input', `${name} must be calculated`);
  }
  assert.equal(full.financial_result.initial_investment_pkr.value, 2050000);
  assert.equal(full.financial_result.monthly_fixed_operating_cost_pkr.value, 350000);
  assert.equal(full.financial_result.gross_margin_pct.value, 40);
});

test('missing or explicitly unavailable inputs stay missing (never zero) and score 60', () => {
  const { buildPreliminaryAssessment } = preliminaryModule;
  const base = {
    ...COMPLETE_PROJECT,
    budget_pkr: 5000000,
    metadata: { financial_inputs: {} },
  };
  const missing = buildPreliminaryAssessment(base);
  assert.equal(missing.score, 60);
  assert.equal(missing.readiness_band, 'partial_inputs');

  const explicitNulls = buildPreliminaryAssessment({
    ...base,
    metadata: {
      financial_inputs: Object.fromEntries(EXPECTED_FINANCIAL_KEYS.map((key) => [key, null])),
    },
  });
  assert.equal(explicitNulls.score, 60, 'explicit null must not be coerced to zero');
  for (const [name, metric] of Object.entries(explicitNulls.deterministic_estimates.metrics)) {
    assert.equal(metric.value, null, `${name} must not be imputed from null inputs`);
  }
});

/* -------------------------------------------------------------------------- */
/* 5. Autosave helpers                                                        */
/* -------------------------------------------------------------------------- */

test('autosave payload, meaningful-data and fingerprint cover the 14 itemized inputs', () => {
  const { buildDraftPayload, computeDraftFingerprint, hasMeaningfulDraftData } = autosave;

  const form = {
    title: '',
    category: '',
    target_location: '',
    budget_amount: 0,
    financial_inputs: {
      monthly_rent_pkr: 120000,
      monthly_payroll_pkr: null,
    },
  };

  assert.equal(
    hasMeaningfulDraftData(form),
    true,
    'entering itemized financial data must be considered meaningful draft input'
  );
  assert.equal(
    hasMeaningfulDraftData({ ...form, financial_inputs: { monthly_rent_pkr: null } }),
    false,
    'an explicit-only unavailable declaration is not a supplied value'
  );

  const payload = buildDraftPayload(form, 2);
  assert.deepEqual(payload.financial_inputs, {
    monthly_rent_pkr: 120000,
    monthly_payroll_pkr: null,
  });

  const base = { title: 'Shop', category: 'Grocery / General Stores', target_location: 'Multan' };
  const noInputs = computeDraftFingerprint(base, 2);
  const withInputs = computeDraftFingerprint(
    { ...base, financial_inputs: { monthly_rent_pkr: 120000 } },
    // same step
    2
  );
  assert.notEqual(noInputs, withInputs, 'adding a financial input must mark the draft dirty');

  const changed = computeDraftFingerprint(
    { ...base, financial_inputs: { monthly_rent_pkr: 125000 } },
    2
  );
  assert.notEqual(withInputs, changed, 'editing a financial input must change the fingerprint');

  const markedUnavailable = computeDraftFingerprint(
    { ...base, financial_inputs: { monthly_rent_pkr: null } },
    2
  );
  assert.notEqual(
    noInputs,
    markedUnavailable,
    'explicitly marking a field unavailable must mark the draft dirty'
  );
});

/* -------------------------------------------------------------------------- */
/* 6. Static wiring (wizard UI, restore, routes)                              */
/* -------------------------------------------------------------------------- */

test('wizard restores, edits, autosaves and renders the itemized inputs in step 2', () => {
  const wizard = read('apps/frontend/src/components/wizard/BusinessIdeaWizard.tsx');

  assert.ok(wizard.includes("import FinancialInputsSection from '@/components/wizard/FinancialInputsSection';"));
  assert.ok(wizard.includes('normalizeFinancialInputsFromUnknown('));
  assert.ok(
    wizard.includes('financial_inputs: normalizeFinancialInputsFromUnknown('),
    'mapProjectToForm must restore metadata.financial_inputs'
  );
  assert.ok(
    wizard.includes('raw.financial_inputs !== undefined'),
    'normalizeBackupForm must restore backup financial_inputs'
  );
  assert.ok(wizard.includes('financial_inputs: {},'), 'initial wizard state must include financial_inputs');
  assert.ok(wizard.includes('const handleFinancialInputChange = (key: FinancialInputKey, rawValue: string) =>'));
  assert.ok(wizard.includes('const handleToggleFinancialUnavailable = (key: FinancialInputKey) =>'));
  assert.ok(wizard.includes('<FinancialInputsSection'));
  assert.ok(wizard.includes('values={formData.financial_inputs ?? {}}'));
  assert.ok(wizard.includes('errors={errors}'));
  assert.ok(wizard.includes('onChange={handleFinancialInputChange}'));
  assert.ok(wizard.includes('onToggleUnavailable={handleToggleFinancialUnavailable}'));
  assert.ok(
    wizard.includes('{financialInputsProvidedCount} of {FINANCIAL_INPUT_KEYS.length} provided'),
    'step 3 review must summarize provided itemized inputs'
  );
  // Never coerce blank itemized inputs to zero.
  assert.ok(
    !wizard.includes('financial_inputs[key] = Number') && !wizard.includes('financial_inputs[key] || 0'),
    'financial inputs must never be defaulted to zero'
  );
});

test('FinancialInputsSection renders descriptions, required/optional badges and unavailable control', () => {
  const section = read('apps/frontend/src/components/wizard/FinancialInputsSection.tsx');
  assert.ok(section.includes('FINANCIAL_INPUT_DEFINITIONS.filter'));
  assert.ok(section.includes('FINANCIAL_INPUT_GROUPS.map'));
  assert.ok(section.includes('getCategoryInputProfile(category.trim())'));
  assert.ok(section.includes('required_financial_inputs'));
  assert.ok(section.includes('optional_financial_inputs'));
  assert.ok(section.includes('Mark unavailable'));
  assert.ok(section.includes('Enter value'));
  assert.ok(section.includes('Stored as unavailable — not zero'));
  assert.ok(section.includes('{def.description}'));
  assert.ok(section.includes("disabled={isUnavailable}"));
  assert.ok(section.includes('value={isUnavailable ? \'\' : typeof value === \'number\' ? value : \'\'}'));
});

test('autosave module includes itemized financial inputs in meaningful-data and fingerprint', () => {
  const source = read('apps/frontend/src/lib/wizard/autosave.ts');
  assert.ok(source.includes('financialInputsFingerprint'));
  assert.ok(source.includes('hasAnyFinancialInput'));
});

test('backend POST and PATCH validate and persist metadata.financial_inputs safely', () => {
  const collection = read('apps/backend/src/app/api/projects/route.ts');
  assert.ok(collection.includes("import { validateFinancialInputs } from '@/lib/finance/financial-inputs';"));
  assert.ok(collection.includes('body.financial_inputs !== undefined'));
  assert.ok(collection.includes('metadata.financial_inputs = financialValidation.value;'));

  const item = read('apps/backend/src/app/api/projects/[id]/route.ts');
  assert.ok(item.includes("import { validateFinancialInputs } from '@/lib/finance/financial-inputs';"));
  assert.ok(item.includes('validateFinancialInputs(body.financial_inputs)'));
  assert.ok(item.includes('financial_inputs: financialValidation.value'));
  assert.ok(
    item.includes('{ ...existingMetadata, ...incomingMetadata }'),
    'metadata must merge instead of being replaced so geo snapshot survives draft saves'
  );
  assert.ok(item.includes('incomingMetadata.financial_inputs'));
  assert.ok(item.includes('nextMetadata.draft_idempotency_key = existingMetadata.draft_idempotency_key;'));
});

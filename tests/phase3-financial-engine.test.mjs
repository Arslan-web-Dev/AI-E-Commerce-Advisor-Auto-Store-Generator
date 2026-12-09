/**
 * Phase 3 regression suite: financial-engine-v1 (TypeScript runtime + parity).
 *
 * Run with: node tests/phase3-financial-engine.test.mjs
 *
 * The test compiles the authoritative TypeScript engine with the local tsc,
 * exercises hand-calculated fixtures, verifies all 35 registry categories, and
 * compares the Python mirror against the TypeScript output field-for-field.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

console.log('\n================ PHASE 3 FINANCIAL ENGINE ================');

const fixtures = JSON.parse(
  fs.readFileSync(path.resolve('tests/fixtures/phase3-financial-fixtures.json'), 'utf8')
);
const registry = JSON.parse(
  fs.readFileSync(path.resolve('config/category-registry/punjab-categories-v1.json'), 'utf8')
);
const riskRules = JSON.parse(
  fs.readFileSync(path.resolve('config/financial-risk-rules-v1.json'), 'utf8')
);

// 1. Compile the authoritative TS engine into an isolated temp directory.
console.log('\n[1/8] Compiling the authoritative TypeScript engine...');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase3-finance-'));
const backendTscPath = path.resolve('apps/backend/node_modules/typescript/bin/tsc');
const tscPath = fs.existsSync(backendTscPath)
  ? backendTscPath
  : path.resolve('node_modules/typescript/bin/tsc');
execFileSync(
  process.execPath,
  [
    tscPath,
    '--outDir',
    tmpDir,
    '--module',
    'commonjs',
    '--target',
    'es2022',
    '--moduleResolution',
    'node',
    '--esModuleInterop',
    '--resolveJsonModule',
    '--skipLibCheck',
    '--rootDir',
    '.',
    'apps/backend/src/lib/finance/engine.ts',
  ],
  { stdio: 'pipe' }
);
const require = createRequire(import.meta.url);
const { calculateFinancialFeasibility } = require(
  path.join(tmpDir, 'apps/backend/src/lib/finance/engine.js')
);
assert.equal(typeof calculateFinancialFeasibility, 'function');
console.log('PASS: TypeScript engine compiled and loaded.');

function risk(result, id) {
  return result.risk_indicators.find((item) => item.id === id);
}

function assertMetricValue(result, field, expected) {
  const metric = result[field];
  assert.ok(metric, `${field} must be present`);
  assert.equal(metric.value, expected, `${field} value`);
  assert.equal(metric.status, 'calculated', `${field} status`);
}

function applyExpected(result, expected, scenarioName) {
  const statusFieldAliases = {
    cash_runway_status: 'cash_runway_months',
    break_even_status: 'break_even_revenue_pkr',
    annualized_roi_status: 'annualized_roi_pct',
    gross_margin_status: 'gross_margin_pct',
    gross_profit_status: 'gross_profit_pkr',
    monthly_operating_profit_status: 'monthly_operating_profit_pkr',
  };
  for (const [key, value] of Object.entries(expected)) {
    if (key === 'risks' || key === 'missing_inputs') continue;
    if (key === 'category_id') {
      assert.equal(result.category.category_id, value, `${scenarioName}: category_id`);
      continue;
    }
    if (key === 'resolved_from') {
      assert.equal(result.category.resolved_from, value, `${scenarioName}: resolved_from`);
      continue;
    }
    if (key === 'calculation_status') {
      assert.equal(result.calculation_status, value, `${scenarioName}: calculation_status`);
      continue;
    }
    if (key.endsWith('_status')) {
      const field = statusFieldAliases[key] ?? key.slice(0, -'_status'.length);
      assert.equal(result[field].status, value, `${scenarioName}: ${field} status`);
      continue;
    }
    assertMetricValue(result, key, value);
  }
  if (expected.missing_inputs) {
    assert.deepEqual(
      result.missing_inputs,
      expected.missing_inputs,
      `${scenarioName}: missing_inputs`
    );
  }
  if (expected.risks) {
    for (const [id, status] of Object.entries(expected.risks)) {
      const item = risk(result, id);
      assert.ok(item, `${scenarioName}: risk indicator ${id} must exist`);
      assert.equal(item.status, status, `${scenarioName}: risk ${id}`);
    }
  }
}

// 2. Hand-calculated formula fixtures.
console.log('\n[2/8] Verifying hand-calculated formula fixtures...');
const results = {};
for (const [name, scenario] of Object.entries(fixtures)) {
  const result = calculateFinancialFeasibility(scenario.input);
  results[name] = result;
  assert.equal(result.calculation_version, 'financial-engine-v1');
  assert.equal(result.currency, 'PKR');
  applyExpected(result, scenario.expected, name);
}
console.log('PASS: Initial investment, fixed costs, profit, margin, break-even, ROI, runway, and risk fixtures match.');

// 3. Missing, invalid, and zero-denominator behavior.
console.log('\n[3/8] Verifying missing/invalid/zero-denominator behavior...');
const invalidSales = calculateFinancialFeasibility({
  ...fixtures.base_physical.input,
  monthly_sales_pkr: -1,
});
assert.ok(invalidSales.invalid_inputs.includes('monthly_sales_pkr'));
assert.equal(invalidSales.calculation_status, 'incomplete');
assert.equal(invalidSales.gross_profit_pkr.status, 'unavailable_invalid_input');

const unknownCategory = calculateFinancialFeasibility({
  ...fixtures.base_physical.input,
  category_id: 'BIZ-999',
  business_category: 'Unknown category',
});
assert.ok(unknownCategory.invalid_inputs.includes('business_category/category_id'));
assert.equal(unknownCategory.calculation_status, 'incomplete');
assert.equal(unknownCategory.category.category_id, 'BIZ-999');

const missingAll = calculateFinancialFeasibility({});
assert.equal(missingAll.calculation_status, 'incomplete');
assert.ok(missingAll.missing_inputs.length > 0);
assert.equal(missingAll.initial_investment_pkr.status, 'unavailable_missing_input');
assert.equal(missingAll.gross_margin_pct.status, 'unavailable_missing_input');
console.log('PASS: Invalid, missing, and unresolved-category inputs are explicit and fail closed.');

// 4. All 35 registered categories are supported by the same engine.
console.log('\n[4/8] Verifying all 35 registered categories...');
const allFields = {
  business_area_sqft: 1000,
  security_advance_pkr: 200000,
  fitout_setup_pkr: 500000,
  equipment_setup_pkr: 300000,
  opening_inventory_pkr: 400000,
  licensing_registration_pkr: 50000,
  working_capital_pkr: 600000,
  monthly_rent_pkr: 100000,
  staff_count: 4,
  monthly_payroll_pkr: 200000,
  monthly_utilities_pkr: 30000,
  monthly_other_opex_pkr: 20000,
  monthly_sales_pkr: 1000000,
  monthly_cogs_pkr: 600000,
  input_source: 'user_supplied',
  evidence_class: 'user_declared',
  verification_status: 'unverified',
  estimate_status: 'estimate',
};
assert.equal(registry.categories.length, 35);
for (const category of registry.categories) {
  const result = calculateFinancialFeasibility({
    category_id: category.category_id,
    ...allFields,
  });
  assert.equal(result.category.category_id, category.category_id);
  assert.equal(result.category.display_name, category.display_name);
  assert.equal(result.calculation_status, 'complete', `${category.category_id} must calculate`);
  assert.deepEqual(result.missing_inputs, [], `${category.category_id} must have no missing inputs`);
}
console.log('PASS: All 35 categories resolve and calculate with explicit inputs.');

// 5. Optional category inputs are not reported as missing.
console.log('\n[5/8] Verifying category-optional inputs (online store premises)...');
const online = results.online_optional_premises;
assert.equal(online.category.category_id, 'BIZ-032');
assert.equal(online.initial_investment_pkr.value, 1350000);
assert.deepEqual(online.missing_inputs, []);
assert.ok(
  online.assumptions.some((line) => line.includes('Category-optional')),
  'Omitted optional components must be disclosed in assumptions'
);
console.log('PASS: Optional premises/inventory fields follow the registry, not a blanket required list.');

// 6. Provenance and risk-rule versioning.
console.log('\n[6/8] Verifying provenance and provisional risk metadata...');
assert.equal(results.verified_provenance.provenance.evidence_class, 'verified');
assert.equal(risk(results.verified_provenance, 'unverified_assumptions').status, 'not_triggered');
assert.equal(risk(results.base_physical, 'unverified_assumptions').status, 'triggered');
for (const result of Object.values(results)) {
  for (const item of result.risk_indicators) {
    assert.equal(item.rule_version, riskRules.version);
    assert.equal(item.provisional, true);
  }
  assert.ok(result.assumptions.length > 0);
  assert.ok(result.provenance.input_source);
}
console.log('PASS: Provenance and provisional risk metadata are explicit and versioned.');

// 7. Existing route/API compatibility is unchanged.
console.log('\n[7/8] Verifying no duplicate financial API was introduced...');
const feasibilityRoute = fs.readFileSync(
  path.resolve('apps/backend/src/app/api/projects/[id]/feasibility/route.ts'),
  'utf8'
);
assert.ok(feasibilityRoute.includes('processFeasibility'));
assert.ok(feasibilityRoute.includes('project_feasibility_runs'));
assert.ok(!feasibilityRoute.includes('calculateFinancialFeasibility'));
const financeFiles = fs.readdirSync(path.resolve('apps/backend/src/lib/finance'));
assert.ok(financeFiles.includes('engine.ts'));
assert.ok(financeFiles.includes('types.ts'));
assert.ok(!fs.existsSync(path.resolve('apps/backend/src/app/api/finance')));
console.log('PASS: Existing feasibility route/auth contract is preserved; no duplicate endpoint.');

// 8. Python mirror parity.
console.log('\n[8/8] Verifying Python ↔ TypeScript parity on every fixture...');
const pythonCandidates = [
  path.resolve('.venv/Scripts/python.exe'),
  path.resolve('.venv/bin/python'),
  'python',
  'python3',
];
let python = null;
for (const candidate of pythonCandidates) {
  try {
    if (candidate.includes(path.sep) || candidate.includes('/')) {
      if (!fs.existsSync(candidate)) continue;
    }
    execFileSync(candidate, ['--version'], { stdio: 'pipe' });
    python = candidate;
    break;
  } catch {
    // Try the next candidate.
  }
}
assert.ok(python, 'A Python interpreter is required for the parity test');
const parityScript = [
  'import json, sys',
  "sys.path.insert(0, 'ml-service')",
  'from finance.engine import calculate_financial_feasibility',
  'data = json.load(sys.stdin)',
  "print(json.dumps({name: calculate_financial_feasibility(scenario['input']) for name, scenario in data.items()}, sort_keys=True))",
].join('\n');
const pythonOutput = JSON.parse(
  execFileSync(python, ['-c', parityScript], {
    cwd: process.cwd(),
    input: JSON.stringify(fixtures),
    encoding: 'utf8',
  })
);
for (const name of Object.keys(fixtures)) {
  assert.deepEqual(
    pythonOutput[name],
    JSON.parse(JSON.stringify(results[name])),
    `Python/TypeScript parity mismatch for ${name}`
  );
}
console.log('PASS: Python and TypeScript produce identical results for every fixture.');

console.log('\nPhase 3 financial engine checks complete.');

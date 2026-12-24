/**
 * Phase B1 — Preliminary Feasibility Assessment & Confirmation Gate (BR-04).
 *
 * Run with: node tests/phase-b1-preliminary.test.mjs
 *
 * Part 1 compiles the authoritative TypeScript preliminary service (with the
 * shared financial engine and category registry) and exercises it at runtime.
 * Part 2 asserts the static guard rails: database migration, API routes,
 * lifecycle reset, collection gate and UI wiring.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

console.log('\n================ PHASE B1 PRELIMINARY ASSESSMENT ================');

const repoRoot = process.cwd();
const read = (rel) => fs.readFileSync(path.resolve(rel), 'utf8');

// ---------------------------------------------------------------------------
// 1. Compile the preliminary service + shared engine into an isolated temp dir.
// ---------------------------------------------------------------------------
console.log('\n[1/9] Compiling the preliminary assessment service...');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase-b1-preliminary-'));
const backendTscPath = path.resolve('apps/backend/node_modules/typescript/bin/tsc');
const tscPath = fs.existsSync(backendTscPath)
  ? backendTscPath
  : path.resolve('node_modules/typescript/bin/tsc');

const tsconfigPath = path.join(tmpDir, 'tsconfig.json');
fs.writeFileSync(
  tsconfigPath,
  JSON.stringify(
    {
      compilerOptions: {
        outDir: tmpDir,
        rootDir: repoRoot,
        baseUrl: repoRoot,
        paths: { '@/*': ['apps/backend/src/*'] },
        module: 'commonjs',
        target: 'es2022',
        moduleResolution: 'node',
        esModuleInterop: true,
        resolveJsonModule: true,
        skipLibCheck: true,
      },
      files: [path.join(repoRoot, 'apps/backend/src/lib/feasibility/preliminary.ts')],
    },
    null,
    2
  )
);

execFileSync(process.execPath, [tscPath, '-p', tsconfigPath], { stdio: 'pipe' });

const require = createRequire(import.meta.url);
const Module = require('node:module');
const originalResolveFilename = Module._resolveFilename;
Module._resolveFilename = function patchedResolve(request, parent, isMain, options) {
  if (typeof request === 'string' && request.startsWith('@/')) {
    const mapped = path.join(tmpDir, 'apps/backend/src', request.slice(2));
    return originalResolveFilename.call(this, mapped, parent, isMain, options);
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

const preliminaryModule = require(
  path.join(tmpDir, 'apps/backend/src/lib/feasibility/preliminary.js')
);
const {
  buildPreliminaryAssessment,
  extractFinancialInputs,
  isCategoryConfirmationMatch,
  PRELIMINARY_ASSESSMENT_VERSION,
  PRELIMINARY_SCORE_KIND,
  PRELIMINARY_LABEL,
  PRELIMINARY_LIMITATIONS,
} = preliminaryModule;

assert.equal(typeof buildPreliminaryAssessment, 'function');
assert.equal(PRELIMINARY_ASSESSMENT_VERSION, 'preliminary-v1');
assert.equal(PRELIMINARY_SCORE_KIND, 'preliminary_input_readiness');
assert.equal(PRELIMINARY_LABEL, 'PRELIMINARY');
assert.ok(PRELIMINARY_LIMITATIONS.length >= 4);
console.log('PASS: Preliminary service compiled and loaded.');

// ---------------------------------------------------------------------------
// 2. Preliminary assessment honesty: no market data, no ML, explicit missing.
// ---------------------------------------------------------------------------
console.log('\n[2/9] Verifying preliminary outputs are labelled and evidence-honest...');
const minimalProject = {
  title: 'Gulberg Cafe',
  category: 'Restaurants / Cafes',
  target_location: 'Gulberg',
  city: 'Lahore',
  district: 'Lahore',
  region: 'Punjab',
  country: 'Pakistan',
  lat: 31.5204,
  lng: 74.3587,
  radius_km: 10,
  budget_pkr: 1500000,
  business_model: 'physical',
  product_description: 'Coffee shop and bakery',
};

const minimal = buildPreliminaryAssessment(minimalProject);
assert.equal(minimal.stage, 'preliminary');
assert.equal(minimal.label, 'PRELIMINARY');
assert.equal(minimal.assessment_version, 'preliminary-v1');
assert.equal(minimal.score_kind, 'preliminary_input_readiness');
assert.ok(minimal.score >= 0 && minimal.score <= 100, 'score must be within 0..100');
assert.equal(minimal.score_breakdown.category_resolved, 20);
assert.equal(minimal.score_breakdown.location_complete, 20);
assert.equal(minimal.score_breakdown.budget_declared, 20);
assert.equal(
  minimal.score_breakdown.financial_input_availability,
  0,
  'No financial inputs supplied must not produce fabricated availability'
);
assert.equal(minimal.score, 60);
assert.equal(minimal.readiness_band, 'partial_inputs');

assert.ok(minimal.verified_information.length > 0);
assert.ok(
  minimal.verified_information.some((line) => line.includes('category registry')),
  'Resolved category must be reported as verified input'
);
assert.ok(
  minimal.missing_information.some((line) => line.includes('Market evidence')),
  'Missing market evidence must be disclosed'
);
assert.ok(
  minimal.missing_information.some((line) => line.toLowerCase().includes('financial input missing')),
  'Missing financial inputs must be disclosed'
);
assert.ok(minimal.user_assumptions.length >= 2);
assert.ok(
  minimal.limitations.some((line) => line.includes('PRELIMINARY ONLY')),
  'Limitations must state the stage is preliminary only'
);
assert.ok(
  minimal.limitations.some((line) => line.includes('ML')),
  'Limitations must state ML is not used'
);
assert.ok(
  minimal.recommendations.some((line) => line.includes('PRELIMINARY assessment')),
  'Recommendations must point to explicit confirmation'
);

const stageRisk = minimal.preliminary_risks.find((risk) => risk.id === 'market_evidence_not_collected');
assert.ok(stageRisk, 'Stage disclosure risk indicator must exist');
assert.equal(stageRisk.status, 'unavailable');
assert.equal(stageRisk.provisional, true);
assert.equal(stageRisk.rule_version, 'preliminary-v1');

assert.equal(minimal.provenance.stage, 'preliminary');
assert.equal(minimal.provenance.market_data_used, false);
assert.equal(minimal.provenance.ml_used, false);
assert.equal(minimal.provenance.input_origin, 'user_declared_project_inputs');
assert.equal(minimal.provenance.generated_from, 'projects');
assert.equal(minimal.financial_result.currency, 'PKR');
assert.equal(minimal.financial_result.calculation_version, 'financial-engine-v1');

for (const [name, metric] of Object.entries(minimal.deterministic_estimates.metrics)) {
  assert.equal(metric.value, null, `${name} must not be imputed`);
  assert.notEqual(metric.status, 'calculated', `${name} must not be calculated without inputs`);
}
console.log('PASS: Preliminary output exposes verified/missing/assumptions/risks/limitations/recommendations.');

// ---------------------------------------------------------------------------
// 3. Deterministic financial estimates reuse the authoritative engine.
// ---------------------------------------------------------------------------
console.log('\n[3/9] Verifying deterministic estimate reuse of the financial engine...');
const financialInputs = {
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
};

const full = buildPreliminaryAssessment({
  ...minimalProject,
  category: 'Grocery / General Stores',
  budget_amount: 2050000,
  budget_currency: 'PKR',
  metadata: { financial_inputs: financialInputs },
});

assert.equal(full.category_id, 'BIZ-001');
assert.equal(full.financial_result.calculation_status, 'complete');
assert.equal(full.financial_result.initial_investment_pkr.value, 2050000);
assert.equal(full.financial_result.monthly_fixed_operating_cost_pkr.value, 350000);
assert.equal(full.financial_result.gross_profit_pkr.value, 400000);
assert.equal(full.financial_result.gross_margin_pct.value, 40);
assert.equal(full.financial_result.monthly_operating_profit_pkr.value, 50000);
assert.equal(full.financial_result.break_even_revenue_pkr.value, 875000);
assert.equal(full.financial_result.annualized_roi_pct.value, 29.27);
assert.equal(
  full.deterministic_estimates.metrics.initial_investment_pkr.value,
  2050000,
  'Deterministic estimates must mirror the authoritative engine'
);
assert.equal(full.score_breakdown.financial_input_availability, 40);
assert.equal(full.score, 100);
assert.equal(full.readiness_band, 'inputs_ready_for_detailed_analysis');
assert.equal(
  full.financial_result.provenance.input_source,
  'user_supplied',
  'Preliminary inputs must retain user-declared provenance'
);
assert.equal(full.financial_result.provenance.evidence_class, 'user_declared');
assert.equal(full.financial_result.provenance.verification_status, 'unverified');
console.log('PASS: Preliminary estimates reuse financial-engine-v1 without imputation.');

// ---------------------------------------------------------------------------
// 4. Empty project and extraction helpers.
// ---------------------------------------------------------------------------
console.log('\n[4/9] Verifying empty-project handling and helper functions...');
const empty = buildPreliminaryAssessment({});
assert.equal(empty.score, 0);
assert.equal(empty.readiness_band, 'insufficient_inputs');
assert.equal(empty.category_id, null);
for (const fragment of ['category', 'locality', 'city', 'coordinates', 'radius', 'budget', 'description']) {
  assert.ok(
    empty.missing_information.some((line) => line.toLowerCase().includes(fragment)),
    `Empty project must report missing ${fragment}`
  );
}

const extracted = extractFinancialInputs({
  financial_inputs: {
    monthly_sales_pkr: '500000',
    monthly_cogs_pkr: 100,
    unknown_field: 999,
    monthly_rent_pkr: 'not-a-number',
  },
});
assert.deepEqual(extracted, { monthly_sales_pkr: 500000, monthly_cogs_pkr: 100 });

assert.equal(isCategoryConfirmationMatch('Restaurants / Cafes', 'Restaurants / Cafes'), true);
assert.equal(isCategoryConfirmationMatch('Restaurants / Cafes', '  restaurants / cafes '), true);
assert.equal(isCategoryConfirmationMatch('Restaurants / Cafes', 'Grocery / General Stores'), false);
assert.equal(isCategoryConfirmationMatch('', ''), false);
assert.equal(isCategoryConfirmationMatch(null, 'x'), false);
console.log('PASS: Empty projects fail closed; extraction only keeps whitelisted numeric inputs.');

// ---------------------------------------------------------------------------
// 5. Migration: lifecycle value, table, RLS, hardened submit + confirm RPCs.
// ---------------------------------------------------------------------------
console.log('\n[5/9] Verifying migration schema and DB-side confirmation gate...');
const migration = read('supabase/migrations/20261222000000_phase_b1_preliminary_assessment.sql');
const mustInclude = (source, needle, message) =>
  assert.ok(source.includes(needle), message || `Expected to find: ${needle}`);

mustInclude(migration, "add value if not exists 'preliminary_ready'", 'Enum must add preliminary_ready');
mustInclude(migration, 'create table if not exists public.preliminary_assessments');
mustInclude(migration, 'alter table public.preliminary_assessments enable row level security');
mustInclude(migration, 'force row level security');
mustInclude(migration, 'preliminary_assessments_owner_select');
mustInclude(migration, 'preliminary_assessments_owner_insert');
mustInclude(migration, 'preliminary_assessment_id uuid');
mustInclude(migration, 'references public.preliminary_assessments(id)');
mustInclude(migration, 'preliminary_confirmed_at timestamptz');
mustInclude(migration, 'preliminary_confirmed_by uuid');
mustInclude(migration, 'preliminary_confirmed_category text');
mustInclude(migration, 'create or replace function public.submit_project_for_feasibility');
mustInclude(migration, 'create or replace function public.confirm_project_for_feasibility');
mustInclude(migration, "preliminary_ready'");
mustInclude(migration, 'preliminary_confirmed_at is null');
mustInclude(migration, 'preliminary_confirmed_category');
mustInclude(
  migration,
  'Explicit confirmation of the preliminary assessment and business category is required'
);
mustInclude(migration, 'security definer');
mustInclude(migration, 'revoke all on function public.confirm_project_for_feasibility(uuid, text) from public');
mustInclude(migration, 'revoke all on function public.confirm_project_for_feasibility(uuid, text) from anon');
mustInclude(migration, 'grant execute on function public.confirm_project_for_feasibility(uuid, text) to authenticated');
assert.ok(
  !/p_user_id\s+uuid/.test(migration),
  'Caller-trusted p_user_id parameters must not be introduced'
);
assert.ok(
  migration.includes("status::text in ('draft', 'preliminary_ready')") ||
    migration.includes("status::text in ('draft','preliminary_ready')"),
  'Owner PATCH policy must allow editing draft or preliminary_ready only'
);
assert.ok(
  !/drop table/i.test(migration) && !/delete from/i.test(migration),
  'B1 migration must be forward-only and non-destructive'
);
console.log('PASS: Migration adds preliminary_ready, immutable assessments, RLS and DB-enforced gate.');

// ---------------------------------------------------------------------------
// 6. API routes: submit builds preliminary only; confirm starts aggregation.
// ---------------------------------------------------------------------------
console.log('\n[6/9] Verifying submit / confirm / preliminary API separation...');
const submitSrc = read('apps/backend/src/app/api/projects/[id]/submit/route.ts');
const confirmSrc = read('apps/backend/src/app/api/projects/[id]/confirm/route.ts');
const preliminaryRouteSrc = read('apps/backend/src/app/api/projects/[id]/preliminary/route.ts');

mustInclude(submitSrc, 'buildPreliminaryAssessment', 'Submit must build a preliminary assessment');
mustInclude(submitSrc, "from('preliminary_assessments')", 'Submit must persist the assessment');
mustInclude(submitSrc, "'preliminary_ready'", 'Submit must move the project to preliminary_ready');
mustInclude(submitSrc, 'collection_started: false');
mustInclude(submitSrc, 'already_preliminary: true');
mustInclude(submitSrc, 'already_submitted: true');
assert.ok(!submitSrc.includes('runDataCollection'), 'Submit must not start Smart Data Aggregation');
assert.ok(
  !submitSrc.includes('submit_project_for_feasibility'),
  'Submit must not call the detailed submission RPC before confirmation'
);
assert.ok(!submitSrc.includes('feasibility_reports'), 'Submit must not create feasibility reports');

mustInclude(confirmSrc, 'body.confirmed !== true', 'Confirm must require explicit confirmed === true');
mustInclude(confirmSrc, 'isCategoryConfirmationMatch', 'Confirm must validate the category');
mustInclude(confirmSrc, 'confirm_project_for_feasibility');
mustInclude(confirmSrc, 'p_confirmed_category: confirmedCategory');
mustInclude(confirmSrc, 'runDataCollection', 'Confirm must hand off to Module 3');
mustInclude(confirmSrc, 'rpcData.already_submitted', 'Confirm must avoid duplicate collection runs');
assert.ok(!confirmSrc.includes('p_user_id'), 'Confirm must never accept a caller-supplied user id');

mustInclude(preliminaryRouteSrc, 'requireProjectAccess', 'Preliminary GET must enforce project access');
mustInclude(preliminaryRouteSrc, "from('preliminary_assessments')");
mustInclude(preliminaryRouteSrc, 'preliminary_confirmed_category');

const patchSrc = read('apps/backend/src/app/api/projects/[id]/route.ts');
mustInclude(patchSrc, "existingProject.status === 'preliminary_ready'");
mustInclude(patchSrc, "updates.status = 'draft'");
mustInclude(patchSrc, 'updates.preliminary_assessment_id = null');
mustInclude(patchSrc, 'updates.preliminary_confirmed_at = null');

const collectionHelpersSrc = read('apps/backend/src/lib/data-collection/collection-helpers.ts');
mustInclude(
  collectionHelpersSrc,
  "project.status === 'draft' || project.status === 'preliminary_ready'",
  'Aggregation helper must reject draft and preliminary_ready projects'
);
mustInclude(collectionHelpersSrc, 'must be confirmed and submitted');
console.log('PASS: Submit produces preliminary only; confirm gates the Module 3 handoff.');

// ---------------------------------------------------------------------------
// 7. Preliminary service isolation: no market data, no ML, no orchestration.
// ---------------------------------------------------------------------------
console.log('\n[7/9] Verifying the preliminary service is pure and has no ML/market imports...');
const preliminarySrc = read('apps/backend/src/lib/feasibility/preliminary.ts');
for (const forbidden of ['ml-client', 'orchestrator', 'data-collection', 'providers/', 'gateway']) {
  assert.ok(
    !preliminarySrc.includes(forbidden),
    `Preliminary service must not depend on ${forbidden}`
  );
}
mustInclude(preliminarySrc, 'calculateFinancialFeasibility', 'Must reuse the shared engine');
mustInclude(preliminarySrc, 'market_data_used: false');
mustInclude(preliminarySrc, 'ml_used: false');
console.log('PASS: Preliminary stage is deterministic and independent of market/ML providers.');

// ---------------------------------------------------------------------------
// 8. Frontend lifecycle wiring (wizard -> preliminary -> confirm).
// ---------------------------------------------------------------------------
console.log('\n[8/9] Verifying frontend preliminary/confirmation wiring...');
const panelSrc = read('apps/frontend/src/components/feasibility/PreliminaryAssessmentPanel.tsx');
mustInclude(panelSrc, 'data-testid="preliminary-assessment-panel"');
mustInclude(panelSrc, 'data-testid="preliminary-label"');
mustInclude(panelSrc, 'data-testid="preliminary-score"');
mustInclude(panelSrc, 'testId="preliminary-verified"');
mustInclude(panelSrc, 'testId="preliminary-missing"');
mustInclude(panelSrc, 'testId="preliminary-assumptions"');
mustInclude(panelSrc, 'testId="preliminary-limitations"');
mustInclude(panelSrc, 'testId="preliminary-recommendations"');
mustInclude(panelSrc, 'data-testid="preliminary-deterministic-estimates"');
mustInclude(panelSrc, 'data-testid="preliminary-risks"');
mustInclude(panelSrc, 'data-testid="preliminary-confirm-checkbox"');
mustInclude(panelSrc, 'data-testid="preliminary-confirm-button"');
mustInclude(panelSrc, 'data-testid="preliminary-confirmed-badge"');
mustInclude(panelSrc, '/confirm');
mustInclude(panelSrc, 'confirmed: true');
mustInclude(panelSrc, 'confirmed_category: project.category');
mustInclude(panelSrc, 'Not a market-validated feasibility score');

const feasibilityPageSrc = read('apps/frontend/src/app/projects/[id]/feasibility/page.tsx');
mustInclude(feasibilityPageSrc, 'PreliminaryAssessmentPanel');
mustInclude(feasibilityPageSrc, '/preliminary');
mustInclude(feasibilityPageSrc, 'setPreliminary');

const wizardSrc = read('apps/frontend/src/components/wizard/BusinessIdeaWizard.tsx');
mustInclude(wizardSrc, '/feasibility`', 'Wizard must redirect to the preliminary review page');
mustInclude(wizardSrc, 'Generate Preliminary Assessment');
mustInclude(wizardSrc, "p.status !== 'preliminary_ready'", 'Wizard restore must allow preliminary_ready drafts');

const projectsListSrc = read('apps/frontend/src/app/projects/page.tsx');
mustInclude(projectsListSrc, "status === 'preliminary_ready'");
mustInclude(projectsListSrc, 'Review Preliminary');

const projectDetailSrc = read('apps/frontend/src/app/projects/[id]/page.tsx');
mustInclude(projectDetailSrc, "status === 'preliminary_ready'");
mustInclude(projectDetailSrc, 'Review &amp; Confirm Preliminary');

const frontendTypesSrc = read('apps/frontend/src/types/project.ts');
mustInclude(frontendTypesSrc, "'preliminary_ready'");
mustInclude(frontendTypesSrc, 'preliminary_assessment_id');
const backendTypesSrc = read('apps/backend/src/types/project.ts');
mustInclude(backendTypesSrc, "'preliminary_ready'");
console.log('PASS: Wizard, feasibility panel and project views implement the confirmation gate.');

// ---------------------------------------------------------------------------
// 9. Regression guard: prior sufficiency and honesty checks remain intact.
// ---------------------------------------------------------------------------
console.log('\n[9/9] Verifying prior submission validation invariants remain...');
mustInclude(submitSrc, 'PAKISTAN_BOUNDS.minLat');
mustInclude(submitSrc, 'validateCompleteProject');
mustInclude(submitSrc, '10_000');
mustInclude(submitSrc, '50_000_000');
assert.ok(
  !submitSrc.includes("from('feasibility_reports')"),
  'Preliminary submit must not write feasibility_reports'
);
console.log('PASS: Existing project validation invariants preserved.');

console.log('\n----------------------------------------------------');
console.log('PHASE B1 PRELIMINARY ASSESSMENT TESTS: ALL PASSED');
console.log('----------------------------------------------------\n');

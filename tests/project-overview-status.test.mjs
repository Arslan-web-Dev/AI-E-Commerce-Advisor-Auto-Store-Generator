/**
 * Part 11 — Project Overview workflow status panel verification.
 *
 * Run: node --test tests/project-overview-status.test.mjs
 *
 * Static verification that the Project Overview page renders the workflow
 * status / next-recommended-action panel (wired to existing protected APIs)
 * and keeps existing overview flows intact. No live DB or network access.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const stripCr = (value) => value.split(String.fromCharCode(13)).join('');
const exists = (rel) => fs.existsSync(path.join(root, rel));
const assertIncludes = (haystack, needle, message) =>
  assert.ok(stripCr(haystack).includes(stripCr(needle)), message ?? `expected to include: ${needle}`);

const PAGE = 'apps/frontend/src/app/projects/[id]/page.tsx';
const PANEL = 'apps/frontend/src/components/projects/ProjectWorkflowStatusPanel.tsx';

test('project overview page renders ProjectWorkflowStatusPanel', () => {
  const page = read(PAGE);
  assertIncludes(page, "import ProjectWorkflowStatusPanel from '@/components/projects/ProjectWorkflowStatusPanel';");
  assertIncludes(page, '<ProjectWorkflowStatusPanel project={project} />');
});

test('existing project overview flows and assertions are preserved', () => {
  const page = read(PAGE);
  assertIncludes(page, "status === 'preliminary_ready'");
  assertIncludes(page, 'Review &amp; Confirm Preliminary');
  assertIncludes(page, '/projects/${project.id}/attempts');
  assertIncludes(page, 'Attempt History');
  assertIncludes(page, 'MarketDataPanel');
  assertIncludes(page, 'FeatureQualityPanel');
});

test('panel covers all required Part 11 overview sections', () => {
  const panel = read(PANEL);
  for (const label of [
    'Project Workflow Status',
    'Preliminary Readiness',
    'Financial Inputs',
    'Module 3 · Data Collection',
    'Module 4 · Feature Engineering',
    'Module 5 · Feasibility',
    'AI Advisory',
    'Recent Feasibility Attempts &amp; Reports',
    'Next Recommended Action',
  ]) {
    assertIncludes(panel, label, `panel must include section label: ${label}`);
  }
});

test('panel loads real stored state from ownership-protected project APIs', () => {
  const panel = read(PANEL);
  for (const endpoint of [
    '/api/projects/${project.id}/preliminary',
    '/api/projects/${project.id}/feasibility',
    '/api/projects/${project.id}/features',
    '/api/projects/${project.id}/advisory',
    '/api/projects/${project.id}/attempts',
  ]) {
    assertIncludes(panel, endpoint, `panel must fetch ${endpoint}`);
  }
  assertIncludes(panel, 'Promise.all([');
  assertIncludes(panel, 'apiFetch(');
  assert.equal(/\bfetch\(/.test(panel), false, 'panel must use apiFetch (auth-aware client), not raw fetch');
});

test('panel backend routes exist for every endpoint it reads', () => {
  for (const seg of ['preliminary', 'feasibility', 'features', 'advisory', 'attempts']) {
    assert.ok(
      exists(`apps/backend/src/app/api/projects/[id]/${seg}/route.ts`),
      `missing route for ${seg}`,
    );
  }
});

test('panel keeps preliminary readiness distinct from market-validated feasibility', () => {
  const panel = read(PANEL);
  assertIncludes(panel, 'not a market-validated feasibility score');
  assertIncludes(panel, 'Provisional MCDA');
  assertIncludes(panel, 'planning index');
  assertIncludes(panel, 'not production ML or a calibrated probability');
  assertIncludes(panel, 'never converted to zero');
});

test('panel reports unavailable stages honestly instead of fabricating state', () => {
  const panel = read(PANEL);
  assertIncludes(panel, 'No preliminary assessment is stored yet.');
  assertIncludes(panel, 'No feasibility run is stored yet.');
  assertIncludes(panel, 'No engineered feature record is stored for this project.');
  assertIncludes(panel, 'No advisory report is stored yet.');
  assertIncludes(panel, 'No feasibility attempts are stored for this project.');
  assertIncludes(panel, 'not stored (older report)');
});

test('panel next-action routing covers wizard, preliminary, collection, processing, feasibility and advisory', () => {
  const panel = read(PANEL);
  for (const href of [
    '`/wizard/${project.id}`',
    '`/projects/${project.id}/feasibility`',
    '`/projects/${project.id}`',
    '`/projects/${project.id}/advisory`',
    '`/projects/${project.id}/attempts`',
  ]) {
    assertIncludes(panel, href, `next action must be able to link to ${href}`);
  }
  assertIncludes(panel, 'Complete the business idea wizard');
  assertIncludes(panel, 'Review and confirm the preliminary assessment');
  assertIncludes(panel, 'Run Smart Data Collection');
  assertIncludes(panel, 'Process collected data into features');
  assertIncludes(panel, 'Calculate the preliminary feasibility score');
  assertIncludes(panel, 'Generate the AI advisory report');
  assertIncludes(panel, 'Regenerate advisory for specialist analysis');
});

test('panel uses the shared 14-input financial normalization helpers', () => {
  const panel = read(PANEL);
  assertIncludes(panel, "from '@/lib/finance/financial-inputs'");
  assertIncludes(panel, 'normalizeFinancialInputsFromUnknown(project.metadata?.financial_inputs)');
  assertIncludes(panel, 'countProvidedFinancialInputs(financialInputs)');
  assertIncludes(panel, 'explicitUnavailableKeys');
  assertIncludes(panel, 'notSuppliedKeys');
});

test('panel contains no forbidden interactive or secret patterns', () => {
  const panel = stripCr(read(PANEL));
  assert.equal(panel.includes('window.prompt'), false);
  assert.equal(panel.includes('prompt('), false);
  assert.equal(panel.includes('window.alert'), false);
  assert.equal(panel.includes('OPENAI_API_KEY'), false);
  assert.equal(panel.includes('SUPABASE_SERVICE_ROLE_KEY'), false);
});

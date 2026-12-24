/**
 * Phase B5 / D-05 — Module 8 reports, attempt history, dashboard + admin inspection.
 *
 * Run: node --test tests/phase-b5-reports-dashboard.test.mjs
 *
 * Exercises the real TypeScript report/export and dashboard aggregation libraries
 * through the shared ts-loader, then performs static checks on the B5 routes and
 * frontend pages. No live database, provider call or deployment is performed.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import './helpers/ts-loader.mjs';

const {
  REPORT_EXPORT_VERSION,
  REPORT_KINDS,
  REPORT_EXPORT_FORMATS,
  ALLOWED_DETAILED_SCORING_MODES,
  PRELIMINARY_REPORT_LABEL,
  DETAILED_REPORT_LABEL,
  PRELIMINARY_REPORT_DISCLAIMER,
  SUPERVISED_EXPORT_BLOCK_MESSAGE,
  MISSING_DATA_DISCLOSURE,
  FRESHNESS_DISCLOSURE,
  normalizeReportKind,
  normalizeReportFormat,
  getReportContentType,
  getReportFileExtension,
  getReportDisposition,
  sanitizeReportFilenameSegment,
  buildReportFilename,
  isAllowedDetailedScoringMode,
  buildReportDisclosures,
  buildPreliminaryReportDocument,
  buildDetailedReportDocument,
  flattenReportDocument,
  renderReportCsv,
  escapeReportHtml,
  renderReportPrintHtml,
  serializeReportDocument,
} = await import('../apps/backend/src/lib/reports/feasibility-reports.ts');

const { DASHBOARD_METRICS_VERSION, buildDashboardMetrics, buildAdminInspection } = await import(
  '../apps/backend/src/lib/reports/dashboard.ts'
);

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const stripCr = (value) => value.split(String.fromCharCode(13)).join('');
const assertIncludes = (haystack, needle, message) =>
  assert.ok(stripCr(haystack).includes(stripCr(needle)), message);
const assertMatches = (value, regex, message) => assert.ok(regex.test(value), message);

// ---------------------------------------------------------------------------
// Fixtures.
// ---------------------------------------------------------------------------

const NOW = '2026-12-22T12:00:00.000Z';

const project = {
  id: 'project-1',
  owner_id: 'owner-1',
  title: 'Gulberg Cafe',
  category: 'Restaurants / Cafes',
  custom_category: 'Specialty Coffee',
  target_location: 'Gulberg III',
  city: 'Lahore',
  district: 'Lahore',
  region: 'Punjab',
  country: 'Pakistan',
  status: 'completed',
  budget_amount: 1500000,
  budget_currency: 'PKR',
  budget_pkr: 1500000,
  business_model: 'physical',
  business_scale: 'small',
  storefront_footprint: 'boutique',
};

const preliminary = {
  id: 'prelim-1',
  assessment_version: 'preliminary-v1',
  engine_version: 'prelim-engine-v1',
  category_registry_version: 'registry-v1',
  score: 0.72,
  score_kind: 'input_readiness',
  score_method: 'deterministic_weighted_completeness',
  score_breakdown: { location_clarity: 0.8, budget_clarity: 0.6 },
  readiness_band: 'ready_with_gaps',
  category_id: 'cafe',
  category_name: 'Restaurants / Cafes',
  verified_information: ['Location specified', 'Budget specified'],
  missing_information: ['Monthly rent estimate'],
  user_assumptions: ['Assumed 10km catchment'],
  deterministic_estimates: { monthly_sales_pkr: 500000 },
  preliminary_risks: [{ title: 'Rent pressure', severity: 'medium' }],
  limitations: ['No market data collected yet'],
  recommendations: ['Collect competitor rent data'],
  financial_result: { monthly_rent_pkr: 120000 },
  provenance: { source: 'wizard' },
  created_at: '2026-12-20T10:00:00.000Z',
};

const attempt = {
  id: 'attempt-1',
  project_id: 'project-1',
  owner_id: 'owner-1',
  attempt_number: 1,
  status: 'completed',
  analysis_version: 'attempt-v1',
  title: 'Gulberg Cafe',
  category: 'Restaurants / Cafes',
  custom_category: 'Specialty Coffee',
  idea_description: 'Specialty coffee and bakery',
  target_location: 'Gulberg III',
  city: 'Lahore',
  district: 'Lahore',
  region: 'Punjab',
  country: 'Pakistan',
  lat: 31.5204,
  lng: 74.3587,
  radius_km: 10,
  budget_amount: 1500000,
  budget_currency: 'PKR',
  budget_pkr: 1500000,
  business_model: 'physical',
  business_scale: 'small',
  storefront_footprint: 'boutique',
  target_audience: { age_group: '25-34' },
  product_types: ['coffee', 'bakery'],
  inputs: { seating_capacity: 40 },
  preliminary_assessment_id: 'prelim-1',
  aggregation_run_id: 'agg-run-1',
  aggregation_snapshot_id: 'snap-1',
  processing_run_id: 'proc-run-1',
  feasibility_report_id: 'feas-1',
  advisory_report_id: 'adv-1',
  report_version: 2,
  preliminary_result: { score: 0.72, stage: 'preliminary', label: 'PRELIMINARY' },
  detailed_result: {
    feasibility_report_id: 'feas-1',
    score_value: 0.64,
    classification: 'moderate',
    scoring_mode: 'provisional_mcda',
    risk_level: 'moderate',
    report_version: 2,
  },
  provenance: { attempt_provenance: 'immutable-v1' },
  freshness: {
    has_stale_data: false,
    snapshot_scope_key: 'cafe:lahore:gulberg',
    snapshot_validation_status: 'valid',
    snapshot_activated_at: '2026-12-21T00:00:00.000Z',
    snapshot_expires_at: '2027-01-20T00:00:00.000Z',
    snapshot_freshness_summary: { live: 2, estimated: 1 },
  },
  missing_data: ['competitor_count_live'],
  confirmed_category: 'Restaurants / Cafes',
  confirmed_at: '2026-12-20T11:00:00.000Z',
  submitted_at: '2026-12-20T11:05:00.000Z',
  completed_at: '2026-12-20T11:20:00.000Z',
  created_at: '2026-12-20T10:30:00.000Z',
};

const feasibilityRun = {
  id: 'feas-1',
  project_id: 'project-1',
  processing_run_id: 'proc-run-1',
  aggregation_run_id: 'agg-run-1',
  aggregation_snapshot_id: 'snap-1',
  status: 'completed',
  score_value: 0.64,
  classification: 'moderate',
  scoring_mode: 'provisional_mcda',
  risk_level: 'moderate',
  model_version: 'mcda-v1',
  threshold_version: 'thresholds-v1',
  report_version: 2,
  disclaimer: 'Provisional MCDA score using available market data; not a predictive ML score.',
  explanations: { top_drivers: ['rent_burden'] },
  evaluation_metrics: { status: 'not_applicable' },
  training_provenance: null,
  report_metadata: {
    aggregation_run_id: 'agg-run-1',
    aggregation_snapshot_id: 'snap-1',
    snapshot_scope_key: 'cafe:lahore:gulberg',
    snapshot_validation_status: 'valid',
    snapshot_activated_at: '2026-12-21T00:00:00.000Z',
    snapshot_expires_at: '2027-01-20T00:00:00.000Z',
    snapshot_freshness_summary: { live: 2, estimated: 1 },
    snapshot_missing_data: ['competitor_count_live'],
    snapshot_warnings: ['demand trend estimated'],
    has_stale_data: false,
    generated_at: '2026-12-20T11:20:00.000Z',
  },
  generated_at: '2026-12-20T11:20:00.000Z',
};

const snapshot = {
  id: 'snap-1',
  project_id: 'project-1',
  owner_id: 'owner-1',
  collection_run_id: 'agg-run-1',
  status: 'active',
  validation_status: 'valid',
  scope_key: 'cafe:lahore:gulberg',
  category: 'Restaurants / Cafes',
  city: 'Lahore',
  district: 'Lahore',
  area: 'Gulberg III',
  lat: 31.5204,
  lng: 74.3587,
  radius_km: 10,
  expires_at: '2027-01-20T00:00:00.000Z',
  activated_at: '2026-12-21T00:00:00.000Z',
  created_at: '2026-12-20T11:00:00.000Z',
};

const advisoryReport = {
  id: 'adv-1',
  project_id: 'project-1',
  feasibility_run_id: 'feas-1',
  advisory_version: 'advisory-v1',
  insights: {
    risks: [{ title: 'Rent burden', severity: 'medium' }],
    immediate_actions: ['Negotiate lease'],
    strengths: ['Strong footfall'],
  },
  location_recommendations: [{ area: 'Gulberg III', score: 0.7 }],
  metadata: { ai_provider: 'groq', ai_fallback: true, generated_from_mode: 'provisional_mcda' },
  created_at: '2026-12-20T12:00:00.000Z',
};

// ---------------------------------------------------------------------------
// Helpers: kind/format normalization, filenames, headers.
// ---------------------------------------------------------------------------

test('B5 report helpers normalize kinds, formats and headers deterministically', () => {
  assert.equal(normalizeReportKind('preliminary'), 'preliminary');
  assert.equal(normalizeReportKind('PRELIMINARY_REPORT'), 'preliminary');
  assert.equal(normalizeReportKind('prelim'), 'preliminary');
  assert.equal(normalizeReportKind('detailed'), 'detailed');
  assert.equal(normalizeReportKind('final'), 'detailed');
  assert.equal(normalizeReportKind('supervised'), null);
  assert.equal(normalizeReportKind(''), null);

  assert.equal(normalizeReportFormat(undefined), 'json');
  assert.equal(normalizeReportFormat(''), 'json');
  assert.equal(normalizeReportFormat('CSV'), 'csv');
  assert.equal(normalizeReportFormat('print-ready'), 'print');
  assert.equal(normalizeReportFormat('html'), 'print');
  assert.equal(normalizeReportFormat('pdf'), null);

  assert.equal(getReportContentType('json'), 'application/json; charset=utf-8');
  assert.equal(getReportContentType('csv'), 'text/csv; charset=utf-8');
  assert.equal(getReportContentType('print'), 'text/html; charset=utf-8');
  assert.equal(getReportFileExtension('json'), 'json');
  assert.equal(getReportFileExtension('csv'), 'csv');
  assert.equal(getReportFileExtension('print'), 'html');

  assert.equal(getReportDisposition('json', 'a.json'), 'attachment; filename="a.json"');
  assert.equal(getReportDisposition('print', 'a.html'), 'inline; filename="a.html"');

  assert.equal(sanitizeReportFilenameSegment('Gulberg Cafe / Lahore!'), 'gulberg_cafe_lahore');
  assert.equal(sanitizeReportFilenameSegment('   '), 'project');
  assert.equal(
    buildReportFilename({
      projectTitle: 'Gulberg Cafe',
      kind: 'preliminary',
      format: 'csv',
      attemptNumber: 2,
    }),
    'gulberg_cafe_preliminary_report_attempt-2.csv'
  );
  assert.equal(
    buildReportFilename({ projectTitle: 'Gulberg Cafe', kind: 'detailed', format: 'print' }),
    'gulberg_cafe_detailed_report.html'
  );

  assert.deepEqual([...REPORT_KINDS], ['preliminary', 'detailed']);
  assert.deepEqual([...REPORT_EXPORT_FORMATS], ['json', 'csv', 'print']);
  assert.deepEqual([...ALLOWED_DETAILED_SCORING_MODES], ['provisional_mcda', 'unavailable']);
  assert.equal(isAllowedDetailedScoringMode('provisional_mcda'), true);
  assert.equal(isAllowedDetailedScoringMode('unavailable'), true);
  assert.equal(isAllowedDetailedScoringMode('supervised_model'), false);
  assert.equal(isAllowedDetailedScoringMode(''), false);
});

// ---------------------------------------------------------------------------
// Preliminary report document.
// ---------------------------------------------------------------------------

test('B5 preliminary report is explicitly labelled PRELIMINARY with no market/ML claims', () => {
  const doc = buildPreliminaryReportDocument({
    project,
    preliminary,
    attempt,
    now: NOW,
  });

  assert.equal(doc.export_version, REPORT_EXPORT_VERSION);
  assert.equal(doc.report_kind, 'preliminary');
  assert.equal(doc.report_label, PRELIMINARY_REPORT_LABEL);
  assert.equal(doc.generated_at, NOW);
  assert.equal(doc.project.title, 'Gulberg Cafe');

  const report = /** @type {any} */ (doc.report);
  assert.equal(report.stage, 'preliminary');
  assert.equal(report.label, 'PRELIMINARY');
  assert.equal(report.score, 0.72);
  assert.equal(report.score_kind, 'input_readiness');
  assert.deepEqual(report.verified_information, ['Location specified', 'Budget specified']);
  assert.deepEqual(report.missing_information, ['Monthly rent estimate']);
  assert.equal(report.preliminary_risks.length, 1);

  assert.equal(doc.disclosures.scoring_mode, null);
  assert.equal(doc.disclosures.report_version, null);
  assert.equal(doc.disclosures.disclaimer, PRELIMINARY_REPORT_DISCLAIMER);
  assertMatches(doc.disclosures.disclaimer, /^PRELIMINARY ONLY/);
  assertMatches(doc.disclosures.disclaimer, /No market data/);
  assertMatches(doc.disclosures.disclaimer, /not a\s+market-validated feasibility score/);
  assert.equal(doc.disclosures.missing_data_note, MISSING_DATA_DISCLOSURE);
  assert.equal(doc.disclosures.freshness_note, FRESHNESS_DISCLOSURE);
  assert.equal(doc.disclosures.attempt_linked, true);
  assert.equal(doc.disclosures.attempt_disclosure, null);

  // Missing data merges attempt + preliminary missing information.
  assert.ok(doc.disclosures.missing_data.includes('competitor_count_live'));
  assert.ok(doc.disclosures.missing_data.includes('Monthly rent estimate'));

  // Immutable input snapshot comes from the attempt.
  assert.ok(doc.inputs_snapshot);
  assert.equal(doc.inputs_snapshot.title, 'Gulberg Cafe');
  assert.equal(doc.inputs_snapshot.radius_km, 10);
  assert.deepEqual(doc.inputs_snapshot.product_types, ['coffee', 'bakery']);
  assert.equal(doc.attempt.id, 'attempt-1');
  assert.equal(doc.attempt.attempt_number, 1);

  // Provenance marks preliminary as no market data / no ML.
  const prelimProv = /** @type {any} */ (doc.disclosures.provenance.preliminary_report);
  assert.equal(prelimProv.market_data_used, false);
  assert.equal(prelimProv.ml_used, false);
  assert.equal(prelimProv.stage, 'preliminary');
});

test('B5 report without linked attempt is clearly disclosed and keeps latest-record semantics', () => {
  const doc = buildPreliminaryReportDocument({
    project,
    preliminary,
    attempt: null,
    now: NOW,
  });
  assert.equal(doc.attempt, null);
  assert.equal(doc.inputs_snapshot, null);
  assert.equal(doc.disclosures.attempt_linked, false);
  assertMatches(doc.disclosures.attempt_disclosure ?? '', /not linked to a specific feasibility attempt/);
  assert.equal(doc.report_label, PRELIMINARY_REPORT_LABEL);
});

test('B5 preliminary report can fall back to attempt.preliminary_result when assessment row is absent', () => {
  const doc = buildPreliminaryReportDocument({
    project,
    preliminary: null,
    attempt,
    now: NOW,
  });
  const report = /** @type {any} */ (doc.report);
  assert.equal(report.score, 0.72);
  assert.equal(report.label, 'PRELIMINARY');
});

// ---------------------------------------------------------------------------
// Detailed report document + OI-6 governance.
// ---------------------------------------------------------------------------

test('B5 detailed report carries version, scoring mode, snapshot and advisory disclosures', () => {
  const doc = buildDetailedReportDocument({
    project,
    feasibilityRun,
    aggregationSnapshot: snapshot,
    attempt,
    advisoryReport,
    now: NOW,
  });
  assert.ok(doc);
  assert.equal(doc.report_kind, 'detailed');
  assert.equal(doc.report_label, DETAILED_REPORT_LABEL);
  assert.equal(doc.export_version, REPORT_EXPORT_VERSION);
  assert.equal(doc.attempt.id, 'attempt-1');

  const report = /** @type {any} */ (doc.report);
  assert.equal(report.feasibility_report_id, 'feas-1');
  assert.equal(report.status, 'completed');
  assert.equal(report.score_value, 0.64);
  assert.equal(report.classification, 'moderate');
  assert.equal(report.scoring_mode, 'provisional_mcda');
  assert.equal(report.risk_level, 'moderate');
  assert.equal(report.model_version, 'mcda-v1');
  assert.equal(report.threshold_version, 'thresholds-v1');
  assert.equal(report.report_version, 2);
  assert.equal(report.aggregation_snapshot_id, 'snap-1');
  assertMatches(report.disclaimer, /Provisional MCDA/);
  assert.equal(report.aggregation_snapshot.id, 'snap-1');
  assert.equal(report.aggregation_snapshot.validation_status, 'valid');
  assert.equal(report.aggregation_snapshot.expires_at, '2027-01-20T00:00:00.000Z');
  assert.equal(report.advisory_summary.advisory_report_id, 'adv-1');
  assert.equal(report.advisory_summary.ai_provider, 'groq');
  assert.equal(report.advisory_summary.ai_fallback, true);
  assert.deepEqual(report.advisory_summary.immediate_actions, undefined);
  assert.ok(Array.isArray(report.advisory_summary.recommendations));
  assert.equal(report.advisory_summary.recommendations[0], 'Negotiate lease');

  assert.equal(doc.disclosures.scoring_mode, 'provisional_mcda');
  assert.equal(doc.disclosures.report_version, 2);
  assert.equal(doc.disclosures.stale, false);
  assert.equal(doc.disclosures.freshness.has_stale_data, false);
  assert.equal(doc.disclosures.freshness.snapshot_validation_status, 'valid');
  assert.equal(doc.disclosures.freshness.snapshot_status, 'active');
  assert.equal(doc.disclosures.freshness.snapshot_scope_key, 'cafe:lahore:gulberg');
  assertMatches(doc.disclosures.freshness.snapshot_freshness_summary_text ?? '', /live: 2/);
  assert.ok(doc.disclosures.freshness.warnings.includes('demand trend estimated'));
  assert.ok(doc.disclosures.missing_data.includes('competitor_count_live'));
  assert.deepEqual(doc.disclosures.provenance.attempt_provenance, 'immutable-v1');
  const detailedProv = /** @type {any} */ (doc.disclosures.provenance.detailed_report);
  assert.equal(detailedProv.feasibility_report_id, 'feas-1');
  assert.equal(detailedProv.scoring_mode, 'provisional_mcda');
  const snapshotProv = /** @type {any} */ (doc.disclosures.provenance.aggregation_snapshot);
  assert.equal(snapshotProv.id, 'snap-1');
  const advisoryProv = /** @type {any} */ (doc.disclosures.provenance.advisory_report);
  assert.equal(advisoryProv.advisory_report_id, 'adv-1');
});

test('B5 OI-6: supervised_model and missing runs are never exported as detailed reports', () => {
  assert.equal(
    buildDetailedReportDocument({
      project,
      feasibilityRun: { ...feasibilityRun, scoring_mode: 'supervised_model', score_value: 0.91 },
      aggregationSnapshot: snapshot,
      attempt,
      now: NOW,
    }),
    null
  );
  assert.equal(
    buildDetailedReportDocument({
      project,
      feasibilityRun: { ...feasibilityRun, scoring_mode: 'unknown_mode' },
      now: NOW,
    }),
    null
  );
  assert.equal(buildDetailedReportDocument({ project, feasibilityRun: null, now: NOW }), null);

  const unavailableDoc = buildDetailedReportDocument({
    project,
    feasibilityRun: {
      ...feasibilityRun,
      scoring_mode: 'unavailable',
      score_value: null,
      classification: null,
      disclaimer: 'Detailed scoring is unavailable for the current data snapshot.',
    },
    aggregationSnapshot: snapshot,
    attempt,
    now: NOW,
  });
  assert.ok(unavailableDoc);
  assert.equal(
    /** @type {any} */ (unavailableDoc.report).disclaimer,
    'Detailed scoring is unavailable for the current data snapshot.'
  );
  assert.equal(/** @type {any} */ (unavailableDoc.report).scoring_mode, 'unavailable');
  assert.equal(SUPERVISED_EXPORT_BLOCK_MESSAGE.includes('OI-6'), true);
});

// ---------------------------------------------------------------------------
// Freshness / stale / missing disclosures.
// ---------------------------------------------------------------------------

test('B5 disclosures flag stale, expired, superseded and partial snapshots explicitly', () => {
  const disclosures = buildReportDisclosures({
    attempt: {
      ...attempt,
      freshness: {
        ...attempt.freshness,
        has_stale_data: true,
        snapshot_validation_status: 'partial',
        snapshot_expires_at: '2025-01-01T00:00:00.000Z',
      },
    },
    feasibilityRun,
    aggregationSnapshot: { ...snapshot, status: 'superseded', warnings: ['late provider'] },
    advisoryReport,
    now: NOW,
  });

  assert.equal(disclosures.stale, true);
  assert.equal(disclosures.freshness.stale, true);
  assert.equal(disclosures.freshness.has_stale_data, true);
  assert.ok(disclosures.stale_reasons.length >= 4);
  const joined = disclosures.stale_reasons.join(' ');
  assertMatches(joined, /has_stale_data=true/);
  assertMatches(joined, /validation status is partial/);
  assertMatches(joined, /expired at 2025-01-01/);
  assertMatches(joined, /superseded/);
  assert.ok(disclosures.freshness.warnings.includes('late provider'));
  assert.ok(disclosures.stale_reasons.some((reason) => reason.includes('superseded')));
});

test('B5 disclosures flag empty/invalid snapshots as incomplete', () => {
  const emptyDisclosure = buildReportDisclosures({
    feasibilityRun: { ...feasibilityRun, report_metadata: { ...feasibilityRun.report_metadata, snapshot_validation_status: 'empty' } },
    aggregationSnapshot: { ...snapshot, validation_status: 'empty' },
    now: NOW,
  });
  assert.equal(emptyDisclosure.stale, true);
  assertMatches(emptyDisclosure.stale_reasons.join(' '), /validation status is empty/);
});

// ---------------------------------------------------------------------------
// CSV export hardening + deterministic flattening.
// ---------------------------------------------------------------------------

test('B5 CSV export is BOM-prefixed, CRLF, hardened and preserves disclosures', () => {
  const riskyProject = {
    ...project,
    title: '=SUM(A1:A2) "Cafe", <script>alert(1)</script>',
    product_description: '+cmd|calc',
  };
  const doc = buildPreliminaryReportDocument({
    project: riskyProject,
    preliminary: { ...preliminary, missing_information: [] },
    attempt: {
      ...attempt,
      missing_data: [],
      inputs: { note: '@import', nested: { a: 1, b: [1, 2] } },
    },
    now: NOW,
  });

  const csv = renderReportCsv(doc);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.ok(csv.includes('\r\n'));
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[0], '"Section","Field","Value"');
  assert.equal(lines[lines.length - 1], '');

  // Formula injection neutralization: leading =, +, -, @ values get a single quote.
  assertMatches(csv, /"'=SUM\(A1:A2\)/);
  // Quotes and commas are CSV-escaped.
  assertMatches(csv, /""Cafe"", <script>alert\(1\)<\/script>/);
  assert.ok(csv.includes('""Cafe""'));
  // Empty arrays render explicitly.
  assert.ok(csv.includes('None reported'));
  // Missing values render explicitly.
  assert.ok(csv.includes('Not available'));
  // Disclosures and labels are present.
  assert.ok(csv.includes('"Metadata","report_label","PRELIMINARY"'));
  assert.ok(csv.includes('"Metadata","report_kind","preliminary"'));
  assert.ok(csv.includes('"Disclosures","freshness_note"'));
  assert.ok(csv.includes('"Disclosures","missing_data_note"'));
  assert.ok(csv.includes('PRELIMINARY ONLY'));
  assert.ok(csv.includes('Immutable Inputs'));

  // No lone LF outside CRLF pairs.
  assert.equal(stripCr(csv).includes('\n'), true);
  for (const line of csv.slice(1).split('\r\n')) {
    assert.equal(line.includes('\n'), false);
    assert.equal(line.includes('\r'), false);
  }
});

test('B5 flattenReportDocument includes metadata, project, attempt, inputs, disclosures and report sections', () => {
  const doc = buildDetailedReportDocument({
    project,
    feasibilityRun,
    aggregationSnapshot: snapshot,
    attempt,
    advisoryReport,
    now: NOW,
  });
  assert.ok(doc);
  const sections = flattenReportDocument(doc);
  assert.deepEqual(
    sections.map((section) => section.section),
    ['Metadata', 'Project', 'Attempt', 'Immutable Inputs', 'Disclosures', 'Report']
  );
  for (const section of sections) {
    assert.ok(section.rows.length > 0, `section ${section.section} should not be empty`);
  }
  const reportRows = sections.find((section) => section.section === 'Report').rows;
  const scoringRow = reportRows.find((row) => row.field === 'scoring_mode');
  assert.equal(scoringRow?.value, 'provisional_mcda');
  const staleRow = sections.find((section) => section.section === 'Disclosures').rows.find(
    (row) => row.field === 'stale'
  );
  assert.equal(staleRow?.value, 'false');
});

test('B5 JSON serialization is deterministic and parseable', () => {
  const doc = buildPreliminaryReportDocument({ project, preliminary, attempt, now: NOW });
  const json = serializeReportDocument(doc, 'json');
  assert.ok(json.endsWith('\n'));
  const parsed = JSON.parse(json);
  assert.equal(parsed.export_version, REPORT_EXPORT_VERSION);
  assert.equal(parsed.report_label, 'PRELIMINARY');
  assert.equal(parsed.report.label, 'PRELIMINARY');
  assert.equal(parsed.attempt.id, 'attempt-1');
});

// ---------------------------------------------------------------------------
// Print-ready HTML export.
// ---------------------------------------------------------------------------

test('B5 print-ready HTML is self-contained, escaped, no-script and carries banners', () => {
  const xssProject = {
    ...project,
    title: 'Cafe <script>alert("x")</script> & Sons',
  };
  const doc = buildPreliminaryReportDocument({
    project: xssProject,
    preliminary: { ...preliminary, missing_information: ['<img src=x onerror=alert(1)>'] },
    attempt: {
      ...attempt,
      freshness: { ...attempt.freshness, has_stale_data: true },
    },
    now: NOW,
  });
  const html = renderReportPrintHtml(doc);

  assertMatches(html, /^<!DOCTYPE html>/);
  assertIncludes(html, '<html lang="en">');
  assertIncludes(html, '<meta charset="utf-8" />');
  assertIncludes(html, '<style>');
  assertIncludes(html, '@page');
  assertIncludes(html, '@media print');
  assertIncludes(html, 'PRELIMINARY Feasibility Report');
  assertIncludes(html, 'banner-preliminary');
  assertIncludes(html, 'PRELIMINARY — input-readiness only');
  assertIncludes(html, 'Disclaimer:');
  assertIncludes(html, 'PRELIMINARY ONLY');
  assertIncludes(html, 'Stale or incomplete data disclosure:');
  assertIncludes(html, 'snapshot_freshness_summary_text');
  assertIncludes(html, 'live: 2');

  // Escaping: no raw script/img tags from user data.
  assert.equal(html.includes('<script>'), false);
  assert.equal(html.includes('<img'), false);
  assertIncludes(html, '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  assertIncludes(html, '&lt;img src=x onerror=alert(1)&gt;');

  // Self-contained: no external scripts, stylesheets, links, iframes.
  assert.equal(/<script/i.test(html), false);
  assert.equal(/<link\b/i.test(html), false);
  assert.equal(/<iframe/i.test(html), false);
  assert.equal(/https?:\/\//i.test(html), false);
});

test('B5 escapeReportHtml escapes special characters', () => {
  assert.equal(
    escapeReportHtml(`<a href="x">&'</a>`),
    '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;'
  );
});

// ---------------------------------------------------------------------------
// Dashboard metrics + admin inspection.
// ---------------------------------------------------------------------------

const dashboardProjects = [
  {
    id: 'project-1',
    owner_id: 'owner-1',
    title: 'Gulberg Cafe',
    category: 'Restaurants / Cafes',
    target_location: 'Gulberg III',
    city: 'Lahore',
    region: 'Punjab',
    status: 'completed',
    created_at: '2026-12-19T10:00:00.000Z',
    updated_at: '2026-12-21T12:00:00.000Z',
    submitted_at: '2026-12-19T11:00:00.000Z',
  },
  {
    id: 'project-2',
    owner_id: 'owner-2',
    title: 'DHA Pharmacy',
    category: 'Pharmacy',
    target_location: 'DHA Phase 5',
    city: 'Lahore',
    region: 'Punjab',
    status: 'submitted',
    created_at: '2026-12-18T10:00:00.000Z',
    updated_at: '2026-12-20T12:00:00.000Z',
  },
  {
    id: 'project-3',
    owner_id: 'owner-1',
    title: 'Draft Idea',
    category: 'Grocery',
    status: 'draft',
    created_at: '2026-12-17T10:00:00.000Z',
    updated_at: '2026-12-17T12:00:00.000Z',
  },
];

const dashboardAttempts = [
  attempt,
  {
    id: 'attempt-2',
    project_id: 'project-1',
    owner_id: 'owner-1',
    attempt_number: 2,
    status: 'failed',
    analysis_version: 'attempt-v1',
    title: 'Gulberg Cafe',
    category: 'Restaurants / Cafes',
    failure_reason: 'Provider timeout',
    failed_at: '2026-12-21T09:00:00.000Z',
    created_at: '2026-12-21T08:00:00.000Z',
    preliminary_result: { score: 0.75, label: 'PRELIMINARY' },
    preliminary_assessment_id: 'prelim-2',
    missing_data: ['competitor_count_live', 'rent_index'],
    freshness: { has_stale_data: false },
  },
  {
    id: 'attempt-3',
    project_id: 'project-2',
    owner_id: 'owner-2',
    attempt_number: 1,
    status: 'completed',
    created_at: '2026-12-20T08:00:00.000Z',
    completed_at: '2026-12-20T09:00:00.000Z',
    detailed_result: { score_value: 0.81, classification: 'strong', scoring_mode: 'provisional_mcda' },
    missing_data: [],
  },
];

test('B5 dashboard metrics isolate owner scope and summarise attempts, freshness and attention', () => {
  const metrics = buildDashboardMetrics({
    projects: dashboardProjects,
    attempts: dashboardAttempts,
    scope: 'owner',
    viewerId: 'owner-1',
    generatedAt: NOW,
  });

  assert.equal(metrics.version, DASHBOARD_METRICS_VERSION);
  assert.equal(metrics.scope, 'owner');
  assert.equal(metrics.generated_at, NOW);
  assert.equal(metrics.attempts_unavailable, false);

  // Owner isolation: only owner-1 projects/attempts.
  assert.deepEqual(
    metrics.projects.map((p) => p.id).sort(),
    ['project-1', 'project-3']
  );
  assert.equal(JSON.stringify(metrics).includes('owner-2'), false);
  assert.equal(JSON.stringify(metrics).includes('DHA Pharmacy'), false);
  assert.equal(JSON.stringify(metrics).includes('attempt-3'), false);

  // Totals.
  assert.equal(metrics.totals.projects, 2);
  assert.equal(metrics.totals.attempts, 2);
  assert.equal(metrics.totals.projects_with_attempts, 1);
  assert.equal(metrics.totals.projects_without_attempts, 1);
  assert.equal(metrics.totals.projects_with_failed_attempts, 1);
  assert.equal(metrics.totals.projects_needing_attention, 2);
  assert.equal(metrics.totals.projects_with_missing_data, 1);
  assert.equal(metrics.totals.attempts_with_missing_data, 2);
  assert.equal(metrics.totals.preliminary_reports_available, 1);
  assert.equal(metrics.totals.advisory_reports_available, 1);
  assert.equal(metrics.totals.projects_by_status.completed, 1);
  assert.equal(metrics.totals.projects_by_status.draft, 1);

  const p1 = metrics.projects.find((p) => p.id === 'project-1');
  assert.ok(p1);
  assert.equal(p1.attempt_count, 2);
  assert.equal(p1.latest_attempt.id, 'attempt-2');
  assert.equal(p1.latest_attempt.attempt_number, 2);
  assert.equal(p1.latest_attempt.status, 'failed');
  assert.equal(p1.latest_attempt.failure_reason, 'Provider timeout');
  assert.equal(p1.has_preliminary_report, true);
  assert.equal(p1.has_detailed_report, true);
  assert.equal(p1.has_advisory_report, true);
  assert.ok(p1.attention_reasons.includes('failed_attempt'));
  assert.ok(p1.attention_reasons.includes('missing_data'));

  const p3 = metrics.projects.find((p) => p.id === 'project-3');
  assert.ok(p3);
  assert.equal(p3.attempt_count, 0);
  assert.equal(p3.latest_attempt, null);
  assert.ok(p3.attention_reasons.includes('no_attempt_linked'));

  // Unique missing data items across attempts: competitor_count_live + rent_index.
  assert.equal(metrics.totals.unique_missing_data_items, 2);
  assert.equal(metrics.totals.attempts_with_missing_data, 2);

  // Disclosures are explicit.
  assert.ok(metrics.disclosures.scope_note.length > 0);
  assert.ok(metrics.disclosures.freshness_note.length > 0);
  assert.ok(metrics.disclosures.missing_data_note.length > 0);
  assert.equal(metrics.disclosures.attempts_unavailable_note, null);
});

test('B5 dashboard metrics detect stale snapshots and attempts-unavailable degradation', () => {
  const staleAttempt = {
    ...attempt,
    id: 'attempt-stale',
    attempt_number: 3,
    status: 'completed',
    freshness: {
      ...attempt.freshness,
      has_stale_data: false,
      snapshot_validation_status: 'partial',
      snapshot_expires_at: '2025-01-01T00:00:00.000Z',
    },
    missing_data: [],
  };
  const metrics = buildDashboardMetrics({
    projects: [dashboardProjects[0]],
    attempts: [attempt, staleAttempt],
    scope: 'owner',
    viewerId: 'owner-1',
    generatedAt: NOW,
  });
  const summary = metrics.projects[0];
  assert.equal(summary.latest_attempt.id, 'attempt-stale');
  assert.equal(summary.latest_attempt.has_stale_data, true);
  assert.equal(metrics.totals.projects_with_stale_data, 1);
  assert.equal(metrics.totals.stale_attempts, 1);
  assert.ok(summary.attention_reasons.includes('stale_snapshot'));

  const degraded = buildDashboardMetrics({
    projects: [dashboardProjects[0]],
    attempts: dashboardAttempts,
    scope: 'owner',
    viewerId: 'owner-1',
    attemptsUnavailable: true,
    generatedAt: NOW,
  });
  assert.equal(degraded.attempts_unavailable, true);
  assert.equal(degraded.totals.attempts, 0);
  assert.equal(degraded.projects[0].attempt_count, 0);
  assert.equal(degraded.projects[0].attention_reasons.includes('no_attempt_linked'), false);
  assert.ok(degraded.disclosures.attempts_unavailable_note);
  assert.equal(degraded.disclosures.attempts_unavailable, true);
});

test('B5 admin inspection exposes owner attribution and all attempts per project', () => {
  const inspection = buildAdminInspection({
    projects: dashboardProjects,
    attempts: dashboardAttempts,
    generatedAt: NOW,
    sampled: true,
  });

  assert.equal(inspection.scope, 'admin');
  assert.equal(inspection.sampled, true);
  assert.equal(inspection.projects.length, 3);
  assert.equal(inspection.totals.projects, 3);
  assert.equal(inspection.totals.attempts, 3);

  const owners = inspection.projects.map((p) => p.owner_id).sort();
  assert.deepEqual(owners, ['owner-1', 'owner-1', 'owner-2']);

  const p1 = inspection.projects.find((p) => p.id === 'project-1');
  assert.ok(p1);
  assert.deepEqual(
    p1.attempts.map((a) => a.attempt_number),
    [2, 1]
  );
  assert.equal(p1.attempts[0].id, 'attempt-2');

  const p2 = inspection.projects.find((p) => p.id === 'project-2');
  assert.ok(p2);
  assert.equal(p2.attempts.length, 1);
  assert.equal(p2.attempts[0].detailed_score, 0.81);
});

// ---------------------------------------------------------------------------
// Static checks: backend routes.
// ---------------------------------------------------------------------------

test('B5 dashboard metrics route requires auth, scopes owners, degrades safely and is read-only', () => {
  const file = read('apps/backend/src/app/api/dashboard/metrics/route.ts');
  assertIncludes(file, 'export async function GET');
  assertIncludes(file, "supabase.auth.getUser()");
  assertIncludes(file, "status: 401");
  assertIncludes(file, "from('projects')");
  assertIncludes(file, "from('feasibility_attempts')");
  assertIncludes(file, '.eq(\'owner_id\', user.id)');
  assertIncludes(file, 'isMissingAttemptTableError');
  assertIncludes(file, 'attemptsUnavailable');
  assertIncludes(file, 'buildDashboardMetrics');
  assertIncludes(file, "scope: isAdmin ? 'admin' : 'owner'");
  assertIncludes(file, "Cache-Control': 'no-store'");
  assertIncludes(file, "export const dynamic = 'force-dynamic'");
  assert.equal(/createAdminClient|SUPABASE_SERVICE_ROLE/i.test(file), false);
  assert.equal(/\.(insert|update|delete|upsert)\(/.test(file), false);
  assert.equal(/\.rpc\(/.test(file), false);
});

test('B5 report export route enforces access, OI-6 scoring modes and safe download headers', () => {
  const file = read('apps/backend/src/app/api/projects/[id]/reports/export/route.ts');
  assertIncludes(file, 'export async function GET');
  assertIncludes(file, 'supabase.auth.getUser()');
  assertIncludes(file, 'requireProjectAccess(supabase, id, user.id)');
  assertIncludes(file, 'searchParams.get(\'kind\')');
  assertIncludes(file, 'searchParams.get(\'format\')');
  assertIncludes(file, 'searchParams.get(\'attempt_id\')');
  assertIncludes(file, 'normalizeReportKind');
  assertIncludes(file, 'normalizeReportFormat');
  assertIncludes(file, 'attempt_id');
  assertIncludes(file, 'ALLOWED_DETAILED_SCORING_MODES');
  assertIncludes(file, ".in('scoring_mode', [...ALLOWED_DETAILED_SCORING_MODES])");
  assertIncludes(file, 'buildDetailedReportDocument');
  assertIncludes(file, 'SUPERVISED_EXPORT_BLOCK_MESSAGE');
  assertIncludes(file, 'status: 409');
  assertIncludes(file, 'buildPreliminaryReportDocument');
  assertIncludes(file, 'buildReportFilename');
  assertIncludes(file, 'serializeReportDocument');
  assertIncludes(file, 'getReportContentType');
  assertIncludes(file, 'getReportDisposition');
  assertIncludes(file, "Cache-Control': 'no-store'");
  assertIncludes(file, "X-Content-Type-Options': 'nosniff'");
  assertIncludes(file, "export const dynamic = 'force-dynamic'");
  assertIncludes(file, 'getAttempt');
  assertIncludes(file, "asAttemptSupabase");
  assert.equal(/createAdminClient|SUPABASE_SERVICE_ROLE/i.test(file), false);
  assert.equal(/\.(insert|update|delete|upsert)\(/.test(file), false);
  assert.equal(/\.rpc\(/.test(file), false);
  assert.equal(/service_role/i.test(file), false);
});

test('B5 admin feasibility route checks admin role and returns inspection data read-only', () => {
  const file = read('apps/backend/src/app/api/admin/feasibility/route.ts');
  assertIncludes(file, 'export async function GET');
  assertIncludes(file, 'supabase.auth.getUser()');
  assertIncludes(file, "from('profiles')");
  assertIncludes(file, "profile?.role !== 'admin'");
  assertIncludes(file, 'status: 403');
  assertIncludes(file, "from('projects')");
  assertIncludes(file, "from('feasibility_attempts')");
  assertIncludes(file, 'isMissingAttemptTableError');
  assertIncludes(file, 'buildAdminInspection');
  assertIncludes(file, 'sampled');
  assertIncludes(file, "Cache-Control': 'no-store'");
  assertIncludes(file, "export const dynamic = 'force-dynamic'");
  assert.equal(/createAdminClient|SUPABASE_SERVICE_ROLE/i.test(file), false);
  assert.equal(/\.(insert|update|delete|upsert)\(/.test(file), false);
  assert.equal(/\.rpc\(/.test(file), false);
});

test('B5 backend report and dashboard libraries are pure (no Next/server imports, no writes)', () => {
  for (const rel of [
    'apps/backend/src/lib/reports/feasibility-reports.ts',
    'apps/backend/src/lib/reports/dashboard.ts',
  ]) {
    const file = read(rel);
    assert.equal(/from ['"]next\//.test(file), false, `${rel} must stay pure`);
    assert.equal(/server-only/.test(file), false, `${rel} must stay testable in Node`);
    assert.equal(/createAdminClient|SUPABASE_SERVICE_ROLE/i.test(file), false);
    assert.equal(/\.(insert|update|delete|upsert)\(/.test(file), false);
  }
});

// ---------------------------------------------------------------------------
// Static checks: frontend pages + additive wiring.
// ---------------------------------------------------------------------------

test('B5 frontend dashboard page covers auth, loading/error/empty states, KPIs and exports', () => {
  const file = read('apps/frontend/src/app/dashboard/page.tsx');
  assertIncludes(file, "'use client'");
  assertIncludes(file, "apiFetch('/api/dashboard/metrics')");
  assertIncludes(file, '/login?redirectTo=/dashboard');
  assertIncludes(file, 'data-testid="dashboard-loading"');
  assertIncludes(file, 'data-testid="dashboard-error"');
  assertIncludes(file, 'data-testid="dashboard-empty"');
  assertIncludes(file, 'data-testid="dashboard-kpis"');
  assertIncludes(file, 'ReportExportButtons');
  assertIncludes(file, '/projects/${project.id}/attempts');
  assertIncludes(file, '/projects/${project.id}/attempts/${latest.id}');
  assertIncludes(file, '/admin/feasibility');
  assertIncludes(file, 'data.disclosures.scope_note');
  assertIncludes(file, 'data.disclosures.freshness_note');
  assertIncludes(file, 'data.disclosures.missing_data_note');
  assertIncludes(file, 'formatAttentionReason');
  assertIncludes(file, 'PRELIMINARY');
});

test('B5 frontend attempt history page supports selection, comparison, loading/error/empty states and exports', () => {
  const file = read('apps/frontend/src/app/projects/[id]/attempts/page.tsx');
  assertIncludes(file, "'use client'");
  assertIncludes(file, '`/api/projects/${projectId}/attempts`');
  assertIncludes(file, '/attempts/compare?ids=');
  assertIncludes(file, 'MIN_COMPARE_ATTEMPTS');
  assertIncludes(file, 'MAX_COMPARE_ATTEMPTS');
  assertIncludes(file, 'data-testid="attempts-loading"');
  assertIncludes(file, 'data-testid="attempts-error"');
  assertIncludes(file, 'data-testid="attempts-empty"');
  assertIncludes(file, 'data-testid="attempt-comparison"');
  assertIncludes(file, 'data-testid={`attempt-row-${attempt.attempt_number}`}');
  assertIncludes(file, 'data-differs');
  assertIncludes(file, 'ReportExportButtons');
  assertIncludes(file, 'attemptId={attempt.id}');
  assertIncludes(file, '/projects/${projectId}/attempts/${attempt.id}');
  assertIncludes(file, 'unavailable');
});

test('B5 frontend attempt detail page shows lifecycle, inputs, disclosures and exports', () => {
  const file = read('apps/frontend/src/app/projects/[id]/attempts/[attemptId]/page.tsx');
  assertIncludes(file, "'use client'");
  assertIncludes(file, '`/api/projects/${projectId}/attempts/${attemptId}`');
  assertIncludes(file, '/login?redirectTo=/projects/${projectId}/attempts/${attemptId}');
  assertIncludes(file, 'data-testid="attempt-detail-loading"');
  assertIncludes(file, 'data-testid="attempt-detail-error"');
  assertIncludes(file, 'data-testid="attempt-detail-unavailable"');
  assertIncludes(file, 'data-testid="attempt-detail-summary"');
  assertIncludes(file, 'data-testid="attempt-detail-disclosures"');
  assertIncludes(file, 'data-testid="attempt-detail-inputs"');
  assertIncludes(file, 'Freshness &amp; missing-data disclosures');
  assertIncludes(file, 'Stale / incomplete snapshot');
  assertIncludes(file, 'Missing data items');
  assertIncludes(file, 'Provenance');
  assertIncludes(file, 'ReportExportButtons');
  assertIncludes(file, 'attemptId={attempt.id}');
  assertIncludes(file, 'attempt.failure_reason');
  assertIncludes(file, 'attempt.report_version');
});

test('B5 frontend admin inspection page verifies admin role and renders owner/attempt inspection', () => {
  const file = read('apps/frontend/src/app/admin/feasibility/page.tsx');
  assertIncludes(file, "'use client'");
  assertIncludes(file, 'createClient()');
  assertIncludes(file, 'supabase.auth.getUser()');
  assertIncludes(file, "from('profiles')");
  assertIncludes(file, "profile?.role !== 'admin'");
  assertIncludes(file, '/account/security?error=unauthorized_admin');
  assertIncludes(file, "apiFetch('/api/admin/feasibility')");
  assertIncludes(file, 'data-testid="admin-feasibility-loading"');
  assertIncludes(file, 'data-testid="admin-feasibility-error"');
  assertIncludes(file, 'data-testid="admin-feasibility-kpis"');
  assertIncludes(file, 'data-testid="admin-feasibility-empty"');
  assertIncludes(file, 'data-testid="admin-feasibility-projects"');
  assertIncludes(file, 'data.disclosures.scope_note');
  assertIncludes(file, 'data.disclosures.freshness_note');
  assertIncludes(file, 'data.disclosures.missing_data_note');
  assertIncludes(file, 'project.owner_id');
  assertIncludes(file, 'ReportExportButtons');
  assertIncludes(file, 'data.sampled');
});

test('B5 frontend export helpers use authenticated apiFetch and print fallback', () => {
  const download = read('apps/frontend/src/lib/reports/download.ts');
  assertIncludes(download, "'use client'");
  assertIncludes(download, 'apiFetch');
  assertIncludes(download, '/reports/export?');
  assertIncludes(download, 'URL.createObjectURL');
  assertIncludes(download, 'parseDownloadFilename');
  assertIncludes(download, 'window.open');
  assertIncludes(download, 'ReportExportKind');
  assertIncludes(download, 'ReportExportFormat');

  const buttons = read('apps/frontend/src/components/reports/ReportExportButtons.tsx');
  assertIncludes(buttons, "'use client'");
  assertIncludes(buttons, 'data-testid="report-export-buttons"');
  assertIncludes(buttons, 'data-testid={`report-export-${kind}-${format}`}');
  assertIncludes(buttons, "{ format: 'json', label: 'JSON' }");
  assertIncludes(buttons, "{ format: 'csv', label: 'CSV' }");
  assertIncludes(buttons, "{ format: 'print', label: 'Print-ready' }");
  assertIncludes(buttons, 'PRELIMINARY reports are never market-validated scores');
});

test('B5 additive links/exports are wired into existing frontend pages without removing prior flows', () => {
  const projectsPage = read('apps/frontend/src/app/projects/page.tsx');
  assertIncludes(projectsPage, 'href="/dashboard"');
  assertIncludes(projectsPage, '/projects/${project.id}/attempts');
  assertIncludes(projectsPage, 'Review Preliminary');

  const projectDetail = read('apps/frontend/src/app/projects/[id]/page.tsx');
  assertIncludes(projectDetail, '/projects/${project.id}/attempts');
  assertIncludes(projectDetail, 'Attempt History');

  const feasibilityPage = read('apps/frontend/src/app/projects/[id]/feasibility/page.tsx');
  assertIncludes(feasibilityPage, "import ReportExportButtons from '@/components/reports/ReportExportButtons'");
  assertIncludes(feasibilityPage, 'PRELIMINARY or DETAILED report');
  assertIncludes(feasibilityPage, 'Attempt History');
  assertIncludes(feasibilityPage, 'available={{ preliminary: Boolean(preliminary), detailed: Boolean(hasScore) }}');

  const adminPage = read('apps/frontend/src/app/admin/page.tsx');
  assertIncludes(adminPage, 'href="/admin/feasibility"');
  assertIncludes(adminPage, 'Feasibility Inspection');
});

test('B5+ attempt workflow UI: create new attempt, generate preliminary, explicit confirmation and retry controls', () => {
  const historyPage = read('apps/frontend/src/app/projects/[id]/attempts/page.tsx');
  assertIncludes(historyPage, 'const handleCreateAttempt = async () => {');
  assertIncludes(historyPage, 'method: \'POST\'');
  assertIncludes(historyPage, 'json: { inputs: {} }');
  assertIncludes(historyPage, 'data-testid="new-attempt-button"');
  assertIncludes(historyPage, 'data-testid="new-attempt-error"');
  assertIncludes(historyPage, 'router.push(`/projects/${projectId}/attempts/${body.attempt.id}`)');
  assertIncludes(historyPage, 'Feasibility attempts are not available on this deployment yet.');
  assertIncludes(historyPage, 'Network error creating a new feasibility attempt.');

  const detailPage = read('apps/frontend/src/app/projects/[id]/attempts/[attemptId]/page.tsx');
  assertIncludes(detailPage, 'data-testid="attempt-actions"');
  assertIncludes(detailPage, 'data-testid="attempt-action-error"');
  assertIncludes(detailPage, 'data-testid="attempt-action-message"');
  assertIncludes(detailPage, 'data-testid="generate-attempt-preliminary-button"');
  assertIncludes(detailPage, 'data-testid="attempt-confirm-checkbox"');
  assertIncludes(detailPage, 'data-testid="confirm-attempt-button"');
  assertIncludes(detailPage, 'data-testid="retry-attempt-button"');
  assertIncludes(detailPage, '`/api/projects/${projectId}/attempts/${attemptId}/preliminary`');
  assertIncludes(detailPage, '`/api/projects/${projectId}/attempts/${attemptId}/confirm`');
  assertIncludes(detailPage, 'json: { confirmed: true, confirmed_category: category }');
  assertIncludes(detailPage, 'disabled={!confirmChecked || actionBusy !== null}');
  assertIncludes(detailPage, 'retry_of_attempt_id: attempt.id');
  assertIncludes(detailPage, 'attempt.status === \'draft\'');
  assertIncludes(detailPage, 'attempt.status === \'preliminary_ready\'');
  assertIncludes(detailPage, 'attempt.status === \'failed\'');
  assertIncludes(detailPage, 'setReloadKey((key) => key + 1)');
});

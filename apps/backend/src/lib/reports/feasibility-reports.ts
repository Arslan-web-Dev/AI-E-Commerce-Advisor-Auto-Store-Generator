/**
 * Feasibility report artifacts + exports (Phase B5 / D-05).
 *
 * Builds immutable, read-only report documents for the two report stages:
 *   - preliminary: PRELIMINARY input-readiness assessment (never implied to be
 *     market-validated; no market data or ML output is fabricated)
 *   - detailed: versioned provisional MCDA / limited-data report (OI-6: rows
 *     produced by a supervised model are never served or exported as a score)
 *
 * Every document carries explicit freshness, stale-snapshot, missing-data,
 * provenance and disclaimer disclosures. Rendering to JSON, CSV (hardened
 * against spreadsheet formula injection) and print-ready HTML is pure and
 * deterministic. Kept free of Next.js server imports so it can be exercised
 * directly in Node tests.
 */

import { escapeCsvCell } from '@/lib/visualization/csv';

export const REPORT_EXPORT_VERSION = 'report-export-v1' as const;

export const REPORT_KINDS = ['preliminary', 'detailed'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const REPORT_EXPORT_FORMATS = ['json', 'csv', 'print'] as const;
export type ReportExportFormat = (typeof REPORT_EXPORT_FORMATS)[number];

/** OI-6: only these detailed scoring modes may be served or exported. */
export const ALLOWED_DETAILED_SCORING_MODES = ['provisional_mcda', 'unavailable'] as const;

export const PRELIMINARY_REPORT_LABEL = 'PRELIMINARY' as const;
export const DETAILED_REPORT_LABEL = 'DETAILED' as const;

export const PRELIMINARY_REPORT_DISCLAIMER =
  'PRELIMINARY ONLY — this report measures completeness of user-declared inputs (input readiness). ' +
  'No market data, competitor analysis, demand trends or ML prediction was used. It is not a ' +
  'market-validated feasibility score.';

export const SUPERVISED_EXPORT_BLOCK_MESSAGE =
  'Supervised-model reports are not served or exported under current model governance (OI-6).';

export const MISSING_DATA_DISCLOSURE =
  'Missing or unavailable data is listed explicitly; unavailable values are never imputed or fabricated.';

export const FRESHNESS_DISCLOSURE =
  'Freshness reflects the aggregation snapshot linked to this report. Stale, partial, superseded or ' +
  'expired snapshots are disclosed and preserved as recorded.';

export const MAX_FLATTEN_DEPTH = 6;
const MAX_JSON_CELL_LENGTH = 600;
const CSV_BOM = '\uFEFF';

// ---------------------------------------------------------------------------
// Small value helpers (shared with dashboard inspection).
// ---------------------------------------------------------------------------

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

export function readNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function readBoolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  return null;
}

export function readStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    const text = readString(entry);
    if (text) out.push(text);
  }
  return out;
}

export function uniqueStrings(values: Iterable<unknown>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const text = readString(value);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

function toIsoNow(now?: Date | string): string {
  if (now instanceof Date && !Number.isNaN(now.getTime())) return now.toISOString();
  if (typeof now === 'string' && now.trim() !== '') {
    const parsed = new Date(now);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return new Date().toISOString();
}

function parseTimestamp(value: unknown): number | null {
  const text = readString(value);
  if (!text) return null;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function asRecordOrNull(value: unknown): Record<string, unknown> | null {
  return isPlainRecord(value) ? value : null;
}

// ---------------------------------------------------------------------------
// Query parameter + header helpers.
// ---------------------------------------------------------------------------

export function normalizeReportKind(value: unknown): ReportKind | null {
  const text = readString(value)?.toLowerCase();
  if (!text) return null;
  if (text === 'preliminary' || text === 'prelim' || text === 'preliminary_report') {
    return 'preliminary';
  }
  if (text === 'detailed' || text === 'detail' || text === 'final' || text === 'detailed_report') {
    return 'detailed';
  }
  return null;
}

/** Blank/absent format defaults to JSON; unsupported values return null. */
export function normalizeReportFormat(value: unknown): ReportExportFormat | null {
  const text = readString(value)?.toLowerCase();
  if (!text) return 'json';
  if (text === 'json') return 'json';
  if (text === 'csv') return 'csv';
  if (text === 'print' || text === 'print-ready' || text === 'print_ready' || text === 'html') {
    return 'print';
  }
  return null;
}

export function getReportContentType(format: ReportExportFormat): string {
  if (format === 'csv') return 'text/csv; charset=utf-8';
  if (format === 'print') return 'text/html; charset=utf-8';
  return 'application/json; charset=utf-8';
}

export function getReportFileExtension(format: ReportExportFormat): string {
  if (format === 'csv') return 'csv';
  if (format === 'print') return 'html';
  return 'json';
}

export function getReportDisposition(
  format: ReportExportFormat,
  filename: string
): string {
  const disposition = format === 'print' ? 'inline' : 'attachment';
  return `${disposition}; filename="${filename}"`;
}

export function sanitizeReportFilenameSegment(value: unknown): string {
  const base = (readString(value) ?? 'project')
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9-_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60)
    .toLowerCase();
  return base || 'project';
}

export function buildReportFilename(params: {
  projectTitle?: unknown;
  kind: ReportKind;
  format: ReportExportFormat;
  attemptNumber?: number | string | null;
}): string {
  const slug = sanitizeReportFilenameSegment(params.projectTitle);
  const attemptNumber = readNumber(params.attemptNumber);
  const attemptSuffix =
    attemptNumber !== null && attemptNumber > 0 ? `_attempt-${Math.floor(attemptNumber)}` : '';
  return `${slug}_${params.kind}_report${attemptSuffix}.${getReportFileExtension(params.format)}`;
}

export function isAllowedDetailedScoringMode(value: unknown): boolean {
  const mode = readString(value);
  if (!mode) return false;
  return (ALLOWED_DETAILED_SCORING_MODES as readonly string[]).includes(mode);
}

// ---------------------------------------------------------------------------
// Document contracts.
// ---------------------------------------------------------------------------

export interface ReportProjectSummary {
  id: string | null;
  title: string | null;
  category: string | null;
  custom_category: string | null;
  target_location: string | null;
  city: string | null;
  district: string | null;
  region: string | null;
  country: string | null;
  status: string | null;
  budget_amount: number | null;
  budget_currency: string | null;
  budget_pkr: number | null;
  business_model: string | null;
  business_scale: string | null;
  storefront_footprint: string | null;
  owner_id: string | null;
}

export interface ReportAttemptSummary {
  id: string;
  attempt_number: number | null;
  status: string | null;
  analysis_version: string | null;
  category: string | null;
  confirmed_category: string | null;
  confirmed_at: string | null;
  submitted_at: string | null;
  completed_at: string | null;
  failed_at: string | null;
  created_at: string | null;
  report_version: number | null;
  failure_reason: string | null;
}

export interface ReportInputsSnapshot {
  title: string | null;
  category: string | null;
  custom_category: string | null;
  idea_description: string | null;
  target_location: string | null;
  city: string | null;
  district: string | null;
  region: string | null;
  country: string | null;
  lat: number | null;
  lng: number | null;
  radius_km: number | null;
  budget_amount: number | null;
  budget_currency: string | null;
  budget_pkr: number | null;
  business_model: string | null;
  business_scale: string | null;
  storefront_footprint: string | null;
  target_audience: Record<string, unknown> | null;
  product_types: string[];
  inputs: Record<string, unknown> | null;
}

export interface ReportFreshnessDisclosure {
  has_stale_data: boolean;
  stale: boolean;
  stale_reasons: string[];
  snapshot_id: string | null;
  snapshot_status: string | null;
  snapshot_scope_key: string | null;
  snapshot_validation_status: string | null;
  snapshot_activated_at: string | null;
  snapshot_expires_at: string | null;
  snapshot_freshness_summary: Record<string, unknown> | null;
  snapshot_freshness_summary_text: string | null;
  warnings: string[];
}

export interface ReportDisclosures {
  generated_at: string;
  freshness: ReportFreshnessDisclosure;
  stale: boolean;
  stale_reasons: string[];
  missing_data: string[];
  missing_data_note: string;
  freshness_note: string;
  provenance: Record<string, unknown>;
  report_version: number | null;
  scoring_mode: string | null;
  disclaimer: string | null;
  attempt_linked: boolean;
  attempt_disclosure: string | null;
}

export interface PreliminaryReportArtifact {
  assessment_version: string | null;
  engine_version: string | null;
  category_registry_version: string | null;
  stage: 'preliminary';
  label: typeof PRELIMINARY_REPORT_LABEL;
  score: number | null;
  score_kind: string | null;
  score_method: string | null;
  score_breakdown: Record<string, unknown> | null;
  readiness_band: string | null;
  category_id: string | null;
  category_name: string | null;
  verified_information: string[];
  missing_information: string[];
  user_assumptions: string[];
  deterministic_estimates: Record<string, unknown> | null;
  preliminary_risks: unknown[];
  limitations: string[];
  recommendations: string[];
  financial_result: Record<string, unknown> | null;
  provenance: Record<string, unknown> | null;
  created_at: string | null;
}

export interface DetailedReportArtifact {
  feasibility_report_id: string | null;
  status: string | null;
  score_value: number | null;
  classification: string | null;
  risk_level: string | null;
  scoring_mode: string | null;
  model_version: string | null;
  threshold_version: string | null;
  report_version: number | null;
  aggregation_run_id: string | null;
  aggregation_snapshot_id: string | null;
  disclaimer: string | null;
  explanations: Record<string, unknown> | null;
  evaluation_metrics: Record<string, unknown> | null;
  training_provenance: Record<string, unknown> | null;
  report_metadata: Record<string, unknown> | null;
  aggregation_snapshot: Record<string, unknown> | null;
  advisory_summary: Record<string, unknown> | null;
  generated_at: string | null;
}

export interface ReportDocument {
  export_version: typeof REPORT_EXPORT_VERSION;
  report_kind: ReportKind;
  report_label: typeof PRELIMINARY_REPORT_LABEL | typeof DETAILED_REPORT_LABEL;
  generated_at: string;
  project: ReportProjectSummary;
  attempt: ReportAttemptSummary | null;
  inputs_snapshot: ReportInputsSnapshot | null;
  disclosures: ReportDisclosures;
  report: PreliminaryReportArtifact | DetailedReportArtifact;
}

// ---------------------------------------------------------------------------
// Summary builders.
// ---------------------------------------------------------------------------

export function buildReportProjectSummary(
  project: Record<string, unknown> | null | undefined
): ReportProjectSummary {
  const source = isPlainRecord(project) ? project : {};
  return {
    id: readString(source.id),
    title: readString(source.title),
    category: readString(source.category),
    custom_category: readString(source.custom_category),
    target_location: readString(source.target_location),
    city: readString(source.city),
    district: readString(source.district),
    region: readString(source.region),
    country: readString(source.country),
    status: readString(source.status),
    budget_amount: readNumber(source.budget_amount),
    budget_currency: readString(source.budget_currency),
    budget_pkr: readNumber(source.budget_pkr),
    business_model: readString(source.business_model),
    business_scale: readString(source.business_scale),
    storefront_footprint: readString(source.storefront_footprint),
    owner_id: readString(source.owner_id),
  };
}

export function buildReportAttemptSummary(
  attempt: Record<string, unknown> | null | undefined
): ReportAttemptSummary | null {
  if (!isPlainRecord(attempt)) return null;
  const id = readString(attempt.id);
  if (!id) return null;
  return {
    id,
    attempt_number: readNumber(attempt.attempt_number),
    status: readString(attempt.status),
    analysis_version: readString(attempt.analysis_version),
    category: readString(attempt.category),
    confirmed_category: readString(attempt.confirmed_category),
    confirmed_at: readString(attempt.confirmed_at),
    submitted_at: readString(attempt.submitted_at),
    completed_at: readString(attempt.completed_at),
    failed_at: readString(attempt.failed_at),
    created_at: readString(attempt.created_at),
    report_version: readNumber(attempt.report_version),
    failure_reason: readString(attempt.failure_reason),
  };
}

export function buildAttemptInputsSnapshot(
  attempt: Record<string, unknown> | null | undefined
): ReportInputsSnapshot | null {
  if (!isPlainRecord(attempt)) return null;
  return {
    title: readString(attempt.title),
    category: readString(attempt.category),
    custom_category: readString(attempt.custom_category),
    idea_description: readString(attempt.idea_description),
    target_location: readString(attempt.target_location),
    city: readString(attempt.city),
    district: readString(attempt.district),
    region: readString(attempt.region),
    country: readString(attempt.country),
    lat: readNumber(attempt.lat),
    lng: readNumber(attempt.lng),
    radius_km: readNumber(attempt.radius_km),
    budget_amount: readNumber(attempt.budget_amount),
    budget_currency: readString(attempt.budget_currency),
    budget_pkr: readNumber(attempt.budget_pkr),
    business_model: readString(attempt.business_model),
    business_scale: readString(attempt.business_scale),
    storefront_footprint: readString(attempt.storefront_footprint),
    target_audience: asRecordOrNull(attempt.target_audience),
    product_types: readStringList(attempt.product_types),
    inputs: asRecordOrNull(attempt.inputs),
  };
}

function summarizeFreshnessCounts(summary: Record<string, unknown> | null): string | null {
  if (!summary) return null;
  const entries = Object.entries(summary)
    .map(([key, value]) => {
      const number = readNumber(value);
      return `${key}: ${number !== null ? number : readString(value) ?? 'n/a'}`;
    })
    .filter((entry) => entry.length > 0);
  return entries.length > 0 ? entries.join('; ') : null;
}

export interface BuildReportDisclosuresInput {
  attempt?: Record<string, unknown> | null;
  preliminary?: Record<string, unknown> | null;
  feasibilityRun?: Record<string, unknown> | null;
  aggregationSnapshot?: Record<string, unknown> | null;
  advisoryReport?: Record<string, unknown> | null;
  now?: Date | string;
}

export function buildReportDisclosures(
  input: BuildReportDisclosuresInput
): ReportDisclosures {
  const attempt = isPlainRecord(input.attempt) ? input.attempt : null;
  const preliminary = isPlainRecord(input.preliminary) ? input.preliminary : null;
  const run = isPlainRecord(input.feasibilityRun) ? input.feasibilityRun : null;
  const snapshot = isPlainRecord(input.aggregationSnapshot) ? input.aggregationSnapshot : null;
  const nowIso = toIsoNow(input.now);
  const nowMs = Date.parse(nowIso);

  const attemptFreshness = attempt ? asRecordOrNull(attempt.freshness) : null;
  const runMeta = run ? asRecordOrNull(run.report_metadata) : null;
  const runSnapshotDisclosures = run ? asRecordOrNull(run.snapshot_disclosures) : null;

  const hasStaleData =
    readBoolean(attemptFreshness?.has_stale_data) ??
    readBoolean(runMeta?.has_stale_data) ??
    readBoolean(snapshot?.has_stale_data) ??
    false;

  const snapshotId =
    readString(attempt?.aggregation_snapshot_id) ??
    readString(runMeta?.aggregation_snapshot_id) ??
    readString(run?.aggregation_snapshot_id) ??
    readString(snapshot?.id);

  const snapshotStatus = readString(snapshot?.status);
  const scopeKey =
    readString(attemptFreshness?.snapshot_scope_key) ??
    readString(runMeta?.snapshot_scope_key) ??
    readString(snapshot?.scope_key);

  const validationStatus =
    readString(attemptFreshness?.snapshot_validation_status) ??
    readString(runMeta?.snapshot_validation_status) ??
    readString(runSnapshotDisclosures?.validation_status) ??
    readString(snapshot?.validation_status);

  const activatedAt =
    readString(attemptFreshness?.snapshot_activated_at) ??
    readString(runMeta?.snapshot_activated_at) ??
    readString(runSnapshotDisclosures?.activated_at) ??
    readString(snapshot?.activated_at);

  const expiresAt =
    readString(attemptFreshness?.snapshot_expires_at) ??
    readString(runMeta?.snapshot_expires_at) ??
    readString(runSnapshotDisclosures?.expires_at) ??
    readString(snapshot?.expires_at);

  const freshnessSummary =
    asRecordOrNull(attemptFreshness?.snapshot_freshness_summary) ??
    asRecordOrNull(runMeta?.snapshot_freshness_summary) ??
    asRecordOrNull(runSnapshotDisclosures?.freshness_summary) ??
    asRecordOrNull(snapshot?.freshness_summary);

  const warnings = uniqueStrings([
    ...readStringList(runMeta?.snapshot_warnings),
    ...(runSnapshotDisclosures ? readStringList(runSnapshotDisclosures.warnings) : []),
    ...readStringList(snapshot?.warnings),
  ]);

  const staleReasons: string[] = [];
  if (hasStaleData) {
    staleReasons.push('The linked aggregation snapshot reports stale or cached data (has_stale_data=true).');
  }
  if (validationStatus === 'partial') {
    staleReasons.push('Snapshot validation status is partial; one or more market data domains are incomplete.');
  } else if (validationStatus === 'empty' || validationStatus === 'invalid') {
    staleReasons.push(
      `Snapshot validation status is ${validationStatus}; limited or no validated market data is available.`
    );
  }
  const expiresMs = parseTimestamp(expiresAt);
  if (expiresMs !== null && Number.isFinite(nowMs) && expiresMs < nowMs) {
    staleReasons.push(`The aggregation snapshot expired at ${expiresAt}.`);
  }
  if (snapshotStatus === 'superseded') {
    staleReasons.push(
      'The aggregation snapshot has been superseded by a newer snapshot; it is preserved for this historical report.'
    );
  }
  const stale = staleReasons.length > 0;

  const missingData = uniqueStrings([
    ...(attempt && Array.isArray(attempt.missing_data) ? attempt.missing_data : []),
    ...readStringList(runMeta?.snapshot_missing_data),
    ...(runSnapshotDisclosures ? readStringList(runSnapshotDisclosures.missing_data) : []),
    ...readStringList(snapshot?.missing_data),
    ...(preliminary ? readStringList(preliminary.missing_information) : []),
  ]);

  const provenance: Record<string, unknown> = {};
  if (attempt) {
    const attemptProvenance = asRecordOrNull(attempt.provenance);
    if (attemptProvenance) Object.assign(provenance, attemptProvenance);
  }
  if (preliminary) {
    provenance.preliminary_report = {
      preliminary_assessment_id: readString(preliminary.id) ?? readString(attempt?.preliminary_assessment_id),
      assessment_version: readString(preliminary.assessment_version),
      engine_version: readString(preliminary.engine_version),
      stage: 'preliminary',
      market_data_used: false,
      ml_used: false,
    };
  }
  if (run) {
    provenance.detailed_report = {
      feasibility_report_id: readString(run.id),
      status: readString(run.status),
      scoring_mode: readString(run.scoring_mode),
      model_version: readString(run.model_version),
      threshold_version: readString(run.threshold_version),
      report_version: readNumber(run.report_version),
      aggregation_run_id: readString(run.aggregation_run_id),
      aggregation_snapshot_id: readString(run.aggregation_snapshot_id),
    };
  }
  if (snapshot) {
    provenance.aggregation_snapshot = {
      id: readString(snapshot.id),
      status: snapshotStatus,
      validation_status: validationStatus,
      scope_key: scopeKey,
      activated_at: activatedAt,
      expires_at: expiresAt,
    };
  }
  if (isPlainRecord(input.advisoryReport)) {
    const advisory = input.advisoryReport;
    const advisoryMeta = asRecordOrNull(advisory.metadata);
    provenance.advisory_report = {
      advisory_report_id: readString(advisory.id),
      advisory_version: readString(advisory.advisory_version),
      ai_provider: advisoryMeta ? readString(advisoryMeta.ai_provider) : null,
      ai_fallback: advisoryMeta ? readBoolean(advisoryMeta.ai_fallback) : null,
      generated_from_mode: advisoryMeta ? readString(advisoryMeta.generated_from_mode) : null,
    };
  }

  const reportVersion = run
    ? readNumber(run.report_version) ?? readNumber(attempt?.report_version)
    : readNumber(attempt?.report_version);
  const attemptDetailed = attempt ? asRecordOrNull(attempt.detailed_result) : null;
  const scoringMode = run
    ? readString(run.scoring_mode)
    : readString(attemptDetailed?.scoring_mode);
  const disclaimer =
    readString(run?.disclaimer) ?? readString(attemptDetailed?.disclaimer);
  const finalDisclaimer =
    disclaimer ?? (isPlainRecord(preliminary) || readString(attempt?.preliminary_result) ? PRELIMINARY_REPORT_DISCLAIMER : null);
  const attemptLinked = Boolean(attempt && readString(attempt.id));

  return {
    generated_at: nowIso,
    freshness: {
      has_stale_data: hasStaleData,
      stale,
      stale_reasons: staleReasons,
      snapshot_id: snapshotId,
      snapshot_status: snapshotStatus,
      snapshot_scope_key: scopeKey,
      snapshot_validation_status: validationStatus,
      snapshot_activated_at: activatedAt,
      snapshot_expires_at: expiresAt,
      snapshot_freshness_summary: freshnessSummary,
      snapshot_freshness_summary_text: summarizeFreshnessCounts(freshnessSummary),
      warnings,
    },
    stale,
    stale_reasons: staleReasons,
    missing_data: missingData,
    missing_data_note: MISSING_DATA_DISCLOSURE,
    freshness_note: FRESHNESS_DISCLOSURE,
    provenance,
    report_version: reportVersion,
    scoring_mode: scoringMode,
    disclaimer: finalDisclaimer,
    attempt_linked: attemptLinked,
    attempt_disclosure: attemptLinked
      ? null
      : 'This report is not linked to a specific feasibility attempt; it reflects the latest project-level record available for export.',
  };
}

// ---------------------------------------------------------------------------
// Report document builders.
// ---------------------------------------------------------------------------

function buildPreliminaryArtifact(
  preliminary: Record<string, unknown>
): PreliminaryReportArtifact {
  const source = preliminary;
  return {
    assessment_version: readString(source.assessment_version),
    engine_version: readString(source.engine_version),
    category_registry_version: readString(source.category_registry_version),
    stage: 'preliminary',
    label: PRELIMINARY_REPORT_LABEL,
    score: readNumber(source.score),
    score_kind: readString(source.score_kind),
    score_method: readString(source.score_method),
    score_breakdown: asRecordOrNull(source.score_breakdown),
    readiness_band: readString(source.readiness_band),
    category_id: readString(source.category_id),
    category_name: readString(source.category_name),
    verified_information: readStringList(source.verified_information),
    missing_information: readStringList(source.missing_information),
    user_assumptions: readStringList(source.user_assumptions),
    deterministic_estimates: asRecordOrNull(source.deterministic_estimates),
    preliminary_risks: Array.isArray(source.preliminary_risks) ? source.preliminary_risks : [],
    limitations: readStringList(source.limitations),
    recommendations: readStringList(source.recommendations),
    financial_result: asRecordOrNull(source.financial_result),
    provenance: asRecordOrNull(source.provenance),
    created_at: readString(source.created_at) ?? readString(source.generated_at),
  };
}

export interface BuildPreliminaryReportInput {
  project: Record<string, unknown>;
  preliminary?: Record<string, unknown> | null;
  attempt?: Record<string, unknown> | null;
  now?: Date | string;
}

export function buildPreliminaryReportDocument(
  input: BuildPreliminaryReportInput
): ReportDocument {
  const attempt = isPlainRecord(input.attempt) ? input.attempt : null;
  const preliminarySource =
    asRecordOrNull(input.preliminary) ??
    (attempt ? asRecordOrNull(attempt.preliminary_result) : null) ??
    {};
  const nowIso = toIsoNow(input.now);

  const artifact = buildPreliminaryArtifact(preliminarySource);
  const disclosures = buildReportDisclosures({
    attempt,
    preliminary: preliminarySource,
    now: nowIso,
  });
  disclosures.scoring_mode = null;
  disclosures.report_version = null;
  disclosures.disclaimer = PRELIMINARY_REPORT_DISCLAIMER;

  return {
    export_version: REPORT_EXPORT_VERSION,
    report_kind: 'preliminary',
    report_label: PRELIMINARY_REPORT_LABEL,
    generated_at: nowIso,
    project: buildReportProjectSummary(input.project),
    attempt: buildReportAttemptSummary(attempt),
    inputs_snapshot: buildAttemptInputsSnapshot(attempt),
    disclosures,
    report: artifact,
  };
}

function buildAdvisorySummary(
  advisoryReport: Record<string, unknown> | null,
  attempt: Record<string, unknown> | null
): Record<string, unknown> | null {
  const attemptRisks = attempt ? asRecordOrNull(attempt.risks_and_recommendations) : null;
  const attemptAdvisory = attemptRisks ? asRecordOrNull(attemptRisks.advisory) : null;

  if (advisoryReport) {
    const insights = asRecordOrNull(advisoryReport.insights);
    const meta = asRecordOrNull(advisoryReport.metadata);
    return {
      advisory_report_id: readString(advisoryReport.id),
      advisory_version: readString(advisoryReport.advisory_version),
      generated_at: readString(advisoryReport.created_at) ?? readString(advisoryReport.generated_at),
      ai_provider: meta ? readString(meta.ai_provider) : null,
      ai_fallback: meta ? readBoolean(meta.ai_fallback) : null,
      generated_from_mode: meta ? readString(meta.generated_from_mode) : null,
      risks: insights && Array.isArray(insights.risks) ? insights.risks : [],
      recommendations:
        insights && Array.isArray(insights.immediate_actions) ? insights.immediate_actions : [],
      strengths: insights && Array.isArray(insights.strengths) ? insights.strengths : [],
      location_recommendations: advisoryReport.location_recommendations ?? null,
    };
  }
  if (attemptAdvisory) {
    return {
      advisory_report_id: readString(attempt?.advisory_report_id),
      advisory_version: readString(attemptAdvisory.advisory_version),
      generated_at: null,
      risks: Array.isArray(attemptAdvisory.risks) ? attemptAdvisory.risks : [],
      recommendations: Array.isArray(attemptAdvisory.recommendations)
        ? attemptAdvisory.recommendations
        : [],
      strengths: Array.isArray(attemptAdvisory.strengths) ? attemptAdvisory.strengths : [],
      location_recommendations: attemptAdvisory.location_recommendations ?? null,
    };
  }
  return null;
}

export interface BuildDetailedReportInput {
  project: Record<string, unknown>;
  feasibilityRun?: Record<string, unknown> | null;
  aggregationSnapshot?: Record<string, unknown> | null;
  attempt?: Record<string, unknown> | null;
  advisoryReport?: Record<string, unknown> | null;
  now?: Date | string;
}

/**
 * Build the detailed report document. Returns null when the source run uses
 * a disallowed scoring mode (for example `supervised_model`, OI-6) so callers
 * never serve or export it as a feasibility score.
 */
export function buildDetailedReportDocument(
  input: BuildDetailedReportInput
): ReportDocument | null {
  const attempt = isPlainRecord(input.attempt) ? input.attempt : null;
  const run = asRecordOrNull(input.feasibilityRun);
  if (!run) return null;
  if (!isAllowedDetailedScoringMode(run.scoring_mode)) return null;

  const snapshot = asRecordOrNull(input.aggregationSnapshot);
  const advisoryReport = asRecordOrNull(input.advisoryReport);
  const nowIso = toIsoNow(input.now);
  const runMeta = asRecordOrNull(run.report_metadata);
  const generationTimestamp =
    readString(run.generated_at) ?? (runMeta ? readString(runMeta.generated_at) : null);

  const disclosures = buildReportDisclosures({
    attempt,
    preliminary: attempt ? asRecordOrNull(attempt.preliminary_result) : null,
    feasibilityRun: run,
    aggregationSnapshot: snapshot,
    advisoryReport,
    now: nowIso,
  });

  const artifact: DetailedReportArtifact = {
    feasibility_report_id: readString(run.id),
    status: readString(run.status),
    score_value: readNumber(run.score_value),
    classification: readString(run.classification),
    risk_level: readString(run.risk_level),
    scoring_mode: readString(run.scoring_mode),
    model_version: readString(run.model_version),
    threshold_version: readString(run.threshold_version),
    report_version: readNumber(run.report_version) ?? readNumber(attempt?.report_version),
    aggregation_run_id: readString(run.aggregation_run_id) ?? readString(attempt?.aggregation_run_id),
    aggregation_snapshot_id:
      readString(run.aggregation_snapshot_id) ?? readString(attempt?.aggregation_snapshot_id),
    disclaimer: readString(run.disclaimer),
    explanations: asRecordOrNull(run.explanations),
    evaluation_metrics: asRecordOrNull(run.evaluation_metrics),
    training_provenance: asRecordOrNull(run.training_provenance),
    report_metadata: runMeta,
    aggregation_snapshot: snapshot
      ? {
          id: readString(snapshot.id),
          status: readString(snapshot.status),
          validation_status: readString(snapshot.validation_status),
          scope_key: readString(snapshot.scope_key),
          activated_at: readString(snapshot.activated_at),
          expires_at: readString(snapshot.expires_at),
          has_stale_data: readBoolean(snapshot.has_stale_data),
          freshness_summary: asRecordOrNull(snapshot.freshness_summary),
          missing_data: readStringList(snapshot.missing_data),
          warnings: readStringList(snapshot.warnings),
        }
      : null,
    advisory_summary: buildAdvisorySummary(advisoryReport, attempt),
    generated_at: generationTimestamp,
  };

  return {
    export_version: REPORT_EXPORT_VERSION,
    report_kind: 'detailed',
    report_label: DETAILED_REPORT_LABEL,
    generated_at: nowIso,
    project: buildReportProjectSummary(input.project),
    attempt: buildReportAttemptSummary(attempt),
    inputs_snapshot: buildAttemptInputsSnapshot(attempt),
    disclosures,
    report: artifact,
  };
}

// ---------------------------------------------------------------------------
// Deterministic flattening + CSV export.
// ---------------------------------------------------------------------------

export interface ReportCsvRow {
  section: string;
  field: string;
  value: string;
}

function formatPrimitive(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'Not available';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'bigint') return value.toString();
  return 'Not available';
}

function safeJsonCell(value: unknown): string {
  try {
    const serialized = JSON.stringify(value);
    if (!serialized) return 'Not available';
    return serialized.length > MAX_JSON_CELL_LENGTH
      ? `${serialized.slice(0, MAX_JSON_CELL_LENGTH)}…`
      : serialized;
  } catch {
    return 'Not available';
  }
}

function flattenValue(
  section: string,
  field: string,
  value: unknown,
  rows: ReportCsvRow[],
  depth: number
): void {
  if (value === null || value === undefined) {
    rows.push({ section, field: field || '(value)', value: 'Not available' });
    return;
  }
  if (typeof value === 'string') {
    rows.push({ section, field: field || '(value)', value: value === '' ? 'Not available' : value });
    return;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    rows.push({ section, field: field || '(value)', value: formatPrimitive(value) });
    return;
  }
  if (depth >= MAX_FLATTEN_DEPTH) {
    rows.push({ section, field: field || '(value)', value: safeJsonCell(value) });
    return;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      rows.push({ section, field: field || '(value)', value: 'None reported' });
      return;
    }
    value.forEach((entry, index) => {
      const nextField = field ? `${field}[${index + 1}]` : `[${index + 1}]`;
      flattenValue(section, nextField, entry, rows, depth + 1);
    });
    return;
  }
  if (isPlainRecord(value)) {
    const entries = Object.entries(value).filter(([, entry]) => entry !== undefined);
    if (entries.length === 0) {
      rows.push({ section, field: field || '(value)', value: 'None reported' });
      return;
    }
    for (const [key, entry] of entries) {
      const nextField = field ? `${field}.${key}` : key;
      flattenValue(section, nextField, entry, rows, depth + 1);
    }
    return;
  }
  rows.push({ section, field: field || '(value)', value: formatPrimitive(value) });
}

export function flattenReportDocument(document: ReportDocument): Array<{
  section: string;
  rows: ReportCsvRow[];
}> {
  const sections: Array<{ section: string; value: unknown }> = [
    {
      section: 'Metadata',
      value: {
        export_version: document.export_version,
        report_kind: document.report_kind,
        report_label: document.report_label,
        generated_at: document.generated_at,
      },
    },
    { section: 'Project', value: document.project },
    {
      section: 'Attempt',
      value:
        document.attempt ??
        { note: 'Not linked to a specific feasibility attempt. Latest project-level record is used.' },
    },
    {
      section: 'Immutable Inputs',
      value:
        document.inputs_snapshot ??
        { note: 'No immutable attempt input snapshot is linked to this report.' },
    },
    { section: 'Disclosures', value: document.disclosures },
    { section: 'Report', value: document.report },
  ];
  return sections.map(({ section, value }) => {
    const rows: ReportCsvRow[] = [];
    flattenValue(section, '', value, rows, 0);
    return { section, rows };
  });
}

export function renderReportCsv(document: ReportDocument): string {
  const rows: ReportCsvRow[] = [{ section: 'Section', field: 'Field', value: 'Value' }];
  const sections = flattenReportDocument(document);
  for (const section of sections) {
    for (const row of section.rows) rows.push(row);
  }
  const body = rows
    .map((row) =>
      [escapeCsvCell(row.section), escapeCsvCell(row.field), escapeCsvCell(row.value)].join(',')
    )
    .join('\r\n')
    .concat('\r\n');
  return CSV_BOM + body;
}

// ---------------------------------------------------------------------------
// Print-ready HTML export.
// ---------------------------------------------------------------------------

export function escapeReportHtml(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderSectionTable(section: string, rows: ReportCsvRow[]): string {
  const body = rows
    .map(
      (row) =>
        `<tr><th scope="row">${escapeReportHtml(row.field)}</th><td>${escapeReportHtml(row.value)}</td></tr>`
    )
    .join('\n');
  return [
    `<section class="report-section">`,
    `<h2>${escapeReportHtml(section)}</h2>`,
    `<table><thead><tr><th scope="col">Field</th><th scope="col">Value</th></tr></thead>`,
    `<tbody>`,
    body,
    `</tbody></table>`,
    `</section>`,
  ].join('\n');
}

export function renderReportPrintHtml(document: ReportDocument): string {
  const projectTitle = document.project.title ?? 'Untitled project';
  const title = `${document.report_label} Feasibility Report — ${projectTitle}`;
  const isPreliminary = document.report_kind === 'preliminary';
  const bannerDetail = isPreliminary
    ? 'PRELIMINARY — input-readiness only. No market data, competitor analysis or ML prediction was used. This is not a market-validated feasibility score.'
    : 'DETAILED — provisional multi-criteria decision analysis / limited-data report. Weights, data freshness and missing-data disclosures apply.';
  const staleBanner = document.disclosures.stale
    ? `<div class="notice notice-warning"><strong>Stale or incomplete data disclosure:</strong> ${escapeReportHtml(
        document.disclosures.stale_reasons.join(' ')
      )}</div>`
    : '';
  const attemptBanner = document.disclosures.attempt_disclosure
    ? `<div class="notice"><strong>Attempt disclosure:</strong> ${escapeReportHtml(
        document.disclosures.attempt_disclosure
      )}</div>`
    : '';
  const disclaimerBanner = document.disclosures.disclaimer
    ? `<div class="notice"><strong>Disclaimer:</strong> ${escapeReportHtml(
        document.disclosures.disclaimer
      )}</div>`
    : '';
  const sectionsHtml = flattenReportDocument(document)
    .map((section) => renderSectionTable(section.section, section.rows))
    .join('\n');

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    `<title>${escapeReportHtml(title)}</title>`,
    '<style>',
    '@page { margin: 16mm; }',
    'body { font-family: Arial, Helvetica, sans-serif; color: #111827; margin: 0; padding: 24px; line-height: 1.45; font-size: 12px; }',
    'h1 { font-size: 22px; margin: 0 0 4px; }',
    'h2 { font-size: 15px; margin: 24px 0 8px; padding-bottom: 4px; border-bottom: 1px solid #d1d5db; }',
    '.meta { color: #4b5563; font-size: 11px; margin-bottom: 12px; }',
    '.banner { padding: 10px 12px; border-radius: 6px; margin: 12px 0; border: 1px solid #111827; }',
    '.banner-preliminary { background: #fef3c7; border-color: #b45309; }',
    '.banner-detailed { background: #e0f2fe; border-color: #0369a1; }',
    '.notice { padding: 8px 10px; border: 1px solid #d1d5db; border-radius: 6px; margin: 8px 0; background: #f9fafb; }',
    '.notice-warning { background: #fef2f2; border-color: #b91c1c; }',
    'table { width: 100%; border-collapse: collapse; table-layout: fixed; }',
    'th, td { border: 1px solid #d1d5db; padding: 5px 7px; text-align: left; vertical-align: top; word-break: break-word; }',
    'th { background: #f3f4f6; font-weight: 600; }',
    'thead th { background: #e5e7eb; }',
    '.report-section { page-break-inside: auto; }',
    'tr { page-break-inside: avoid; }',
    '@media print { body { padding: 0; } .no-print { display: none; } }',
    '</style>',
    '</head>',
    '<body>',
    `<h1>${escapeReportHtml(document.report_label)} Feasibility Report</h1>`,
    `<div class="meta">Project: ${escapeReportHtml(projectTitle)} &bull; Export version: ${escapeReportHtml(
      document.export_version
    )} &bull; Generated: ${escapeReportHtml(document.generated_at)}${
      document.attempt
        ? ` &bull; Attempt #${escapeReportHtml(document.attempt.attempt_number ?? 'N/A')}`
        : ' &bull; No attempt linked'
    }</div>`,
    `<div class="banner ${isPreliminary ? 'banner-preliminary' : 'banner-detailed'}"><strong>${escapeReportHtml(
      document.report_label
    )}</strong> — ${escapeReportHtml(bannerDetail)}</div>`,
    disclaimerBanner,
    staleBanner,
    attemptBanner,
    sectionsHtml,
    '</body>',
    '</html>',
  ].join('\n');
}

export function serializeReportDocument(
  document: ReportDocument,
  format: ReportExportFormat
): string {
  if (format === 'csv') return renderReportCsv(document);
  if (format === 'print') return renderReportPrintHtml(document);
  return `${JSON.stringify(document, null, 2)}\n`;
}

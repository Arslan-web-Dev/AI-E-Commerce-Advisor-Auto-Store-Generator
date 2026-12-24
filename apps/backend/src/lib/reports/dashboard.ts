/**
 * Entrepreneur dashboard metrics + admin feasibility inspection (Phase B5 / D-05).
 *
 * Pure aggregation over `projects` and `feasibility_attempts` rows. No database
 * calls live here; route handlers query with forced RLS and pass the rows in.
 * Attempts are defensively filtered to the visible project set so an owner can
 * never see another entrepreneur's attempt metrics even if a caller passes
 * unscoped rows.
 */

import {
  FRESHNESS_DISCLOSURE,
  MISSING_DATA_DISCLOSURE,
  isPlainRecord,
  readBoolean,
  readNumber,
  readString,
  readStringList,
  uniqueStrings,
} from './feasibility-reports';

export const DASHBOARD_METRICS_VERSION = 'dashboard-metrics-v1' as const;

export type DashboardScope = 'owner' | 'admin';

const PROJECT_STATUSES = [
  'draft',
  'preliminary_ready',
  'submitted',
  'analyzing',
  'completed',
  'failed',
] as const;

const ATTEMPT_STATUS_KEYS = [
  'draft',
  'preliminary_ready',
  'submitted',
  'analyzing',
  'completed',
  'failed',
] as const;

export interface DashboardAttemptSummary {
  id: string;
  project_id: string;
  attempt_number: number | null;
  status: string;
  analysis_version: string | null;
  category: string | null;
  target_location: string | null;
  city: string | null;
  created_at: string | null;
  confirmed_at: string | null;
  submitted_at: string | null;
  completed_at: string | null;
  failed_at: string | null;
  failure_reason: string | null;
  report_version: number | null;
  preliminary_score: number | null;
  preliminary_label: string | null;
  detailed_score: number | null;
  classification: string | null;
  scoring_mode: string | null;
  risk_level: string | null;
  has_stale_data: boolean;
  missing_data_count: number;
  missing_data_items: string[];
  has_preliminary: boolean;
  has_detailed: boolean;
  has_advisory: boolean;
}

export interface DashboardProjectSummary {
  id: string;
  owner_id: string | null;
  title: string | null;
  category: string | null;
  custom_category: string | null;
  target_location: string | null;
  city: string | null;
  district: string | null;
  region: string | null;
  status: string;
  created_at: string | null;
  updated_at: string | null;
  submitted_at: string | null;
  attempt_count: number;
  latest_attempt: DashboardAttemptSummary | null;
  has_preliminary_report: boolean;
  has_detailed_report: boolean;
  has_advisory_report: boolean;
  has_stale_data: boolean;
  missing_data_count: number;
  needs_attention: boolean;
  attention_reasons: string[];
}

export interface DashboardTotals {
  projects: number;
  projects_by_status: Record<string, number>;
  attempts: number;
  attempts_by_status: Record<string, number>;
  projects_with_attempts: number;
  projects_without_attempts: number;
  projects_needing_attention: number;
  projects_awaiting_confirmation: number;
  projects_with_failed_attempts: number;
  projects_with_stale_data: number;
  projects_with_missing_data: number;
  stale_attempts: number;
  attempts_with_missing_data: number;
  unique_missing_data_items: number;
  preliminary_reports_available: number;
  detailed_reports_available: number;
  advisory_reports_available: number;
}

export interface DashboardDisclosures {
  attempts_unavailable: boolean;
  freshness_note: string;
  missing_data_note: string;
  scope_note: string;
  attempts_unavailable_note: string | null;
}

export interface DashboardMetrics {
  version: typeof DASHBOARD_METRICS_VERSION;
  scope: DashboardScope;
  generated_at: string;
  attempts_unavailable: boolean;
  totals: DashboardTotals;
  projects: DashboardProjectSummary[];
  disclosures: DashboardDisclosures;
}

export interface AdminInspectionProject extends DashboardProjectSummary {
  attempts: DashboardAttemptSummary[];
}

export interface AdminInspection {
  version: typeof DASHBOARD_METRICS_VERSION;
  scope: 'admin';
  generated_at: string;
  attempts_unavailable: boolean;
  sampled: boolean;
  totals: DashboardTotals;
  projects: AdminInspectionProject[];
  disclosures: DashboardDisclosures;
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

function compareAttemptsDesc(a: DashboardAttemptSummary, b: DashboardAttemptSummary): number {
  const numDiff = (b.attempt_number ?? 0) - (a.attempt_number ?? 0);
  if (numDiff !== 0) return numDiff;
  const createdDiff = (parseTimestamp(b.created_at) ?? 0) - (parseTimestamp(a.created_at) ?? 0);
  if (createdDiff !== 0) return createdDiff;
  return b.id.localeCompare(a.id);
}

function compareProjectsDesc(a: DashboardProjectSummary, b: DashboardProjectSummary): number {
  const updatedDiff = (parseTimestamp(b.updated_at) ?? 0) - (parseTimestamp(a.updated_at) ?? 0);
  if (updatedDiff !== 0) return updatedDiff;
  const createdDiff = (parseTimestamp(b.created_at) ?? 0) - (parseTimestamp(a.created_at) ?? 0);
  if (createdDiff !== 0) return createdDiff;
  return a.id.localeCompare(b.id);
}

function normalizeAttemptSummary(
  attempt: Record<string, unknown>,
  generatedAt: string
): DashboardAttemptSummary | null {
  const id = readString(attempt.id);
  const projectId = readString(attempt.project_id);
  if (!id || !projectId) return null;

  const preliminaryResult = isPlainRecord(attempt.preliminary_result)
    ? attempt.preliminary_result
    : null;
  const detailedResult = isPlainRecord(attempt.detailed_result) ? attempt.detailed_result : null;
  const freshness = isPlainRecord(attempt.freshness) ? attempt.freshness : null;

  const staleFlag = freshness ? readBoolean(freshness.has_stale_data) ?? false : false;
  const expiresMs = freshness ? parseTimestamp(freshness.snapshot_expires_at) : null;
  const generatedMs = parseTimestamp(generatedAt) ?? Date.now();
  const expired = expiresMs !== null && expiresMs < generatedMs;
  const validationStatus = freshness ? readString(freshness.snapshot_validation_status) : null;
  const incompleteSnapshot =
    validationStatus === 'partial' || validationStatus === 'empty' || validationStatus === 'invalid';

  const missingDataItems = Array.isArray(attempt.missing_data)
    ? readStringList(attempt.missing_data)
    : [];

  const hasPreliminary = Boolean(
    readString(attempt.preliminary_assessment_id) || preliminaryResult
  );
  const hasDetailed = Boolean(readString(attempt.feasibility_report_id) || detailedResult);
  const hasAdvisory = Boolean(readString(attempt.advisory_report_id));

  return {
    id,
    project_id: projectId,
    attempt_number: readNumber(attempt.attempt_number),
    status: readString(attempt.status) ?? 'draft',
    analysis_version: readString(attempt.analysis_version),
    category: readString(attempt.confirmed_category) ?? readString(attempt.category),
    target_location: readString(attempt.target_location),
    city: readString(attempt.city),
    created_at: readString(attempt.created_at),
    confirmed_at: readString(attempt.confirmed_at),
    submitted_at: readString(attempt.submitted_at),
    completed_at: readString(attempt.completed_at),
    failed_at: readString(attempt.failed_at),
    failure_reason: readString(attempt.failure_reason),
    report_version: readNumber(attempt.report_version),
    preliminary_score: preliminaryResult ? readNumber(preliminaryResult.score) : null,
    preliminary_label: preliminaryResult
      ? readString(preliminaryResult.label) ?? 'PRELIMINARY'
      : null,
    detailed_score: detailedResult ? readNumber(detailedResult.score_value) : null,
    classification: detailedResult ? readString(detailedResult.classification) : null,
    scoring_mode: detailedResult ? readString(detailedResult.scoring_mode) : null,
    risk_level: detailedResult ? readString(detailedResult.risk_level) : null,
    has_stale_data: staleFlag || expired || incompleteSnapshot,
    missing_data_count: missingDataItems.length,
    missing_data_items: missingDataItems,
    has_preliminary: hasPreliminary,
    has_detailed: hasDetailed,
    has_advisory: hasAdvisory,
  };
}

function buildAttentionReasons(
  project: Record<string, unknown>,
  linkedAttempts: DashboardAttemptSummary[],
  latest: DashboardAttemptSummary | null,
  attemptsUnavailable: boolean
): string[] {
  const reasons: string[] = [];
  const projectStatus = readString(project.status) ?? 'draft';

  if (linkedAttempts.length === 0) {
    if (!attemptsUnavailable) reasons.push('no_attempt_linked');
    if (projectStatus === 'preliminary_ready') reasons.push('awaiting_confirmation');
    if (projectStatus === 'submitted' || projectStatus === 'analyzing') {
      reasons.push('analysis_in_progress');
    }
    if (projectStatus === 'failed') reasons.push('project_failed');
    return reasons;
  }

  if (latest) {
    if (latest.status === 'failed') reasons.push('failed_attempt');
    if (latest.status === 'draft') reasons.push('draft_attempt');
    if (latest.status === 'preliminary_ready') reasons.push('awaiting_confirmation');
    if (latest.status === 'submitted' || latest.status === 'analyzing') {
      reasons.push('analysis_in_progress');
    }
    if (latest.status === 'completed' && !latest.has_detailed) {
      reasons.push('detailed_report_missing');
    }
    if (latest.has_stale_data) reasons.push('stale_snapshot');
    if (latest.missing_data_count > 0) reasons.push('missing_data');
  }
  if (
    projectStatus === 'preliminary_ready' &&
    !reasons.includes('awaiting_confirmation') &&
    latest?.status !== 'completed' &&
    latest?.status !== 'failed'
  ) {
    reasons.push('awaiting_confirmation');
  }
  return uniqueStrings(reasons);
}

function buildProjectSummary(
  project: Record<string, unknown>,
  linkedAttempts: DashboardAttemptSummary[],
  attemptsUnavailable: boolean
): DashboardProjectSummary {
  const id = readString(project.id) ?? '';
  const sortedAttempts = [...linkedAttempts].sort(compareAttemptsDesc);
  const latest = sortedAttempts[0] ?? null;
  const attentionReasons = buildAttentionReasons(
    project,
    sortedAttempts,
    latest,
    attemptsUnavailable
  );
  const projectStatus = readString(project.status) ?? 'draft';
  const hasPreliminary =
    sortedAttempts.some((attempt) => attempt.has_preliminary) ||
    Boolean(readString(project.preliminary_assessment_id)) ||
    projectStatus === 'preliminary_ready';
  const hasDetailed =
    sortedAttempts.some((attempt) => attempt.has_detailed) ||
    Boolean(readString(project.report_id)) ||
    projectStatus === 'completed';
  const hasAdvisory = sortedAttempts.some((attempt) => attempt.has_advisory);

  return {
    id,
    owner_id: readString(project.owner_id),
    title: readString(project.title),
    category: readString(project.category),
    custom_category: readString(project.custom_category),
    target_location: readString(project.target_location),
    city: readString(project.city),
    district: readString(project.district),
    region: readString(project.region),
    status: projectStatus,
    created_at: readString(project.created_at),
    updated_at: readString(project.updated_at),
    submitted_at: readString(project.submitted_at),
    attempt_count: sortedAttempts.length,
    latest_attempt: latest,
    has_preliminary_report: hasPreliminary,
    has_detailed_report: hasDetailed,
    has_advisory_report: hasAdvisory,
    has_stale_data: latest ? latest.has_stale_data : false,
    missing_data_count: latest ? latest.missing_data_count : 0,
    needs_attention: attentionReasons.length > 0,
    attention_reasons: attentionReasons,
  };
}

function buildDisclosures(
  scope: DashboardScope,
  attemptsUnavailable: boolean
): DashboardDisclosures {
  return {
    attempts_unavailable: attemptsUnavailable,
    freshness_note: FRESHNESS_DISCLOSURE,
    missing_data_note: MISSING_DATA_DISCLOSURE,
    scope_note:
      scope === 'admin'
        ? 'Admin scope: includes projects and feasibility attempts across all entrepreneurs.'
        : 'Owner scope: includes only projects and feasibility attempts owned by the signed-in entrepreneur.',
    attempts_unavailable_note: attemptsUnavailable
      ? 'Feasibility attempt history is not available on this deployment; attempt totals are reported as zero and project status reflects the project record only.'
      : null,
  };
}

function buildTotals(
  projectSummaries: DashboardProjectSummary[],
  linkedAttempts: DashboardAttemptSummary[],
  attemptsUnavailable: boolean
): DashboardTotals {
  const projectsByStatus: Record<string, number> = {};
  for (const status of PROJECT_STATUSES) projectsByStatus[status] = 0;
  for (const project of projectSummaries) {
    projectsByStatus[project.status] = (projectsByStatus[project.status] ?? 0) + 1;
  }

  const attemptsByStatus: Record<string, number> = {};
  for (const status of ATTEMPT_STATUS_KEYS) attemptsByStatus[status] = 0;
  for (const attempt of linkedAttempts) {
    attemptsByStatus[attempt.status] = (attemptsByStatus[attempt.status] ?? 0) + 1;
  }

  const attemptsByProject = new Map<string, DashboardAttemptSummary[]>();
  for (const attempt of linkedAttempts) {
    const list = attemptsByProject.get(attempt.project_id) ?? [];
    list.push(attempt);
    attemptsByProject.set(attempt.project_id, list);
  }

  const missingItems = new Set<string>();
  for (const attempt of linkedAttempts) {
    for (const item of attempt.missing_data_items) missingItems.add(item);
  }

  let projectsWithAttempts = 0;
  let projectsWithoutAttempts = 0;
  let projectsNeedingAttention = 0;
  let projectsAwaitingConfirmation = 0;
  let projectsWithFailedAttempts = 0;
  let projectsWithStaleData = 0;
  let projectsWithMissingData = 0;
  let preliminaryReports = 0;
  let detailedReports = 0;
  let advisoryReports = 0;

  for (const project of projectSummaries) {
    if (project.attempt_count > 0) projectsWithAttempts += 1;
    else if (!attemptsUnavailable) projectsWithoutAttempts += 1;
    if (project.needs_attention) projectsNeedingAttention += 1;
    if (project.attention_reasons.includes('awaiting_confirmation')) projectsAwaitingConfirmation += 1;
    if (project.has_preliminary_report) preliminaryReports += 1;
    if (project.has_detailed_report) detailedReports += 1;
    if (project.has_advisory_report) advisoryReports += 1;
    if (project.has_stale_data) projectsWithStaleData += 1;
    if (project.missing_data_count > 0) projectsWithMissingData += 1;
    const projectAttempts = attemptsByProject.get(project.id) ?? [];
    if (projectAttempts.some((attempt) => attempt.status === 'failed')) {
      projectsWithFailedAttempts += 1;
    }
  }

  return {
    projects: projectSummaries.length,
    projects_by_status: projectsByStatus,
    attempts: linkedAttempts.length,
    attempts_by_status: attemptsByStatus,
    projects_with_attempts: projectsWithAttempts,
    projects_without_attempts: projectsWithoutAttempts,
    projects_needing_attention: projectsNeedingAttention,
    projects_awaiting_confirmation: projectsAwaitingConfirmation,
    projects_with_failed_attempts: projectsWithFailedAttempts,
    projects_with_stale_data: projectsWithStaleData,
    projects_with_missing_data: projectsWithMissingData,
    stale_attempts: linkedAttempts.filter((attempt) => attempt.has_stale_data).length,
    attempts_with_missing_data: linkedAttempts.filter((attempt) => attempt.missing_data_count > 0)
      .length,
    unique_missing_data_items: missingItems.size,
    preliminary_reports_available: preliminaryReports,
    detailed_reports_available: detailedReports,
    advisory_reports_available: advisoryReports,
  };
}

interface PreparedScope {
  generatedAt: string;
  projectSummaries: DashboardProjectSummary[];
  projectsWithAttempts: Array<{ summary: DashboardProjectSummary; attempts: DashboardAttemptSummary[] }>;
  linkedAttempts: DashboardAttemptSummary[];
}

function prepareScope(input: {
  projects: unknown[];
  attempts?: unknown[];
  scope: DashboardScope;
  viewerId?: string | null;
  attemptsUnavailable?: boolean;
  generatedAt?: Date | string;
}): PreparedScope {
  const generatedAt = toIsoNow(input.generatedAt);
  const attemptsUnavailable = Boolean(input.attemptsUnavailable);
  const viewerId = readString(input.viewerId);

  const projectRows = (Array.isArray(input.projects) ? input.projects : []).filter(
    (row): row is Record<string, unknown> => isPlainRecord(row) && Boolean(readString(row.id))
  );
  const visibleProjects =
    input.scope === 'owner' && viewerId
      ? projectRows.filter((row) => readString(row.owner_id) === viewerId)
      : projectRows;
  const visibleIds = new Set(visibleProjects.map((row) => readString(row.id) as string));

  const attemptRows = (Array.isArray(input.attempts) ? input.attempts : []).filter(
    (row): row is Record<string, unknown> => isPlainRecord(row)
  );
  const linkedAttempts: DashboardAttemptSummary[] = [];
  const attemptsByProject = new Map<string, DashboardAttemptSummary[]>();
  for (const row of attemptRows) {
    const summary = normalizeAttemptSummary(row, generatedAt);
    if (!summary) continue;
    if (!visibleIds.has(summary.project_id)) continue;
    if (input.scope === 'owner' && viewerId) {
      const ownerId = readString(row.owner_id);
      if (ownerId && ownerId !== viewerId) continue;
    }
    linkedAttempts.push(summary);
    const list = attemptsByProject.get(summary.project_id) ?? [];
    list.push(summary);
    attemptsByProject.set(summary.project_id, list);
  }

  const projectSummaries = visibleProjects
    .map((row) => {
      const id = readString(row.id) as string;
      return buildProjectSummary(row, attemptsByProject.get(id) ?? [], attemptsUnavailable);
    })
    .sort(compareProjectsDesc);

  const projectsWithAttempts = projectSummaries.map((summary) => ({
    summary,
    attempts: (attemptsByProject.get(summary.id) ?? []).sort(compareAttemptsDesc),
  }));

  return { generatedAt, projectSummaries, projectsWithAttempts, linkedAttempts };
}

export interface BuildDashboardMetricsInput {
  projects: unknown[];
  attempts?: unknown[];
  scope: DashboardScope;
  viewerId?: string | null;
  attemptsUnavailable?: boolean;
  generatedAt?: Date | string;
}

export function buildDashboardMetrics(input: BuildDashboardMetricsInput): DashboardMetrics {
  const attemptsUnavailable = Boolean(input.attemptsUnavailable);
  const prepared = prepareScope({
    projects: input.projects,
    attempts: attemptsUnavailable ? [] : input.attempts,
    scope: input.scope,
    viewerId: input.viewerId,
    attemptsUnavailable,
    generatedAt: input.generatedAt,
  });

  return {
    version: DASHBOARD_METRICS_VERSION,
    scope: input.scope,
    generated_at: prepared.generatedAt,
    attempts_unavailable: attemptsUnavailable,
    totals: buildTotals(prepared.projectSummaries, prepared.linkedAttempts, attemptsUnavailable),
    projects: prepared.projectSummaries,
    disclosures: buildDisclosures(input.scope, attemptsUnavailable),
  };
}

export interface BuildAdminInspectionInput {
  projects: unknown[];
  attempts?: unknown[];
  attemptsUnavailable?: boolean;
  generatedAt?: Date | string;
  sampled?: boolean;
}

export function buildAdminInspection(input: BuildAdminInspectionInput): AdminInspection {
  const attemptsUnavailable = Boolean(input.attemptsUnavailable);
  const prepared = prepareScope({
    projects: input.projects,
    attempts: attemptsUnavailable ? [] : input.attempts,
    scope: 'admin',
    attemptsUnavailable,
    generatedAt: input.generatedAt,
  });

  return {
    version: DASHBOARD_METRICS_VERSION,
    scope: 'admin',
    generated_at: prepared.generatedAt,
    attempts_unavailable: attemptsUnavailable,
    sampled: Boolean(input.sampled),
    totals: buildTotals(prepared.projectSummaries, prepared.linkedAttempts, attemptsUnavailable),
    projects: prepared.projectsWithAttempts.map(({ summary, attempts }) => ({
      ...summary,
      attempts,
    })),
    disclosures: buildDisclosures('admin', attemptsUnavailable),
  };
}

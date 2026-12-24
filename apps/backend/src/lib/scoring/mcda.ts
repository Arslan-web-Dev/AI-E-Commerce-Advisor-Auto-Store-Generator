import type { SupabaseClient } from '@supabase/supabase-js';
import type { EngineeredVector } from '@/types/feature-processing';
import type { RiskThresholds } from '@/lib/ml/scoring-contract';
import {
  DEFAULT_RISK_THRESHOLDS,
  LIMITED_DATA_DISCLAIMER,
  PROVISIONAL_DISCLAIMER,
  classifyFeasibility,
  classifyRisk,
  riskThresholdsFromConfig,
  roundFeasibilityScore,
} from '@/lib/ml/scoring-contract';
import {
  asAttemptSupabase,
  getAttempt,
  syncAttemptAfterFeasibility,
} from '@/lib/attempts/feasibility-attempt';

export const DEFAULT_MCDA_CONFIG = {
  version: 'v1.0-mcda',
  weights: {
    budget_ratio: 0.30,
    avg_demand: 0.25,
    category_saturation_inverse: 0.20, // 1.0 - saturation
    trend_slope: 0.15, // mapped from [-1, 1] to [0, 1]
    ecommerce_growth: 0.10,
  },
};

export type ScoringMode = 'supervised_model' | 'provisional_mcda' | 'unavailable';
export type Classification = 'High Feasibility' | 'Medium Feasibility' | 'Low Feasibility' | 'Not Feasible';

/** OI-6 is open, so no supervised model may be served as a production score. */
const OI6_SERVING_DISCLAIMER =
  ' OI-6 blocks supervised ML serving; this provisional MCDA index is not production ML.';

function reportDisclaimer(): string {
  return `${LIMITED_DATA_DISCLAIMER} ${PROVISIONAL_DISCLAIMER}${OI6_SERVING_DISCLAIMER}`;
}

/** Backwards-compatible classifier that now uses the SRS threshold contract. */
export function classifyScore(
  score: number,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS
): Classification {
  return classifyFeasibility(score, thresholds);
}

export interface MCDAExplanation {
  feature: string;
  /** Null is explicit: the source was unavailable or out of scope. */
  value: number | null;
  weight: number;
  contribution: number;
  note: string;
  available: boolean;
}

export interface MCDAResult {
  score: number | null;
  explanations: MCDAExplanation[];
  missing_drivers: string[];
  version: string;
  mode: ScoringMode;
}

/**
 * Provisional index over *available* drivers only. Missing drivers contribute
 * zero weight and are disclosed; they are never replaced with neutral values.
 */
export function calculateProvisionalMCDA(
  engineeredVector: EngineeredVector,
  config = DEFAULT_MCDA_CONFIG
): MCDAResult {
  const explanations: MCDAExplanation[] = [];
  const missing_drivers: string[] = [];
  let score = 0;
  let totalWeightUsed = 0;

  const addDriver = (
    feature: string,
    value: number | null,
    weight: number,
    availableNote: string,
    unavailableNote: string
  ) => {
    if (value === null || !Number.isFinite(value)) {
      missing_drivers.push(feature);
      explanations.push({
        feature,
        value: null,
        weight,
        contribution: 0,
        note: unavailableNote,
        available: false,
      });
      return;
    }
    const bounded = Math.max(0, Math.min(1, value));
    score += bounded * weight;
    totalWeightUsed += weight;
    explanations.push({
      feature,
      value: bounded,
      weight,
      contribution: bounded * weight,
      note: availableNote,
      available: true,
    });
  };

  addDriver(
    'Budget Coverage',
    engineeredVector.norm_budget_ratio ?? null,
    config.weights.budget_ratio,
    'Sufficient budget improves feasibility.',
    'Budget ratio unavailable; excluded from the index.'
  );
  addDriver(
    'Average Demand',
    engineeredVector.norm_avg_demand ?? null,
    config.weights.avg_demand,
    'Based on an in-scope search volume trend.',
    'In-scope demand trend unavailable; excluded from the index.'
  );
  const saturation = engineeredVector.norm_category_saturation;
  addDriver(
    'Market Saturation (Inverse)',
    saturation === null || saturation === undefined ? null : Math.max(0, 1.0 - saturation),
    config.weights.category_saturation_inverse,
    'Lower saturation increases feasibility.',
    'Saturation unavailable; excluded from the index.'
  );
  const trendScore = engineeredVector.trend_slope_score;
  addDriver(
    'Demand Trend',
    trendScore === null || trendScore === undefined ? null : (trendScore + 1.0) / 2.0,
    config.weights.trend_slope,
    trendScore !== null && trendScore !== undefined && trendScore > 0 ? 'Growing trend.' :
      trendScore !== null && trendScore !== undefined && trendScore < 0 ? 'Declining trend.' : 'Stable trend.',
    'Trend direction unavailable; excluded from the index.'
  );
  addDriver(
    'E-commerce Growth',
    engineeredVector.norm_ecommerce_growth ?? null,
    config.weights.ecommerce_growth,
    'Macro market growth factor.',
    'Growth observation unavailable; excluded from the index.'
  );

  if (totalWeightUsed <= 0) {
    return {
      score: null,
      explanations,
      missing_drivers,
      version: config.version,
      mode: 'unavailable' as ScoringMode,
    };
  }

  const boundedScore = Math.max(0, Math.min(1, score / totalWeightUsed));
  return {
    score: boundedScore,
    explanations,
    missing_drivers,
    version: config.version,
    mode: 'provisional_mcda' as ScoringMode,
  };
}

/** Reads and validates FR-4.8 thresholds; invalid configuration fails closed. */
export async function loadScoringThresholds(
  supabase: SupabaseClient
): Promise<{ thresholds?: RiskThresholds; error?: string; status?: number }> {
  const { data, error } = await supabase
    .from('system_config')
    .select('payload')
    .eq('config_key', 'scoring_thresholds')
    .maybeSingle();

  if (error) {
    return { error: `Unable to read scoring thresholds: ${error.message}`, status: 500 };
  }
  if (!data) {
    return { thresholds: DEFAULT_RISK_THRESHOLDS };
  }
  try {
    return {
      thresholds: riskThresholdsFromConfig(
        data.payload,
        DEFAULT_RISK_THRESHOLDS.version
      ),
    };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : 'Invalid scoring threshold configuration.',
      status: 422,
    };
  }
}

function buildUnavailableReport(
  projectId: string,
  processingRunId: string,
  thresholds: RiskThresholds,
  reason: string,
  missingDrivers: string[] = [],
  references?: {
    aggregation_run_id: string | null;
    aggregation_snapshot_id: string | null;
    report_metadata: Record<string, unknown>;
    snapshot_disclosures: Record<string, unknown>;
  }
) {
  const disclaimer = reportDisclaimer();
  return {
    project_id: projectId,
    processing_run_id: processingRunId,
    aggregation_run_id: references?.aggregation_run_id ?? null,
    aggregation_snapshot_id: references?.aggregation_snapshot_id ?? null,
    report_metadata: references?.report_metadata ?? {},
    scoring_mode: 'unavailable',
    score_value: null,
    classification: null,
    risk_level: null,
    model_version: 'unavailable',
    threshold_version: thresholds.version,
    status: 'completed',
    evaluation_metrics: {
      status: 'not_applicable',
      reason: 'No score was computed; no supervised model was trained or evaluated.',
    },
    training_provenance: {
      scoring_mode: 'unavailable',
      label_approval_status: 'BLOCKED',
      oi_id: 'OI-6',
      artifact: null,
    },
    disclaimer,
    explanations: {
      reason,
      missing_drivers: missingDrivers,
      configuration_version: DEFAULT_MCDA_CONFIG.version,
      threshold_version: thresholds.version,
      risk_label: null,
      disclaimer,
      label_approval_status: 'BLOCKED',
      aggregation_run_id: references?.aggregation_run_id ?? null,
      aggregation_snapshot_id: references?.aggregation_snapshot_id ?? null,
      snapshot_disclosures: references?.snapshot_disclosures ?? {},
    },
  };
}

/** Snapshot metadata used to version and disclose each detailed report. */
async function loadAggregationSnapshotMeta(
  supabase: SupabaseClient,
  snapshotId: string | null
): Promise<{ snapshot: Record<string, unknown> | null }> {
  if (!snapshotId) return { snapshot: null };
  try {
    const { data, error } = await supabase
      .from('aggregation_snapshots')
      .select('*')
      .eq('id', snapshotId)
      .maybeSingle();
    if (error) return { snapshot: null };
    return { snapshot: (data as Record<string, unknown> | null) ?? null };
  } catch {
    // Pre-B3 schema (or a non-ledger test double): version metadata still
    // carries the exact run/snapshot ids recorded on the processing run.
    return { snapshot: null };
  }
}

function buildReportReferences(input: {
  aggregationRunId: string | null;
  aggregationSnapshotId: string | null;
  snapshot: Record<string, unknown> | null;
}): {
  aggregation_run_id: string | null;
  aggregation_snapshot_id: string | null;
  report_metadata: Record<string, unknown>;
  snapshot_disclosures: Record<string, unknown>;
} {
  const snapshot = input.snapshot;
  const freshnessSummary =
    snapshot && snapshot.freshness_summary && typeof snapshot.freshness_summary === 'object'
      ? (snapshot.freshness_summary as Record<string, unknown>)
      : {};
  const missingData = Array.isArray(snapshot?.missing_data)
    ? (snapshot?.missing_data as unknown[]).map(String)
    : [];
  const warnings = Array.isArray(snapshot?.warnings)
    ? (snapshot?.warnings as unknown[]).map(String)
    : [];
  const hasStaleData = snapshot?.has_stale_data === true;
  const reportMetadata = {
    aggregation_run_id: input.aggregationRunId,
    aggregation_snapshot_id: input.aggregationSnapshotId,
    snapshot_scope_key: typeof snapshot?.scope_key === 'string' ? snapshot.scope_key : null,
    snapshot_validation_status:
      typeof snapshot?.validation_status === 'string' ? snapshot.validation_status : null,
    snapshot_activated_at:
      typeof snapshot?.activated_at === 'string' ? snapshot.activated_at : null,
    snapshot_expires_at:
      typeof snapshot?.expires_at === 'string' ? snapshot.expires_at : null,
    snapshot_freshness_summary: freshnessSummary,
    snapshot_missing_data: missingData,
    snapshot_warnings: warnings,
    has_stale_data: hasStaleData,
    generated_at: new Date().toISOString(),
  };
  const snapshotDisclosures = {
    aggregation_run_id: input.aggregationRunId,
    aggregation_snapshot_id: input.aggregationSnapshotId,
    freshness_summary: freshnessSummary,
    missing_data: missingData,
    warnings,
    has_stale_data: hasStaleData,
    validation_status:
      typeof snapshot?.validation_status === 'string' ? snapshot.validation_status : null,
    activated_at: typeof snapshot?.activated_at === 'string' ? snapshot.activated_at : null,
    expires_at: typeof snapshot?.expires_at === 'string' ? snapshot.expires_at : null,
  };
  return {
    aggregation_run_id: input.aggregationRunId,
    aggregation_snapshot_id: input.aggregationSnapshotId,
    report_metadata: reportMetadata,
    snapshot_disclosures: snapshotDisclosures,
  };
}

function isMissingVersioningColumnError(
  error: { message?: string; code?: string } | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === '42703' || error.code === 'PGRST204') return true;
  return /report_version|aggregation_run_id|aggregation_snapshot_id|report_metadata|attempt_id|column .* does not exist|could not find the .* column|schema cache/i.test(
    String(error.message ?? '')
  );
}

async function nextReportVersion(
  supabase: SupabaseClient,
  projectId: string
): Promise<{ version: number; degraded: boolean; error?: string; status?: number }> {
  try {
    const { data, error } = await supabase
      .from('project_feasibility_runs')
      .select('report_version')
      .eq('project_id', projectId)
      .order('report_version', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) {
      if (isMissingVersioningColumnError(error)) {
        return { version: 1, degraded: true };
      }
      return {
        version: 1,
        degraded: false,
        error: `Failed to resolve the next report version: ${error.message}`,
        status: 500,
      };
    }
    const current = Number((data as { report_version?: unknown } | null)?.report_version);
    return {
      version: Number.isFinite(current) && current > 0 ? Math.floor(current) + 1 : 1,
      degraded: false,
    };
  } catch {
    return { version: 1, degraded: true };
  }
}

function hasEssentialScoringDrivers(vector: EngineeredVector): boolean {
  // Budget coverage and an in-scope demand observation are required. Without
  // them a weighted index would be driven only by peripheral assumptions.
  return vector.norm_budget_ratio != null && vector.norm_avg_demand != null;
}

/**
 * Reuse an existing completed report for the same processing run instead of
 * appending another one. No rows are deleted; without a dedicated unique
 * constraint this is a read-then-insert guard (with a conflict re-read).
 */
async function findCompletedReport(
  supabase: SupabaseClient,
  projectId: string,
  processingRunId: string
) {
  const { data, error } = await supabase
    .from('project_feasibility_runs')
    .select('*')
    .eq('project_id', projectId)
    .eq('processing_run_id', processingRunId)
    .eq('status', 'completed')
    // Limit explicitly: a legacy duplicate must not turn the guard into a
    // PGRST116 "multiple rows" error. Choose the newest surviving report.
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    return { error: `Failed to check existing feasibility run: ${error.message}`, status: 500 };
  }
  return { data: data?.id ? data : null };
}

async function persistFeasibilityReport(
  supabase: SupabaseClient,
  result: Record<string, unknown>,
  projectId: string,
  processingRunId: string,
  attemptId?: string | null
) {
  const existing = await findCompletedReport(supabase, projectId, processingRunId);
  if (existing.error) {
    return { data: null, error: existing.error, status: existing.status };
  }
  if (existing.data) return { data: existing.data, error: null };

  // Reports are append-only versions per project: a new aggregation run or
  // processing run creates a new report_version and never overwrites a
  // previous report. Older reports stay linked to their own run/snapshot.
  const versionResult = await nextReportVersion(supabase, projectId);
  if (versionResult.error) {
    return { data: null, error: versionResult.error, status: versionResult.status ?? 500 };
  }
  const versionedResult: Record<string, unknown> = versionResult.degraded
    ? { ...result }
    : {
        ...result,
        report_version: versionResult.version,
        aggregation_run_id: result.aggregation_run_id ?? null,
        aggregation_snapshot_id: result.aggregation_snapshot_id ?? null,
        report_metadata: result.report_metadata ?? {},
      };
  if (attemptId) {
    versionedResult.attempt_id = attemptId;
  }

  let { data, error } = await supabase
    .from('project_feasibility_runs')
    .insert(versionedResult)
    .select()
    .single();

  // A pre-B3 deployed schema lacks the versioning columns; retry with the
  // legacy shape rather than losing the report. The read route still exposes
  // the exact aggregation run recorded on the processing run.
  if (error && isMissingVersioningColumnError(error)) {
    const legacyResult: Record<string, unknown> = { ...versionedResult };
    delete legacyResult.report_version;
    delete legacyResult.aggregation_run_id;
    delete legacyResult.aggregation_snapshot_id;
    delete legacyResult.report_metadata;
    delete legacyResult.attempt_id;
    ({ data, error } = await supabase
      .from('project_feasibility_runs')
      .insert(legacyResult)
      .select()
      .single());
  }

  // A future/already-deployed unique constraint may reject a racing insert.
  // Return the winning row rather than deleting anyone's report.
  if (error?.code === '23505') {
    const winner = await findCompletedReport(supabase, projectId, processingRunId);
    if (winner.data) return { data: winner.data, error: null };
  }

  return { data, error };
}

export async function processFeasibility(
  supabase: SupabaseClient,
  projectId: string,
  processingRunId: string,
  options?: { attemptId?: string }
) {
  // 1. Fetch processing run and features. An owner of two projects must not be
  // able to attach a run from project A to a score row for project B.
  const { data: run, error: runErr } = await supabase
    .from('project_processing_runs')
    .select('*')
    .eq('id', processingRunId)
    .single();

  if (runErr || !run) {
    return { error: 'Processing run not found', status: 404 };
  }
  if (run.project_id !== projectId) {
    return { error: 'Processing run does not belong to this project.', status: 403 };
  }

  if (run.status !== 'completed' && run.status !== 'partial') {
    return { error: 'Processing run is not ready for scoring.', status: 400 };
  }

  // B4: link the detailed report to its feasibility attempt when one is known
  // from the explicit option or the processing run's immutable linkage.
  const requestedAttemptId =
    options?.attemptId ?? (run.attempt_id != null ? String(run.attempt_id) : null);
  let attemptId: string | null = requestedAttemptId;
  if (requestedAttemptId) {
    const fetched = await getAttempt(asAttemptSupabase(supabase), projectId, requestedAttemptId);
    if (fetched.unavailable) {
      attemptId = null;
    } else if (fetched.error || !fetched.attempt) {
      return {
        error: fetched.error || 'Feasibility attempt not found.',
        status: fetched.status ?? 404,
      };
    } else {
      const attempt = fetched.attempt;
      if (attempt.status === 'failed') {
        return {
          error: 'Failed feasibility attempts cannot be scored; create a new attempt.',
          status: 409,
        };
      }
      if (attempt.feasibility_report_id) {
        const { data: existingAttemptReport, error: existingAttemptError } = await supabase
          .from('project_feasibility_runs')
          .select('*')
          .eq('id', attempt.feasibility_report_id)
          .eq('project_id', projectId)
          .maybeSingle();
        if (!existingAttemptError && existingAttemptReport) {
          if (String(existingAttemptReport.processing_run_id) === String(processingRunId)) {
            return { data: existingAttemptReport, error: null };
          }
          return {
            error: 'Attempt is already linked to a report from a different processing run.',
            status: 409,
          };
        }
        return {
          error: 'Attempt is already linked to a different detailed feasibility report.',
          status: 409,
        };
      }
      attemptId = attempt.id;
    }
  }

  const { data: features, error: featErr } = await supabase
    .from('project_features')
    .select('*')
    .eq('project_id', projectId)
    .eq('processing_run_id', processingRunId)
    .single();

  if (featErr || !features) {
    return { error: 'Features not found for this run.', status: 404 };
  }

  const thresholdResult = await loadScoringThresholds(supabase);
  if (!thresholdResult.thresholds) {
    return { error: thresholdResult.error, status: thresholdResult.status };
  }
  const thresholds = thresholdResult.thresholds;

  // Exact aggregation provenance for every detailed report (BR-02 / BR-06):
  // the collection run and the activated aggregation snapshot this processing
  // run was bound to, plus snapshot freshness/missing-data disclosures.
  const aggregationRunId =
    run.collection_run_id != null ? String(run.collection_run_id) : null;
  const aggregationSnapshotId =
    run.aggregation_snapshot_id != null ? String(run.aggregation_snapshot_id) : null;
  const { snapshot: aggregationSnapshot } = await loadAggregationSnapshotMeta(
    supabase,
    aggregationSnapshotId
  );
  const references = buildReportReferences({
    aggregationRunId,
    aggregationSnapshotId,
    snapshot: aggregationSnapshot,
  });

  const persistAttemptReport = async (result: Record<string, unknown>) => {
    const persisted = await persistFeasibilityReport(
      supabase,
      result,
      projectId,
      processingRunId,
      attemptId
    );
    if (attemptId && !persisted.error && persisted.data?.id) {
      const synced = await syncAttemptAfterFeasibility(
        asAttemptSupabase(supabase),
        attemptId,
        persisted.data as unknown as Record<string, unknown>
      );
      if (synced.error && !synced.unavailable) {
        return { data: null, error: synced.error, status: synced.status ?? 500 };
      }
    }
    return persisted;
  };

  // 2. Evaluate if data is sufficient for ANY score.
  if (run.data_completeness === 'unavailable' || run.quality_score < 40) {
    const result = buildUnavailableReport(
      projectId,
      processingRunId,
      thresholds,
      'Data quality is too poor or essential features are unavailable.',
      [],
      references
    );
    return await persistAttemptReport(result);
  }

  // OI-6 is open: supervised feasibility inference is intentionally disabled.
  const vector = features.engineered_vector as EngineeredVector;
  const { score, explanations, missing_drivers, version, mode } = calculateProvisionalMCDA(vector);
  if (
    mode === 'unavailable' ||
    score === null ||
    !hasEssentialScoringDrivers(vector)
  ) {
    const missing = Array.from(
      new Set([
        ...missing_drivers,
        ...(!hasEssentialScoringDrivers(vector)
          ? ['Budget Coverage / Average Demand']
          : []),
      ])
    );
    const result = buildUnavailableReport(
      projectId,
      processingRunId,
      thresholds,
      'Essential budget or in-scope demand drivers are unavailable; no score was computed.',
      missing,
      references
    );
    return await persistAttemptReport(result);
  }

  const roundedScore = roundFeasibilityScore(score);
  const risk = classifyRisk(roundedScore, thresholds);
  const classification = classifyFeasibility(roundedScore, thresholds);

  const result = {
    project_id: projectId,
    processing_run_id: processingRunId,
    aggregation_run_id: references.aggregation_run_id,
    aggregation_snapshot_id: references.aggregation_snapshot_id,
    report_metadata: references.report_metadata,
    scoring_mode: mode,
    score_value: roundedScore,
    classification,
    risk_level: risk.level,
    model_version: `provisional_mcda:${version}`,
    threshold_version: thresholds.version,
    status: 'completed',
    evaluation_metrics: {
      status: 'not_applicable',
      reason: 'Provisional MCDA index; no supervised model was trained or evaluated.',
    },
    training_provenance: {
      scoring_mode: mode,
      label_approval_status: 'BLOCKED',
      oi_id: 'OI-6',
      artifact: null,
    },
    disclaimer: reportDisclaimer(),
    explanations: {
      factors: explanations,
      missing_drivers,
      configuration_version: version,
      threshold_version: thresholds.version,
      risk_label: risk.label,
      data_quality: run.quality_score,
      completeness: run.data_completeness,
      disclaimer: reportDisclaimer(),
      label_approval_status: 'BLOCKED',
      oi_id: 'OI-6',
      aggregation_run_id: references.aggregation_run_id,
      aggregation_snapshot_id: references.aggregation_snapshot_id,
      snapshot_disclosures: references.snapshot_disclosures,
    },
  };

  return await persistAttemptReport(result);
}

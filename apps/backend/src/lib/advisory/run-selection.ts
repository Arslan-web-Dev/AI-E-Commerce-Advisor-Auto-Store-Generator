import type { SupabaseClient } from '@supabase/supabase-js';

export interface EligibilityResult<T> {
  data?: T;
  error?: string;
  status?: number;
}

export interface EligibleFeasibilityRun {
  id: string;
  project_id: string;
  processing_run_id: string;
  score_value: number | null;
  classification: string | null;
  scoring_mode: string | null;
  risk_level: string | null;
  status: string;
  created_at: string;
  /** Phase B3 provenance: exact aggregation run/snapshot that produced the report. */
  aggregation_run_id?: string | null;
  aggregation_snapshot_id?: string | null;
  report_version?: number | null;
}

const BASE_RUN_COLUMNS = `
      id,
      project_id,
      processing_run_id,
      score_value,
      classification,
      scoring_mode,
      risk_level,
      status,
      created_at
    `;

const EXTENDED_RUN_COLUMNS = `
      id,
      project_id,
      processing_run_id,
      score_value,
      classification,
      scoring_mode,
      risk_level,
      status,
      created_at,
      aggregation_run_id,
      aggregation_snapshot_id,
      report_version
    `;

function isMissingVersioningColumnError(error: { code?: string | null; message?: string | null } | null): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  if (code === '42703' || code === 'PGRST204') return true;
  const message = error.message ?? '';
  return /column.*does not exist/i.test(message) || /(aggregation_run_id|aggregation_snapshot_id|report_version)/.test(message);
}

/**
 * FR-6.8 frontend contract: the server resolves the newest completed,
 * provisionally scored run. The client never supplies a run id.
 */
export async function resolveLatestEligibleFeasibilityRun(
  supabase: SupabaseClient,
  projectId: string,
): Promise<EligibilityResult<EligibleFeasibilityRun>> {
  // Phase B3 versioning columns are selected when present. On pre-B3 schemas
  // the query degrades to the legacy column set instead of failing advisory
  // generation.
  type RunQueryResult = {
    data: EligibleFeasibilityRun[] | null;
    error: { code?: string | null; message?: string | null } | null;
  };

  let queryResult = (await supabase
    .from('project_feasibility_runs')
    .select(EXTENDED_RUN_COLUMNS)
    .eq('project_id', projectId)
    .eq('status', 'completed')
    .in('scoring_mode', ['provisional_mcda'])
    .order('created_at', { ascending: false })
    .limit(20)) as unknown as RunQueryResult;

  if (queryResult.error && isMissingVersioningColumnError(queryResult.error)) {
    queryResult = (await supabase
      .from('project_feasibility_runs')
      .select(BASE_RUN_COLUMNS)
      .eq('project_id', projectId)
      .eq('status', 'completed')
      .in('scoring_mode', ['provisional_mcda'])
      .order('created_at', { ascending: false })
      .limit(20)) as unknown as RunQueryResult;
  }

  const { data, error } = queryResult;

  if (error) {
    return { error: 'Unable to resolve the latest completed feasibility run.', status: 500 };
  }

  const eligible = (data ?? []).find(
    (run) =>
      typeof run.score_value === 'number' &&
      Number.isFinite(run.score_value) &&
      Boolean(run.processing_run_id),
  );

  if (!eligible) {
    return {
      error: 'No completed provisional feasibility run is available for advisory generation.',
      status: 404,
    };
  }

  return { data: eligible as EligibleFeasibilityRun };
}

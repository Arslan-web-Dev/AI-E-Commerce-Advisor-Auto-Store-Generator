import type { SupabaseClient } from '@supabase/supabase-js';
import type { Project } from '@/types/project';
import type {
  CompetitorRecord,
  MarketObservation,
  DemandTrendRecord,
  CostEstimateRecord,
} from '@/types/data-collection';
import type {
  FeatureProcessingResult,
  ProcessingRunRecord,
  ProjectFeatureRecord,
} from '@/types/feature-processing';
import { deduplicateCompetitors } from './deduplicator';
import { cleanAndValidateData } from './cleaner';
import { engineerFeatures } from './feature-engineer';
import { isUsableDemandTrend } from './trend-validity';
import {
  buildAggregationScope,
  loadActiveSnapshot,
} from '@/lib/data-collection/snapshot';
import type { SnapshotSupabase } from '@/lib/data-collection/snapshot';
import {
  asAttemptSupabase,
  getAttempt,
  mapAttemptToProject,
  markAttemptFailed,
  syncAttemptAfterProcessing,
} from '@/lib/attempts/feasibility-attempt';

const ELIGIBLE_COLLECTION_STATUSES = ['completed', 'partial'];
const TRUSTED_TREND_PROVENANCE = new Set(['external_api', 'licensed_dataset', 'manual_estimate']);
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

function assertNoError(label: string, error: { message: string } | null | undefined): void {
  if (error) {
    throw new Error(`${label}: ${error.message}`);
  }
}

/** A timestamp must exist and must not be in the future (small clock skew allowed). */
function freshTimestamp(value: string | null | undefined, nowMs: number): boolean {
  if (typeof value !== 'string' || !value.trim()) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed <= nowMs + FUTURE_TOLERANCE_MS;
}

function hasValidTrendSeries(trend: DemandTrendRecord): boolean {
  const series = trend.trend_series;
  return (
    Array.isArray(series) &&
    series.length > 0 &&
    series.every(
      (point) =>
        point != null &&
        typeof point.month === 'string' &&
        point.month.trim().length > 0 &&
        typeof point.index === 'number' &&
        Number.isFinite(point.index) &&
        point.index >= 0 &&
        point.index <= 100
    )
  );
}

/**
 * Within one collection snapshot, pick the newest trend that can actually be
 * used as local evidence. A newer stale/cross-region/malformed row must not
 * hide an older usable row, and an unusable newest row never becomes a score.
 */
export function selectUsableDemandTrend(
  trends: DemandTrendRecord[],
  project: Project,
  nowMs: number = Date.now()
): DemandTrendRecord | null {
  const newestFirst = [...trends].sort((a, b) => {
    const aTime = Date.parse(a.retrieved_at || '') || 0;
    const bTime = Date.parse(b.retrieved_at || '') || 0;
    return bTime - aTime;
  });

  return (
    newestFirst.find(
      (trend) =>
        isUsableDemandTrend(trend, project) &&
        TRUSTED_TREND_PROVENANCE.has(String(trend.provenance ?? '').toLowerCase()) &&
        // A demo provider cannot become verified evidence by relabelling its
        // provenance as external_api.
        !/synthetic[\s_]demo|demo mode/i.test(String(trend.provider ?? '')) &&
        hasValidTrendSeries(trend) &&
        typeof trend.avg_interest === 'number' &&
        Number.isFinite(trend.avg_interest) &&
        trend.avg_interest >= 0 &&
        trend.avg_interest <= 100 &&
        freshTimestamp(trend.retrieved_at, nowMs) &&
        (!trend.cache_retrieved_at || freshTimestamp(trend.cache_retrieved_at, nowMs))
    ) ?? null
  );
}

export async function processProjectFeatures(
  supabase: SupabaseClient,
  project: Project,
  options?: { attemptId?: string }
): Promise<FeatureProcessingResult> {
  const startedAt = new Date().toISOString();
  const nowMs = Date.now();

  // B4: when an explicit feasibility attempt is supplied its immutable input
  // snapshot overrides the project container for scope, trends and features.
  const attemptId: string | null = options?.attemptId ?? null;
  if (attemptId) {
    const attemptResult = await getAttempt(asAttemptSupabase(supabase), project.id, attemptId);
    if (attemptResult.unavailable) {
      throw new Error('Feasibility attempts are not available on this deployment.');
    }
    if (attemptResult.error || !attemptResult.attempt) {
      throw new Error(attemptResult.error || 'Feasibility attempt not found.');
    }
    const attempt = attemptResult.attempt;
    if (attempt.status === 'failed') {
      throw new Error('Failed feasibility attempts cannot be re-processed; create a new attempt.');
    }
    if (attempt.status === 'completed') {
      throw new Error('Completed feasibility attempts are immutable; create a new attempt.');
    }
    if (attempt.status !== 'submitted' && attempt.status !== 'analyzing') {
      throw new Error('Feasibility attempt must be confirmed and submitted before feature processing.');
    }
    if (attempt.processing_run_id) {
      throw new Error(
        'This feasibility attempt is already linked to a processing run. Score the existing run or create a new attempt.'
      );
    }
    project = mapAttemptToProject(
      attempt,
      project as unknown as Record<string, unknown>
    ) as unknown as Project;
  }

  // 1. Bind this processing run to exactly one eligible collection snapshot.
  //    Prefer the active aggregation snapshot; fall back to the latest
  //    completed/partial run only when no snapshot has been activated (legacy
  //    schema or projects collected before the snapshot ledger existed).
  const activeSnapshotResult = await loadActiveSnapshot(
    supabase as unknown as SnapshotSupabase,
    project.id
  );
  assertNoError(
    'Failed to read the active aggregation snapshot',
    activeSnapshotResult.error ? { message: activeSnapshotResult.error } : null
  );

  let collectionRun: { id?: unknown; project_id?: unknown; status?: unknown } | null = null;
  let aggregationSnapshotId: string | null = null;

  if (activeSnapshotResult.data?.collection_run_id) {
    aggregationSnapshotId =
      activeSnapshotResult.data.id != null ? String(activeSnapshotResult.data.id) : null;
    const activeScopeKey = String(activeSnapshotResult.data.scope_key ?? '');
    const projectScopeKey = buildAggregationScope(project).scope_key;
    if (activeScopeKey && activeScopeKey !== projectScopeKey) {
      throw new Error(
        'The active aggregation snapshot was collected for a different category or locality. Collect fresh data before processing features.'
      );
    }
    const { data: snapshotRun, error: snapshotRunError } = await supabase
      .from('project_collection_runs')
      .select('id, project_id, status')
      .eq('project_id', project.id)
      .eq('id', activeSnapshotResult.data.collection_run_id)
      .maybeSingle();
    assertNoError('Failed to read the active snapshot collection run', snapshotRunError);
    if (!snapshotRun?.id || !ELIGIBLE_COLLECTION_STATUSES.includes(String(snapshotRun.status))) {
      throw new Error(
        'The active aggregation snapshot does not reference an eligible completed or partial collection run.'
      );
    }
    collectionRun = snapshotRun;
  } else {
    const { data: latestRun, error: collectionError } = await supabase
      .from('project_collection_runs')
      .select('id, project_id, status')
      .eq('project_id', project.id)
      .in('status', ELIGIBLE_COLLECTION_STATUSES)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    assertNoError('Failed to read the collection run', collectionError);
    collectionRun = latestRun;
  }

  if (!collectionRun?.id) {
    throw new Error(
      'No completed or partial collection run is available. Collect project data before engineering features.'
    );
  }
  const collectionRunId = String(collectionRun.id);

  // 2. Read only rows belonging to that snapshot. A read failure is an error,
  //    never an empty dataset that would look like a successful run.
  const [
    competitorsResult,
    observationsResult,
    trendsResult,
    costsResult,
  ] = await Promise.all([
    supabase
      .from('project_competitors')
      .select('*')
      .eq('project_id', project.id)
      .eq('run_id', collectionRunId),
    supabase
      .from('project_market_observations')
      .select('*')
      .eq('project_id', project.id)
      .eq('run_id', collectionRunId),
    supabase
      .from('project_demand_trends')
      .select('*')
      .eq('project_id', project.id)
      .eq('run_id', collectionRunId)
      .order('retrieved_at', { ascending: false })
      .limit(100),
    supabase
      .from('project_cost_estimates')
      .select('*')
      .eq('project_id', project.id)
      .eq('run_id', collectionRunId),
  ]);

  assertNoError('Failed to read collected competitors', competitorsResult.error);
  assertNoError('Failed to read collected market observations', observationsResult.error);
  assertNoError('Failed to read collected demand trends', trendsResult.error);
  assertNoError('Failed to read collected cost estimates', costsResult.error);

  const competitorList: CompetitorRecord[] = (competitorsResult.data ?? []) as CompetitorRecord[];
  const observationList: MarketObservation[] = (observationsResult.data ?? []) as MarketObservation[];
  const demandTrendRecord: DemandTrendRecord | null = selectUsableDemandTrend(
    (trendsResult.data ?? []) as DemandTrendRecord[],
    project,
    nowMs
  );
  const costList: CostEstimateRecord[] = (costsResult.data ?? []) as CostEstimateRecord[];

  // 3. Deduplicate Competitors
  const { deduplicated, stats: deduplicationStats } = deduplicateCompetitors(competitorList);

  // 4. Clean & Validate Data, calculate quality score & completeness
  const cleanedDataset = cleanAndValidateData(
    deduplicated,
    observationList,
    demandTrendRecord,
    costList,
    (project.budget_currency as 'USD' | 'PKR') || 'PKR',
    project
  );

  // 5. Create initial processing run record in database, explicitly tied to
  //    the collection snapshot whose rows were read above. The originating
  //    aggregation snapshot id is recorded when one was active.
  const processingRunInsert: Record<string, unknown> = {
    project_id: project.id,
    collection_run_id: collectionRunId,
    status: 'running',
    quality_score: cleanedDataset.quality_score,
    data_completeness: cleanedDataset.data_completeness,
    imputations_count: cleanedDataset.imputations_count,
    deduplication_stats: deduplicationStats,
    domain_completeness: cleanedDataset.domain_completeness,
    provenance_summary: cleanedDataset.provenance_summary,
    started_at: startedAt,
  };
  if (aggregationSnapshotId) {
    processingRunInsert.aggregation_snapshot_id = aggregationSnapshotId;
  }
  if (attemptId) {
    processingRunInsert.attempt_id = attemptId;
  }
  const { data: runRecord, error: runError } = await supabase
    .from('project_processing_runs')
    .insert(processingRunInsert)
    .select('*')
    .single();

  if (runError || !runRecord) {
    throw new Error(`Failed to create processing run: ${runError?.message || 'Unknown error'}`);
  }

  try {
    if (attemptId) {
      const synced = await syncAttemptAfterProcessing(
        asAttemptSupabase(supabase),
        attemptId,
        { processingRunId: String(runRecord.id) }
      );
      if (synced.error && !synced.unavailable) {
        throw new Error(`Failed to link feasibility attempt: ${synced.error}`);
      }
    }

    // 6. Engineer Features & deterministic vector for provisional scoring
    const engineeredFeatures = engineerFeatures(project, cleanedDataset, runRecord.id);

    // 7. Persist Features
    const { data: featureRecord, error: featError } = await supabase
      .from('project_features')
      .insert({
        project_id: project.id,
        processing_run_id: runRecord.id,
        competitors_count: engineeredFeatures.competitors_count,
        category_saturation: engineeredFeatures.category_saturation,
        competitor_density_per_km2: engineeredFeatures.competitor_density_per_km2,
        avg_competitor_rating: engineeredFeatures.avg_competitor_rating,
        rent_per_sqft: engineeredFeatures.rent_per_sqft,
        estimated_monthly_rent: engineeredFeatures.estimated_monthly_rent,
        rent_to_budget_ratio: engineeredFeatures.rent_to_budget_ratio,
        budget_to_setup_cost_ratio: engineeredFeatures.budget_to_setup_cost_ratio,
        demand_score: engineeredFeatures.demand_score,
        saturation_index: engineeredFeatures.saturation_index,
        budget_ratio: engineeredFeatures.budget_ratio,
        avg_demand_index: engineeredFeatures.avg_demand_index,
        trend_slope: engineeredFeatures.trend_slope,
        trend_slope_score: engineeredFeatures.trend_slope_score,
        population: engineeredFeatures.population,
        internet_penetration_pct: engineeredFeatures.internet_penetration_pct,
        ecommerce_growth_rate_pct: engineeredFeatures.ecommerce_growth_rate_pct,
        total_estimated_setup_cost: engineeredFeatures.total_estimated_setup_cost,
        total_estimated_monthly_cost: engineeredFeatures.total_estimated_monthly_cost,
        total_estimated_annual_cost: engineeredFeatures.total_estimated_annual_cost,
        user_budget: engineeredFeatures.user_budget,
        currency: engineeredFeatures.currency,
        engineered_vector: engineeredFeatures.engineered_vector,
        feature_version: engineeredFeatures.feature_version,
      })
      .select('*')
      .single();

    if (featError || !featureRecord) {
      throw new Error(`Failed to store project features: ${featError?.message || 'Unknown error'}`);
    }

    // 8. Update run to completed / partial
    const finalStatus = cleanedDataset.data_completeness === 'complete' ? 'completed' : 'partial';
    const completedAt = new Date().toISOString();

    const { data: updatedRun, error: updateError } = await supabase
      .from('project_processing_runs')
      .update({
        status: finalStatus,
        completed_at: completedAt,
      })
      .eq('id', runRecord.id)
      .select('*')
      .single();

    if (updateError || !updatedRun) {
      throw new Error(`Failed to finalize processing run: ${updateError?.message || 'Unknown error'}`);
    }

    return {
      run: updatedRun as ProcessingRunRecord,
      features: featureRecord as ProjectFeatureRecord,
    };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : 'Feature processing error';
    // Log failure on the run record
    await supabase
      .from('project_processing_runs')
      .update({
        status: 'failed',
        error_log: errorMsg,
        completed_at: new Date().toISOString(),
      })
      .eq('id', runRecord.id);

    if (attemptId) {
      try {
        await markAttemptFailed(asAttemptSupabase(supabase), attemptId, errorMsg);
      } catch {
        // Attempt linkage must not mask the original processing failure.
      }
    }

    throw err;
  }
}

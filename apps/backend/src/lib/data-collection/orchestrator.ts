import { randomUUID } from 'node:crypto';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getProviderBundle, DemoCompetitorProvider } from '@/lib/providers';
import {
  CollectionRun,
  CompetitorRecord,
  MarketObservation,
  DemandTrendRecord,
  CostEstimateRecord,
  CoverageUnavailableError,
  DataFreshness,
  ProviderStatusDetail,
} from '@/types/data-collection';
import { PAKISTAN_COUNTRY_CODE } from '@/lib/geo/pakistan-geography';
import { getCompetitorsWithCache } from '@/lib/data-collection/competitor-cache';
import { OVERPASS_ATTRIBUTION, clampRadiusKm } from '@/lib/providers/competitors/overpass';
import { getExchangeRateInfo } from '@/lib/currency/exchange-rate';
import {
  CollectionSupabase,
  acquireCollectionRun,
  assertCollectionEligible,
  freshnessFromProvenance,
} from '@/lib/data-collection/collection-helpers';
import {
  buildAggregationScope,
  finalizeAggregationSnapshot,
  isSnapshotReusable,
  loadActiveSnapshot,
  snapshotReuseOutcome,
  validateAggregationPayload,
} from '@/lib/data-collection/snapshot';
import type {
  FinalizeSnapshotResult,
  SnapshotSupabase,
} from '@/lib/data-collection/snapshot';
import type { SnapshotTelemetry } from '@/types/data-collection';
import {
  asAttemptSupabase,
  getAttempt,
  mapAttemptToProject,
  syncAttemptAfterCollection,
  type AttemptCollectionSyncInput,
} from '@/lib/attempts/feasibility-attempt';

export { CollectionInputError } from '@/lib/data-collection/collection-helpers';

const PROVIDER_TIMEOUT_MS = 150 * 1000;

export interface OrchestrationResult {
  success: boolean;
  run_id: string;
  status: 'completed' | 'partial' | 'failed' | 'running';
  providers_status: CollectionRun['providers_status'];
  summary: {
    competitor_count: number;
    market_metric_count: number;
    has_trend_data: boolean;
    cost_estimate_count: number;
  };
  error?: string;
  snapshot_id?: string | null;
  snapshot_status?: SnapshotTelemetry['snapshot_status'];
  reused_snapshot?: boolean;
  validation_status?: SnapshotTelemetry['validation_status'];
  freshness?: Record<string, number>;
  missing_data?: string[];
  warnings?: string[];
  stale_data?: boolean;
  failure_reason?: string | null;
}

function asStatusDetail(partial: ProviderStatusDetail): ProviderStatusDetail {
  return partial;
}

/** A slow provider must not keep a collection run alive beyond its lease. */
function withTimeout<T>(label: string, work: Promise<T>, timeoutMs = PROVIDER_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)),
      timeoutMs
    );
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

export async function runDataCollection(
  projectId: string,
  userId: string,
  options?: { forceDemo?: boolean; isAdmin?: boolean; attemptId?: string }
): Promise<OrchestrationResult> {
  const supabase = await createClient();

  // 1. Fetch project and verify ownership
  const { data: projectRow, error: projectError } = await supabase
    .from('projects')
    .select('*')
    .eq('id', projectId)
    .maybeSingle();

  if (projectError || !projectRow) {
    throw new Error(projectError?.message || 'Project not found');
  }
  let project = projectRow;

  if (project.owner_id !== userId && !options?.isAdmin) {
    throw new Error('Access denied: You do not own this project');
  }

  // B4: an explicit feasibility attempt drives this run. Its immutable input
  // snapshot overrides the mutable project container fields used for scope.
  const attemptId: string | null = options?.attemptId ?? null;
  if (attemptId) {
    const attemptResult = await getAttempt(asAttemptSupabase(supabase), projectId, attemptId);
    if (attemptResult.unavailable) {
      throw new Error('Feasibility attempts are not available on this deployment.');
    }
    if (attemptResult.error || !attemptResult.attempt) {
      throw new Error(attemptResult.error || 'Feasibility attempt not found.');
    }
    const attempt = attemptResult.attempt;
    if (attempt.status === 'failed') {
      throw new Error('Failed feasibility attempts cannot be re-analyzed; create a new attempt.');
    }
    if (attempt.status === 'completed') {
      throw new Error('Completed feasibility attempts are immutable; create a new attempt.');
    }
    if (attempt.status !== 'submitted' && attempt.status !== 'analyzing') {
      throw new Error('Feasibility attempt must be confirmed and submitted before data collection.');
    }
    // The attempt lifecycle gate is authoritative; the project container may
    // still read preliminary_ready while its attempt is being analyzed.
    project = {
      ...mapAttemptToProject(attempt, project),
      status: 'submitted',
    } as typeof project;
  }

  assertCollectionEligible(project);

  const syncAttemptCollection = async (outcome: AttemptCollectionSyncInput) => {
    if (!attemptId) return;
    const synced = await syncAttemptAfterCollection(
      asAttemptSupabase(supabase),
      attemptId,
      outcome
    );
    if (synced.unavailable) return;
    if (synced.error) {
      console.warn(`Feasibility attempt linkage notice: ${synced.error}`);
    }
  };

  // 2. Snapshot reuse (BR-06 / D-03): a fresh active snapshot for the same
  //    category + locality + parameters is reused without calling providers or
  //    creating a new run. Expired snapshots, changed scopes and forceDemo fall
  //    through to a new collection run.
  const snapshotLedger = await loadActiveSnapshot(
    supabase as unknown as SnapshotSupabase,
    projectId
  );
  const snapshotLedgerAvailable = !snapshotLedger.unavailable;
  if (snapshotLedger.error) {
    console.warn(`Aggregation snapshot ledger read failed: ${snapshotLedger.error}`);
  }
  const scope = buildAggregationScope(project);
  if (
    !options?.forceDemo &&
    snapshotLedger.data &&
    isSnapshotReusable(snapshotLedger.data, scope.scope_key)
  ) {
    const reused = snapshotReuseOutcome(snapshotLedger.data);
    const reusedTelemetry: SnapshotTelemetry = {
      snapshot_id: reused.snapshot_id || null,
      snapshot_status: 'reused',
      validation_status:
        String(snapshotLedger.data.validation_status ?? '') === 'valid' ? 'valid' : 'partial',
      scope_key: scope.scope_key,
      preserved_previous_snapshot_id: null,
      has_stale_data: reused.has_stale_data,
      missing_data: reused.missing_data,
      warnings: reused.warnings,
      failure_reason: null,
      activated_at: reused.activated_at,
      expires_at: reused.expires_at,
    };
    const reusedProvidersStatus: CollectionRun['providers_status'] = {
      ...(reused.providers_status as CollectionRun['providers_status']),
      _snapshot: reusedTelemetry,
    };
    await syncAttemptCollection({
      status: 'analyzing',
      aggregation_run_id: reused.collection_run_id,
      aggregation_snapshot_id: reused.snapshot_id || null,
      freshness: {
        snapshot_scope_key: scope.scope_key,
        snapshot_validation_status: reusedTelemetry.validation_status,
        snapshot_activated_at: reused.activated_at,
        snapshot_expires_at: reused.expires_at,
        snapshot_freshness_summary: reused.freshness_summary,
        has_stale_data: reused.has_stale_data,
      },
      missing_data: reused.missing_data,
      provenance: {
        collection: {
          source: 'snapshot_reuse',
          collection_run_id: reused.collection_run_id,
          aggregation_snapshot_id: reused.snapshot_id || null,
          reused: true,
          recorded_at: new Date().toISOString(),
        },
      },
    });
    return {
      success: true,
      run_id: reused.collection_run_id,
      status: reused.status,
      providers_status: reusedProvidersStatus,
      summary: reused.summary,
      snapshot_id: reused.snapshot_id,
      snapshot_status: 'reused',
      reused_snapshot: true,
      validation_status: reusedTelemetry.validation_status,
      freshness: reused.freshness_summary,
      missing_data: reused.missing_data,
      warnings: reused.warnings,
      stale_data: reused.has_stale_data,
    };
  }

  // 3. Concurrency / idempotency: claim one run atomically. A live run is never
  //    stolen; only a pending or verified stuck run may be acquired.
  const acquired = await acquireCollectionRun(
    supabase as unknown as CollectionSupabase,
    projectId,
    randomUUID()
  );
  if (acquired.conflict) {
    const { data: activeRun } = await supabase
      .from('project_collection_runs')
      .select('id, providers_status')
      .eq('project_id', projectId)
      .in('status', ['pending', 'running'])
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    return {
      success: false,
      run_id: activeRun?.id || '',
      status: 'running',
      providers_status: activeRun?.providers_status || {},
      summary: {
        competitor_count: 0,
        market_metric_count: 0,
        has_trend_data: false,
        cost_estimate_count: 0,
      },
      error: 'A data collection run is already in progress. Retry after it completes.',
    };
  }
  if (!acquired.runId) {
    throw new Error(acquired.error || 'Failed to acquire a collection run');
  }
  const runId = acquired.runId;

  if (attemptId) {
    try {
      const { error: attemptLinkError } = await supabase
        .from('project_collection_runs')
        .update({ attempt_id: attemptId })
        .eq('id', runId);
      if (attemptLinkError && !/attempt_id/i.test(String(attemptLinkError.message ?? ''))) {
        console.warn(`Collection run attempt linkage failed: ${attemptLinkError.message}`);
      }
    } catch (linkErr) {
      console.warn('Collection run attempt linkage failed:', linkErr);
    }
  }

  const providers = getProviderBundle(options?.forceDemo);

  const regionName: string | null = project.region || null;
  const lat = project.lat != null ? Number(project.lat) : NaN;
  const lng = project.lng != null ? Number(project.lng) : NaN;
  const hasCoordinates = Number.isFinite(lat) && Number.isFinite(lng);
  const locationLabel = project.city || project.district || 'this location';
  const radiusKm = clampRadiusKm(Number(project.radius_km || 10));

  const providersStatus: CollectionRun['providers_status'] = {};

  let competitors: CompetitorRecord[] = [];
  let marketObservations: MarketObservation[] = [];
  let demandTrend: DemandTrendRecord | null = null;
  let costEstimates: CostEstimateRecord[] = [];

  // Shared competitor cache writes use the admin client when available;
  // cache outages must not break live collection, but are surfaced in telemetry.
  let cacheClient: ReturnType<typeof createAdminClient> | null = null;
  let cacheWarning: string | undefined;
  try {
    cacheClient = createAdminClient();
  } catch (err) {
    cacheClient = null;
    cacheWarning = `Competitor cache unavailable: ${err instanceof Error ? err.message : String(err)}`;
  }

  const cacheWarnings: string[] = cacheWarning ? [cacheWarning] : [];

  const [compResult, regionalResult, trendResult, costResult] = await Promise.allSettled([
    // A. Competitors
    withTimeout('Competitor provider', (async () => {
      const start = Date.now();
      if (!hasCoordinates) {
        return {
          records: [] as CompetitorRecord[],
          provider: providers.competitorProvider.name,
          provenance: providers.competitorProvider.provenance,
          freshness: 'unavailable' as DataFreshness,
          latency: Date.now() - start,
          unavailable: true,
          warning: `No verified coordinates are available for ${locationLabel}. The nationwide OpenStreetMap POI radar requires coordinates; no other region's coordinates were substituted.`,
          attribution: OVERPASS_ATTRIBUTION,
          requested_geo_scope: locationLabel,
          actual_geo_scope: 'none',
          retrieved_at: new Date().toISOString(),
        };
      }

      const queryInput = {
        category: project.category,
        lat,
        lng,
        radiusKm,
        city: project.city || undefined,
      };

      // FORCE_DEMO_DATA selects the demo bundle inside getProviderBundle, so
      // check the selected provider, not only the explicit request option.
      if (options?.forceDemo || providers.competitorProvider.provenance === 'synthetic_demo') {
        const demoComp = new DemoCompetitorProvider();
        const demoRecords = await demoComp.getCompetitors(queryInput);
        return {
          records: demoRecords.map((r) => ({ ...r, freshness: 'synthetic_demo' as const })),
          provider: demoComp.name,
          provenance: demoComp.provenance,
          freshness: 'synthetic_demo' as DataFreshness,
          latency: Date.now() - start,
          unavailable: false,
          warning: 'Demo mode enabled. Results are synthetic_demo, not live observations.',
          attribution: undefined as string | undefined,
          requested_geo_scope: `${lat.toFixed(4)},${lng.toFixed(4)} r=${radiusKm}km`,
          actual_geo_scope: `${lat.toFixed(4)},${lng.toFixed(4)}`,
          retrieved_at: new Date().toISOString(),
          cache_retrieved_at: undefined as string | undefined,
        };
      }

      try {
        const hit = await getCompetitorsWithCache(
          cacheClient as never,
          queryInput,
          (input) => providers.competitorProvider.getCompetitors(input),
          (message) => cacheWarnings.push(message)
        );
        return {
          records: hit.records.map((record) => ({
            ...record,
            freshness: freshnessFromProvenance(record.provenance, hit.freshness, record.freshness),
          })),
          provider: providers.competitorProvider.name,
          provenance: providers.competitorProvider.provenance,
          freshness: freshnessFromProvenance(
            providers.competitorProvider.provenance,
            hit.freshness
          ),
          latency: Date.now() - start,
          unavailable: false,
          warning: cacheWarnings.length > 0 ? cacheWarnings.join(' ') : undefined,
          attribution: OVERPASS_ATTRIBUTION,
          requested_geo_scope: `${lat.toFixed(4)},${lng.toFixed(4)} r=${radiusKm}km`,
          actual_geo_scope: `${lat.toFixed(4)},${lng.toFixed(4)}`,
          retrieved_at: hit.retrieved_at,
          cache_retrieved_at: hit.cache_retrieved_at,
        };
      } catch (err: unknown) {
        // Do NOT silently substitute synthetic competitors for a live failure.
        return {
          records: [] as CompetitorRecord[],
          provider: providers.competitorProvider.name,
          provenance: providers.competitorProvider.provenance,
          freshness: 'unavailable' as DataFreshness,
          latency: Date.now() - start,
          unavailable: false,
          failed: true,
          warning: [err instanceof Error ? err.message : String(err), ...cacheWarnings]
            .filter(Boolean)
            .join(' '),
          attribution: OVERPASS_ATTRIBUTION,
          requested_geo_scope: `${lat.toFixed(4)},${lng.toFixed(4)} r=${radiusKm}km`,
          actual_geo_scope: 'none',
          retrieved_at: new Date().toISOString(),
          cache_retrieved_at: undefined as string | undefined,
        };
      }
    })()),

    // B. Regional demographics
    withTimeout('Regional stats provider', (async () => {
      const start = Date.now();
      const records = await providers.regionalStatsProvider.getRegionalStats({
        city: project.city || project.district || 'Pakistan',
        region: regionName || undefined,
        country: project.country || 'Pakistan',
      });
      const fallbackFreshness: DataFreshness =
        providers.regionalStatsProvider.provenance === 'manual_estimate'
          ? 'manual_estimate'
          : 'verified_benchmark';
      return {
        records,
        provider: providers.regionalStatsProvider.name,
        provenance: providers.regionalStatsProvider.provenance,
        freshness: freshnessFromProvenance(
          providers.regionalStatsProvider.provenance,
          fallbackFreshness,
          records[0]?.freshness
        ),
        latency: Date.now() - start,
        requested_geo_scope: regionName || project.city || 'Pakistan',
        actual_geo_scope: records[0]?.geography || regionName || 'Pakistan',
        retrieved_at: new Date().toISOString(),
      };
    })()),

    // C. Demand trends
    withTimeout('Demand trend provider', (async () => {
      const start = Date.now();
      const record = await providers.demandTrendProvider.getDemandTrends({
        category: project.category,
        region: regionName || PAKISTAN_COUNTRY_CODE,
      });
      return {
        record,
        provider: record.provider || providers.demandTrendProvider.name,
        provenance: record.provenance,
        freshness: record.freshness || (record.provenance === 'external_api' ? 'live' : 'synthetic_demo'),
        latency: Date.now() - start,
        requested_geo_scope: record.requested_geo_scope || regionName || PAKISTAN_COUNTRY_CODE,
        actual_geo_scope: record.actual_geo_scope || record.region,
        retrieved_at: record.retrieved_at,
        cache_retrieved_at: record.cache_retrieved_at,
      };
    })()),

    // D. Cost estimates (rent_cache read only)
    withTimeout('Cost estimate provider', (async () => {
      const start = Date.now();
      const benchmarkFx = getExchangeRateInfo();
      const storedRate = Number(project.exchange_rate);
      const exchangeRate = Number.isFinite(storedRate) && storedRate > 0 ? storedRate : benchmarkFx.rate;
      const records = await providers.costEstimateProvider.getCostEstimates({
        category: project.category,
        city: project.city || '',
        area: project.target_location,
        district: project.district || project.city || undefined,
        province: regionName || undefined,
        lat: hasCoordinates ? lat : undefined,
        lng: hasCoordinates ? lng : undefined,
        footprint: project.storefront_footprint || 'boutique',
        budgetAmount: Number(project.budget_amount) || 15000,
        budgetCurrency: project.budget_currency || 'PKR',
        exchangeRate,
        exchangeRateSource:
          exchangeRate === benchmarkFx.rate
            ? benchmarkFx.source
            : project.exchange_rate_source || 'project_record',
        exchangeRateTimestamp:
          exchangeRate === benchmarkFx.rate
            ? benchmarkFx.timestamp
            : project.exchange_rate_timestamp || benchmarkFx.timestamp,
      });
      const rentRow = records.find((r) => r.cost_type === 'rent_monthly');
      return {
        records,
        provider: providers.costEstimateProvider.name,
        provenance: providers.costEstimateProvider.provenance,
        freshness: freshnessFromProvenance(
          providers.costEstimateProvider.provenance,
          'manual_estimate',
          rentRow?.freshness
        ),
        latency: Date.now() - start,
        requested_geo_scope: `${project.city || ''}|${project.district || ''}|${regionName || ''}`,
        actual_geo_scope: rentRow?.assumptions?.includes('Source geography')
          ? 'rent_cache'
          : 'estimate_model',
        retrieved_at: new Date().toISOString(),
      };
    })()),
  ]);

  // Process Competitor Result — preserve successful data independently
  if (compResult.status === 'fulfilled') {
    const comp = compResult.value as {
      records: CompetitorRecord[];
      provider: string;
      provenance: CompetitorRecord['provenance'];
      freshness: DataFreshness;
      latency: number;
      unavailable?: boolean;
      failed?: boolean;
      warning?: string;
      attribution?: string;
      requested_geo_scope: string;
      actual_geo_scope: string;
      retrieved_at: string;
      cache_retrieved_at?: string;
    };

    if (comp.unavailable) {
      providersStatus.competitors = asStatusDetail({
        status: 'unavailable',
        provider: comp.provider,
        provenance: comp.provenance,
        freshness: 'unavailable',
        item_count: 0,
        latency_ms: comp.latency,
        error: comp.warning,
        attribution: comp.attribution,
        requested_geo_scope: comp.requested_geo_scope,
        actual_geo_scope: comp.actual_geo_scope,
        retrieved_at: comp.retrieved_at,
      });
    } else if (comp.failed) {
      providersStatus.competitors = asStatusDetail({
        status: 'failed',
        provider: comp.provider,
        provenance: comp.provenance,
        freshness: 'unavailable',
        item_count: 0,
        latency_ms: comp.latency,
        error: comp.warning,
        attribution: comp.attribution,
        requested_geo_scope: comp.requested_geo_scope,
        actual_geo_scope: comp.actual_geo_scope,
        retrieved_at: comp.retrieved_at,
      });
    } else {
      competitors = comp.records.map((c) => ({
        ...c,
        project_id: projectId,
        run_id: runId,
      }));
      providersStatus.competitors = asStatusDetail({
        status: 'completed',
        provider: comp.provider,
        provenance: comp.provenance,
        freshness: comp.freshness,
        item_count: competitors.length,
        latency_ms: comp.latency,
        warning: comp.warning,
        attribution: comp.attribution,
        requested_geo_scope: comp.requested_geo_scope,
        actual_geo_scope: comp.actual_geo_scope,
        retrieved_at: comp.retrieved_at,
        cache_retrieved_at: comp.cache_retrieved_at,
      });
    }
  } else {
    providersStatus.competitors = asStatusDetail({
      status: 'failed',
      provider: providers.competitorProvider.name,
      provenance: providers.competitorProvider.provenance,
      freshness: 'unavailable',
      item_count: 0,
      error: compResult.reason?.message || 'Competitor provider failed',
    });
  }

  if (regionalResult.status === 'fulfilled') {
    marketObservations = regionalResult.value.records.map((m) => ({
      ...m,
      project_id: projectId,
      run_id: runId,
      freshness: freshnessFromProvenance(m.provenance, regionalResult.value.freshness, m.freshness),
    }));
    providersStatus.regional_stats = asStatusDetail({
      status: 'completed',
      provider: regionalResult.value.provider,
      provenance: regionalResult.value.provenance,
      freshness: regionalResult.value.freshness,
      item_count: marketObservations.length,
      latency_ms: regionalResult.value.latency,
      requested_geo_scope: regionalResult.value.requested_geo_scope,
      actual_geo_scope: regionalResult.value.actual_geo_scope,
      retrieved_at: regionalResult.value.retrieved_at,
    });
  } else {
    providersStatus.regional_stats = asStatusDetail({
      status: 'failed',
      provider: providers.regionalStatsProvider.name,
      provenance: providers.regionalStatsProvider.provenance,
      item_count: 0,
      error: regionalResult.reason?.message || 'Regional stats provider failed',
    });
  }

  if (trendResult.status === 'fulfilled') {
    demandTrend = {
      ...trendResult.value.record,
      project_id: projectId,
      run_id: runId,
    };
    providersStatus.trends = asStatusDetail({
      status: 'completed',
      provider: trendResult.value.provider,
      provenance: trendResult.value.provenance,
      freshness: trendResult.value.freshness,
      item_count: demandTrend.trend_series.length,
      latency_ms: trendResult.value.latency,
      requested_geo_scope: trendResult.value.requested_geo_scope,
      actual_geo_scope: trendResult.value.actual_geo_scope,
      retrieved_at: trendResult.value.retrieved_at,
      cache_retrieved_at: trendResult.value.cache_retrieved_at,
      warning:
        trendResult.value.provenance === 'synthetic_demo'
          ? 'Synthetic/demo trend series — not a live Google Trends observation.'
          : undefined,
    });
  } else if (trendResult.reason instanceof CoverageUnavailableError) {
    providersStatus.trends = asStatusDetail({
      status: 'unavailable',
      provider: providers.demandTrendProvider.name,
      provenance: providers.demandTrendProvider.provenance,
      freshness: 'unavailable',
      item_count: 0,
      error: trendResult.reason.message,
    });
  } else {
    providersStatus.trends = asStatusDetail({
      status: 'failed',
      provider: providers.demandTrendProvider.name,
      provenance: providers.demandTrendProvider.provenance,
      freshness: 'unavailable',
      item_count: 0,
      error: trendResult.reason?.message || 'Demand trend provider failed',
    });
  }

  if (costResult.status === 'fulfilled') {
    costEstimates = costResult.value.records.map((e) => ({
      ...e,
      project_id: projectId,
      run_id: runId,
    }));
    costEstimates = costEstimates.map((record) => ({
      ...record,
      freshness: freshnessFromProvenance(
        record.provenance,
        record.freshness || costResult.value.freshness,
        record.freshness
      ),
    }));
    const rentRow = costEstimates.find((e) => e.cost_type === 'rent_monthly');
    const rentUnavailable = rentRow?.freshness === 'unavailable';
    const rentNote = rentRow?.assumptions || '';
    const rentBackendError = /rent cache (?:query )?unavailable|rent cache query failed/i.test(rentNote);
    providersStatus.costs = asStatusDetail({
      status: rentBackendError ? 'failed' : rentUnavailable ? 'partial' : 'completed',
      provider: costResult.value.provider,
      provenance: costResult.value.provenance,
      freshness: rentRow?.freshness || costResult.value.freshness,
      item_count: costEstimates.length,
      latency_ms: costResult.value.latency,
      requested_geo_scope: costResult.value.requested_geo_scope,
      actual_geo_scope: costResult.value.actual_geo_scope,
      retrieved_at: costResult.value.retrieved_at,
      error: rentBackendError ? rentNote : undefined,
      warning: rentUnavailable && !rentBackendError ? rentNote : undefined,
    });
  } else {
    providersStatus.costs = asStatusDetail({
      status: 'failed',
      provider: providers.costEstimateProvider.name,
      provenance: providers.costEstimateProvider.provenance,
      item_count: 0,
      error: costResult.reason?.message || 'Cost estimate provider failed',
    });
  }

  // 5. Persist successful provider data independently. A persistence failure
  //    is a real failure: never report collected data that was not stored.
  const persistenceErrors: string[] = [];
  const validation = validateAggregationPayload({
    competitors,
    marketObservations,
    demandTrend,
    costEstimates,
    providersStatus,
  });
  let snapshotOutcome: FinalizeSnapshotResult | null = null;
  try {
    const replaceRunRows = async (table: string, rows: unknown[]) => {
      const { error: deleteError } = await supabase.from(table).delete().eq('run_id', runId);
      if (deleteError) {
        throw new Error(`${table} clear failed: ${deleteError.message}`);
      }
      if (rows.length === 0) return;
      const { error: insertError } = await supabase.from(table).insert(rows);
      if (insertError) {
        throw new Error(`${table} insert failed: ${insertError.message}`);
      }
    };

    await replaceRunRows('project_competitors', competitors);
    await replaceRunRows('project_market_observations', marketObservations);
    await replaceRunRows('project_demand_trends', demandTrend ? [demandTrend] : []);
    await replaceRunRows('project_cost_estimates', costEstimates);

    // Rows from earlier runs (including legacy rows where run_id.is.null) are
    // never deleted or overwritten here. Historical snapshots must stay intact
    // so every report can reference the exact aggregation run it used; reads
    // resolve the active snapshot's collection_run_id instead.

    // 6. Stage the new snapshot, validate it, and activate atomically only on
    //    success. Empty, failed or incomplete same-scope refreshes leave the
    //    previous active snapshot untouched and record explicit failure facts.
    snapshotOutcome = await finalizeAggregationSnapshot(
      supabase as unknown as SnapshotSupabase,
      {
        projectId,
        ownerId: String(project.owner_id ?? userId),
        collectionRunId: runId,
        project,
        validation,
        providersStatus,
        attemptId,
      }
    );
    if (snapshotOutcome.error) {
      persistenceErrors.push(`aggregation_snapshot finalization failed: ${snapshotOutcome.error}`);
    }
  } catch (persistErr) {
    persistenceErrors.push(persistErr instanceof Error ? persistErr.message : String(persistErr));
  }

  if (snapshotOutcome && snapshotOutcome.snapshot_available) {
    providersStatus._snapshot = {
      snapshot_id: snapshotOutcome.snapshot_id,
      snapshot_status: snapshotOutcome.snapshot_status,
      validation_status: snapshotOutcome.validation_status,
      scope_key: snapshotOutcome.scope_key,
      preserved_previous_snapshot_id: snapshotOutcome.preserved_previous_snapshot_id,
      has_stale_data: validation.has_stale_data,
      missing_data: validation.missing_data,
      warnings: snapshotOutcome.warnings,
      failure_reason: snapshotOutcome.failure_reason,
      activated_at: snapshotOutcome.activated_at,
      expires_at: snapshotOutcome.expires_at,
    };
  }

  const summary = {
    competitor_count: competitors.length,
    market_metric_count: marketObservations.length,
    has_trend_data: !!demandTrend,
    cost_estimate_count: costEstimates.length,
  };

  if (persistenceErrors.length > 0) {
    const error = `Failed to persist Module 3 records: ${persistenceErrors.join('; ')}`;
    console.error(error);
    const systemStatus = {
      ...providersStatus,
      _system: {
        status: 'failed' as const,
        provider: 'orchestrator',
        provenance: 'manual_estimate' as const,
        item_count: 0,
        error,
      },
    };
    const failedRunPatch: Record<string, unknown> = {
      status: 'failed',
      providers_status: systemStatus,
      completed_at: new Date().toISOString(),
    };
    if (snapshotLedgerAvailable) {
      failedRunPatch.failure_reason = error;
    }
    const { data: failedRun } = await supabase
      .from('project_collection_runs')
      .update(failedRunPatch)
      .eq('id', runId)
      .eq('status', 'running')
      .select('id')
      .maybeSingle();

    await syncAttemptCollection({
      status: 'failed',
      aggregation_run_id: runId,
      aggregation_snapshot_id: snapshotOutcome?.snapshot_available ? snapshotOutcome.snapshot_id : null,
      freshness: {
        snapshot_freshness_summary: validation.freshness_summary,
        has_stale_data: validation.has_stale_data,
      },
      missing_data: validation.missing_data,
      failure_reason: error,
      provenance: {
        collection: {
          source: 'collection_run',
          collection_run_id: runId,
          failed: true,
          recorded_at: new Date().toISOString(),
        },
      },
    });

    return {
      success: false,
      run_id: runId,
      status: 'failed',
      providers_status: systemStatus,
      summary,
      error: failedRun?.id ? error : `${error} (run finalization conflict)`,
      snapshot_id: snapshotOutcome?.snapshot_available ? snapshotOutcome.snapshot_id : null,
      snapshot_status: snapshotOutcome?.snapshot_available
        ? snapshotOutcome.snapshot_status
        : 'unavailable',
      reused_snapshot: false,
      validation_status: validation.validation_status,
      freshness: validation.freshness_summary,
      missing_data: validation.missing_data,
      warnings: validation.warnings,
      stale_data: validation.has_stale_data,
      failure_reason: error,
    };
  }

  const providerOutcomes = [
    providersStatus.competitors?.status,
    providersStatus.regional_stats?.status,
    providersStatus.trends?.status,
    providersStatus.costs?.status,
  ];

  const completedCount = providerOutcomes.filter((s) => s === 'completed').length;
  const usableCount = providerOutcomes.filter((s) => s === 'completed' || s === 'partial').length;

  // Preserve successful provider data even when another provider is unavailable/failed.
  let runOutcome: 'completed' | 'partial' | 'failed' =
    completedCount === 4 ? 'completed' : usableCount > 0 ? 'partial' : 'failed';
  let runFailureReason: string | null = null;

  // Snapshot activation is authoritative whenever the snapshot ledger exists:
  // empty/invalid refreshes fail without touching the previous active snapshot,
  // incomplete same-scope refreshes preserve the previous active snapshot.
  if (snapshotOutcome && snapshotOutcome.snapshot_available) {
    if (snapshotOutcome.snapshot_status === 'activated') {
      runOutcome =
        completedCount === 4 && validation.validation_status === 'valid'
          ? 'completed'
          : 'partial';
      runFailureReason = null;
    } else if (snapshotOutcome.snapshot_status === 'previous_preserved') {
      runOutcome = 'partial';
      runFailureReason = snapshotOutcome.failure_reason;
    } else if (snapshotOutcome.snapshot_status === 'failed') {
      runOutcome = 'failed';
      runFailureReason =
        snapshotOutcome.failure_reason ||
        validation.failure_reason ||
        'Aggregation snapshot failed validation.';
    }
  }

  const finalizePatch: Record<string, unknown> = {
    status: runOutcome,
    providers_status: providersStatus,
    completed_at: new Date().toISOString(),
  };
  if (snapshotLedgerAvailable) {
    finalizePatch.failure_reason = runFailureReason;
  }

  const { data: finalized, error: finalizeError } = await supabase
    .from('project_collection_runs')
    .update(finalizePatch)
    .eq('id', runId)
    .eq('status', 'running')
    .select('id')
    .maybeSingle();

  const snapshotResultFields = {
    snapshot_id: snapshotOutcome?.snapshot_available ? snapshotOutcome.snapshot_id : null,
    snapshot_status: snapshotOutcome?.snapshot_available
      ? snapshotOutcome.snapshot_status
      : ('unavailable' as const),
    reused_snapshot: false,
    validation_status: validation.validation_status,
    freshness: validation.freshness_summary,
    missing_data: validation.missing_data,
    warnings:
      snapshotOutcome?.snapshot_available && snapshotOutcome.warnings.length > 0
        ? snapshotOutcome.warnings
        : validation.warnings,
    stale_data: validation.has_stale_data,
  };

  // Supabase reports no error when zero rows match. Treat that as a conflict
  // instead of returning success while the stored run says otherwise.
  if (finalizeError || !finalized?.id) {
    const error = `Failed to finalize collection run: ${finalizeError?.message || 'run is no longer active'}`;
    await syncAttemptCollection({
      status: 'failed',
      aggregation_run_id: runId,
      aggregation_snapshot_id: snapshotResultFields.snapshot_id,
      freshness: {
        snapshot_freshness_summary: validation.freshness_summary,
        has_stale_data: validation.has_stale_data,
      },
      missing_data: validation.missing_data,
      failure_reason: error,
      provenance: {
        collection: {
          source: 'collection_run',
          collection_run_id: runId,
          failed: true,
          recorded_at: new Date().toISOString(),
        },
      },
    });
    return {
      success: false,
      run_id: runId,
      status: 'failed',
      providers_status: providersStatus,
      summary,
      error,
      ...snapshotResultFields,
      failure_reason: error,
    };
  }

  await syncAttemptCollection({
    status: runOutcome === 'failed' ? 'failed' : 'analyzing',
    aggregation_run_id: runId,
    aggregation_snapshot_id: snapshotResultFields.snapshot_id,
    freshness: {
      snapshot_validation_status: validation.validation_status,
      snapshot_freshness_summary: validation.freshness_summary,
      snapshot_missing_data: validation.missing_data,
      has_stale_data: validation.has_stale_data,
    },
    missing_data: validation.missing_data,
    failure_reason: runFailureReason,
    provenance: {
      collection: {
        source: 'collection_run',
        collection_run_id: runId,
        aggregation_snapshot_id: snapshotResultFields.snapshot_id,
        snapshot_status: snapshotResultFields.snapshot_status,
        reused: false,
        recorded_at: new Date().toISOString(),
      },
    },
  });

  return {
    success: runOutcome !== 'failed',
    run_id: runId,
    status: runOutcome,
    providers_status: providersStatus,
    summary,
    ...snapshotResultFields,
    failure_reason: runFailureReason,
  };
}

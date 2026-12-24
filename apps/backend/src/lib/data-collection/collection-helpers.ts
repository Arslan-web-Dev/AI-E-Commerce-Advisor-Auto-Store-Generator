/**
 * Pure collection orchestration helpers.
 *
 * Kept separate from orchestrator.ts so eligibility, provenance mapping and
 * run claiming can be regression-tested without importing Next.js server
 * modules. No network or Supabase client is created here.
 */

import type { DataFreshness } from '@/types/data-collection';
import {
  PAKISTAN_BOUNDS,
  PAKISTAN_COUNTRY_CODE,
} from '@/lib/geo/pakistan-geography';

// A running collection owns its run until this timeout. The previous 40s guard
// was shorter than a legitimate OpenStreetMap/Trends run and allowed a second
// worker to steal the same run id and overwrite its rows.
export const STUCK_RUNNING_MS = 5 * 60 * 1000;
export const MAX_COLLECTION_RADIUS_KM = 15;
export const MIN_COLLECTION_RADIUS_KM = 5;

export class CollectionInputError extends Error {}

/** Structural client contract so run claiming can be tested with a mock. */
interface CollectionRowResult {
  data: Record<string, unknown> | null;
  error: { message: string } | null;
}

interface CollectionRowsResult {
  data: Record<string, unknown>[] | null;
  error: { message: string } | null;
}

interface CollectionQueryBuilder {
  eq(column: string, value: unknown): CollectionQueryBuilder;
  in(column: string, values: string[]): CollectionQueryBuilder;
  order(column: string, options: { ascending: boolean }): CollectionQueryBuilder;
  limit(count: number): CollectionQueryBuilder;
  maybeSingle(): Promise<CollectionRowResult>;
  then<TResult1 = CollectionRowsResult, TResult2 = never>(
    onfulfilled?: ((value: CollectionRowsResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): PromiseLike<TResult1 | TResult2>;
}

interface CollectionMutationBuilder {
  eq(column: string, value: unknown): CollectionMutationBuilder;
  select(columns: string): CollectionMutationBuilder;
  maybeSingle(): Promise<CollectionRowResult>;
}

export interface CollectionSupabase {
  rpc(
    functionName: string,
    args: Record<string, unknown>
  ): Promise<{ data: unknown; error: { message: string } | null }>;
  from(table: string): {
    select(columns: string): CollectionQueryBuilder;
    update(values: Record<string, unknown>): CollectionMutationBuilder;
    insert(values: Record<string, unknown>): CollectionMutationBuilder;
  };
}

export interface AcquireRunResult {
  runId?: string;
  conflict?: boolean;
  error?: string;
}

/**
 * `/collect` is a public entrypoint as well as the submit handoff, so the same
 * geographic/radius contract enforced at submit is enforced here. No provider
 * is called for a draft or an out-of-scope location.
 */
export function assertCollectionEligible(project: {
  status: string;
  city: string | null;
  country: string | null;
  lat: number | string | null;
  lng: number | string | null;
  radius_km: number | string | null;
}): void {
  if (project.status === 'draft' || project.status === 'preliminary_ready') {
    throw new CollectionInputError('Project must be confirmed and submitted before data collection can start.');
  }
  if (!project.city || !project.city.trim()) {
    throw new CollectionInputError('A Pakistan city is required before data collection can start.');
  }
  if (project.country && project.country.toLowerCase() !== PAKISTAN_COUNTRY_CODE.toLowerCase()) {
    throw new CollectionInputError('Data collection is available only for projects inside Pakistan.');
  }
  const lat = Number(project.lat);
  const lng = Number(project.lng);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < PAKISTAN_BOUNDS.minLat ||
    lat > PAKISTAN_BOUNDS.maxLat ||
    lng < PAKISTAN_BOUNDS.minLng ||
    lng > PAKISTAN_BOUNDS.maxLng
  ) {
    throw new CollectionInputError('Valid Pakistan coordinates are required before data collection can start.');
  }
  const radius = Number(project.radius_km);
  if (
    !Number.isFinite(radius) ||
    radius < MIN_COLLECTION_RADIUS_KM ||
    radius > MAX_COLLECTION_RADIUS_KM
  ) {
    throw new CollectionInputError('Analysis radius must be between 5 and 15 km before data collection can start.');
  }
}

export function freshnessFromProvenance(
  provenance: string,
  fallback: DataFreshness,
  observed?: DataFreshness
): DataFreshness {
  if (provenance === 'synthetic_demo') return 'synthetic_demo';
  if (provenance === 'manual_estimate') return 'manual_estimate';
  if (provenance === 'external_api' || provenance === 'licensed_dataset') return fallback;
  return observed ?? fallback;
}

/**
 * Prefer the database claim RPC when the migration has been applied. The
 * fallback keeps the current deployed schema working without allowing a
 * `running → running` takeover: only `pending` or a verified stuck run can be
 * claimed, and every conditional update proves that one row changed.
 */
export async function acquireCollectionRun(
  supabase: CollectionSupabase,
  projectId: string,
  workerId: string
): Promise<AcquireRunResult> {
  const rpc = await supabase.rpc('claim_collection_run', {
    p_project_id: projectId,
    p_worker_id: workerId,
  });
  if (!rpc.error) {
    const claimed = Array.isArray(rpc.data) ? rpc.data[0] : rpc.data;
    if (claimed && typeof claimed === 'object' && 'id' in claimed) {
      return { runId: String((claimed as { id: unknown }).id) };
    }
    return { conflict: true };
  }

  const { data: existingRuns } = await supabase
    .from('project_collection_runs')
    .select('*')
    .eq('project_id', projectId)
    .in('status', ['running', 'pending'])
    .order('started_at', { ascending: false })
    .limit(5);

  const now = Date.now();
  for (const activeRun of existingRuns || []) {
    const startedAt = new Date(String(activeRun.started_at || activeRun.created_at || '')).getTime();
    const age = now - startedAt;

    if (activeRun.status === 'running' && age < STUCK_RUNNING_MS) {
      return { conflict: true };
    }

    if (activeRun.status === 'running' && age >= STUCK_RUNNING_MS) {
      const { data: failed } = await supabase
        .from('project_collection_runs')
        .update({
          status: 'failed',
          completed_at: new Date().toISOString(),
          providers_status: {
            ...((activeRun.providers_status as Record<string, unknown>) || {}),
            _system: {
              status: 'failed',
              provider: 'orchestrator',
              provenance: 'manual_estimate',
              item_count: 0,
              error: 'Collection run marked failed after exceeding the stuck-running timeout.',
            },
          },
        })
        .eq('id', activeRun.id)
        .eq('status', 'running')
        .select('id')
        .maybeSingle();
      if (!failed?.id) return { conflict: true };
      continue;
    }

    if (activeRun.status === 'pending') {
      const { data: claimed } = await supabase
        .from('project_collection_runs')
        .update({
          status: 'running',
          started_at: new Date().toISOString(),
          providers_status: {},
        })
        .eq('id', activeRun.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();
      if (claimed?.id) return { runId: String(claimed.id) };
    }
  }

  const { data: run, error: runError } = await supabase
    .from('project_collection_runs')
    .insert({
      project_id: projectId,
      status: 'running',
      providers_status: {},
      started_at: new Date().toISOString(),
    })
    .select('id')
    .maybeSingle();

  if (run?.id) return { runId: String(run.id) };

  // A racing insert can be rejected by the active-run partial index. Claim the
  // winner only when it is still pending; never take over a live run.
  const { data: winner } = await supabase
    .from('project_collection_runs')
    .select('id, status, started_at, created_at')
    .eq('project_id', projectId)
    .in('status', ['pending', 'running'])
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!winner) {
    return { error: `Failed to initialize collection run: ${runError?.message || 'unknown error'}` };
  }

  if (winner.status === 'pending') {
    const { data: claimed } = await supabase
      .from('project_collection_runs')
      .update({ status: 'running', started_at: new Date().toISOString(), providers_status: {} })
      .eq('id', String(winner.id))
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();
    if (claimed?.id) return { runId: String(claimed.id) };
  }

  return { conflict: true };
}

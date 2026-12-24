import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActiveSnapshotContext } from '@/lib/data-collection/snapshot';
import type { SnapshotSupabase } from '@/lib/data-collection/snapshot';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Verify project ownership
    const { data: project } = await supabase
      .from('projects')
      .select('id, owner_id, status')
      .eq('id', id)
      .maybeSingle();

    if (!project) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    const isAdmin = profile?.role === 'admin';

    if (project.owner_id !== user.id && !isAdmin) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    // Resolve the active aggregation snapshot. Reads never mix rows from
    // different collection runs; failed/empty refreshes keep the previous
    // active snapshot so its run stays the authoritative data source.
    const snapshotContext = await resolveActiveSnapshotContext(
      supabase as unknown as SnapshotSupabase,
      id
    );
    if (snapshotContext.error) {
      return NextResponse.json({ error: snapshotContext.error }, { status: 500 });
    }

    // Fetch the most recent attempt (any status) for failure/freshness display.
    const { data: latestAttempt } = await supabase
      .from('project_collection_runs')
      .select('*')
      .eq('project_id', id)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    // Fetch the run that backs the active snapshot (or legacy latest run).
    let activeRun = null;
    if (snapshotContext.collection_run_id) {
      const { data: snapshotRun } = await supabase
        .from('project_collection_runs')
        .select('*')
        .eq('project_id', id)
        .eq('id', snapshotContext.collection_run_id)
        .maybeSingle();
      activeRun = snapshotRun || null;
    }
    if (!activeRun && snapshotContext.source === 'legacy_latest_run') {
      activeRun = latestAttempt || null;
    }

    // Count only rows belonging to the active snapshot's collection run.
    const scopedRunId = snapshotContext.collection_run_id;
    const scopedCount = async (table: string): Promise<number> => {
      let query = supabase
        .from(table)
        .select('*', { count: 'exact', head: true })
        .eq('project_id', id);
      if (scopedRunId) query = query.eq('run_id', scopedRunId);
      const { count } = await query;
      return count || 0;
    };

    const [compCount, marketCount, trendCount, costCount] = await Promise.all([
      scopedCount('project_competitors'),
      scopedCount('project_market_observations'),
      scopedCount('project_demand_trends'),
      scopedCount('project_cost_estimates'),
    ]);

    const snapshot = snapshotContext.snapshot;
    return NextResponse.json({
      latest_run: activeRun || latestAttempt || null,
      latest_attempt: latestAttempt || null,
      collection_run_id: scopedRunId,
      snapshot_source: snapshotContext.source,
      active_snapshot: snapshot
        ? {
            id: snapshot.id,
            status: snapshot.status,
            validation_status: snapshot.validation_status,
            collection_run_id: snapshot.collection_run_id ?? null,
            scope_key: snapshot.scope_key ?? null,
            category: snapshot.category ?? null,
            city: snapshot.city ?? null,
            district: snapshot.district ?? null,
            area: snapshot.area ?? null,
            counts: snapshot.counts ?? {},
            freshness_summary: snapshot.freshness_summary ?? {},
            missing_data: Array.isArray(snapshot.missing_data) ? snapshot.missing_data : [],
            warnings: Array.isArray(snapshot.warnings) ? snapshot.warnings : [],
            has_stale_data: snapshot.has_stale_data === true,
            failure_reason: snapshot.failure_reason ?? null,
            activated_at: snapshot.activated_at ?? null,
            expires_at: snapshot.expires_at ?? null,
            staged_at: snapshot.staged_at ?? null,
          }
        : null,
      has_data: compCount + marketCount + trendCount + costCount > 0,
      summary: {
        competitor_count: compCount,
        market_metric_count: marketCount,
        has_trend_data: trendCount > 0,
        cost_estimate_count: costCount,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

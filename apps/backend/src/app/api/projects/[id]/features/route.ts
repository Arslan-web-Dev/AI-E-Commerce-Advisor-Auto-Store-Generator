import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

interface RouteContext {
  params: Promise<{ id: string }>;
}

const ELIGIBLE_COLLECTION_STATUSES = ['completed', 'partial'];

function mismatch(message: string) {
  return NextResponse.json({ error: `Feature/provenance mismatch: ${message}` }, { status: 409 });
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
    const { data: project, error: projectError } = await supabase
      .from('projects')
      .select('id, owner_id')
      .eq('id', id)
      .maybeSingle();

    if (projectError) {
      return NextResponse.json({ error: projectError.message }, { status: 500 });
    }
    if (!project) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    if (profileError) {
      return NextResponse.json({ error: profileError.message }, { status: 500 });
    }

    const isAdmin = profile?.role === 'admin';
    if (project.owner_id !== user.id && !isAdmin) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    // Features are read first; the run and its collection snapshot are then
    // resolved through the foreign keys on that exact feature row.
    const { data: features, error: featuresError } = await supabase
      .from('project_features')
      .select('*')
      .eq('project_id', id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (featuresError) {
      return NextResponse.json({ error: featuresError.message }, { status: 500 });
    }

    if (!features) {
      return NextResponse.json({
        features: null,
        latest_run: null,
        collection_run: null,
        has_features: false,
      });
    }

    const { data: processingRun, error: runError } = await supabase
      .from('project_processing_runs')
      .select('*')
      .eq('id', features.processing_run_id)
      .eq('project_id', id)
      .maybeSingle();

    if (runError) {
      return NextResponse.json({ error: runError.message }, { status: 500 });
    }
    if (!processingRun) {
      return mismatch('the feature row references a processing run that does not belong to this project.');
    }
    if (processingRun.status !== 'completed' && processingRun.status !== 'partial') {
      return mismatch('the linked processing run is not completed or partial.');
    }
    if (!processingRun.collection_run_id) {
      return mismatch('the linked processing run is not tied to a collection snapshot.');
    }

    const { data: collectionRun, error: collectionError } = await supabase
      .from('project_collection_runs')
      .select('id, project_id, status, started_at, completed_at')
      .eq('id', processingRun.collection_run_id)
      .eq('project_id', id)
      .maybeSingle();

    if (collectionError) {
      return NextResponse.json({ error: collectionError.message }, { status: 500 });
    }
    if (!collectionRun) {
      return mismatch('the linked collection snapshot does not belong to this project.');
    }
    if (!ELIGIBLE_COLLECTION_STATUSES.includes(collectionRun.status)) {
      return mismatch('the linked collection snapshot is not completed or partial.');
    }

    // When the processing run was bound to an activated aggregation snapshot,
    // return its freshness/missing-data metadata with the features.
    let aggregationSnapshot = null;
    if (processingRun.aggregation_snapshot_id) {
      const { data: snapshotRow } = await supabase
        .from('aggregation_snapshots')
        .select(
          'id, status, validation_status, collection_run_id, scope_key, freshness_summary, missing_data, warnings, has_stale_data, activated_at, expires_at, staged_at, failure_reason'
        )
        .eq('id', processingRun.aggregation_snapshot_id)
        .maybeSingle();
      aggregationSnapshot = snapshotRow || null;
    }

    return NextResponse.json({
      features,
      latest_run: { ...processingRun, collection_run: collectionRun },
      collection_run: collectionRun,
      aggregation_snapshot: aggregationSnapshot,
      has_features: true,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

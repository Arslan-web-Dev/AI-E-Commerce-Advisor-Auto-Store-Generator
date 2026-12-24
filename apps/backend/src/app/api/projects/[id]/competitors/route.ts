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

    // Ownership check
    const { data: project } = await supabase
      .from('projects')
      .select('owner_id')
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

    const url = new URL(request.url);
    const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10));
    const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get('limit') || '20', 10)));
    const offset = (page - 1) * limit;

    // Reads only ever return rows from the active aggregation snapshot's
    // collection run; historical/failed runs are never mixed in.
    const snapshotContext = await resolveActiveSnapshotContext(
      supabase as unknown as SnapshotSupabase,
      id
    );
    if (snapshotContext.error) {
      return NextResponse.json({ error: snapshotContext.error }, { status: 500 });
    }
    if (!snapshotContext.collection_run_id) {
      return NextResponse.json({
        competitors: [],
        pagination: { page, limit, total: 0, total_pages: 0 },
      });
    }

    const { data: competitors, count, error } = await supabase
      .from('project_competitors')
      .select('*', { count: 'exact' })
      .eq('project_id', id)
      .eq('run_id', snapshotContext.collection_run_id)
      .order('distance_km', { ascending: true })
      .range(offset, offset + limit - 1);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      competitors: competitors || [],
      pagination: {
        page,
        limit,
        total: count || 0,
        total_pages: Math.ceil((count || 0) / limit),
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

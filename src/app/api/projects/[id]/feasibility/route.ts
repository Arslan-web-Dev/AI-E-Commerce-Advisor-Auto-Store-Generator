import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { processFeasibility } from '@/lib/scoring/mcda';

type RouteContext = { params: Promise<{ id: string }> };
type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

const READY_PROCESSING_STATUSES = ['completed', 'partial'];

/** Explicit ownership/admin check; RLS remains the second line of defence. */
async function authorizeProject(
  supabase: SupabaseServerClient,
  projectId: string,
  userId: string
): Promise<NextResponse | null> {
  const { data: project, error: projectError } = await supabase
    .from('projects')
    .select('id, owner_id')
    .eq('id', projectId)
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
    .eq('id', userId)
    .maybeSingle();

  if (profileError) {
    return NextResponse.json({ error: profileError.message }, { status: 500 });
  }
  if (project.owner_id !== userId && profile?.role !== 'admin') {
    return NextResponse.json({ error: 'Access denied' }, { status: 403 });
  }
  return null;
}

// GET latest completed feasibility score for a project
export async function GET(request: Request, { params }: RouteContext) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id: projectId } = await params;
    const denied = await authorizeProject(supabase, projectId, user.id);
    if (denied) return denied;

    const { data: run, error } = await supabase
      .from('project_feasibility_runs')
      .select(`
        *,
        project_processing_runs (
          quality_score,
          data_completeness,
          created_at
        )
      `)
      .eq('project_id', projectId)
      .eq('status', 'completed')
      // OI-6 is open: a supervised-model row is never served as a score.
      .in('scoring_mode', ['provisional_mcda', 'unavailable'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { error: `Failed to fetch feasibility run: ${error.message}` },
        { status: 500 }
      );
    }

    return NextResponse.json({ data: run ?? null });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// POST to trigger a new feasibility scoring run
export async function POST(request: Request, { params }: RouteContext) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id: projectId } = await params;
    const denied = await authorizeProject(supabase, projectId, user.id);
    if (denied) return denied;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
    }
    const processingRunId =
      body && typeof body === 'object'
        ? (body as { processing_run_id?: unknown }).processing_run_id
        : undefined;
    if (typeof processingRunId !== 'string' || !processingRunId.trim()) {
      return NextResponse.json({ error: 'processing_run_id is required' }, { status: 400 });
    }

    // Validate the requested run before scoring it. processFeasibility repeats
    // these checks for callers that use the library directly.
    const { data: processingRun, error: runError } = await supabase
      .from('project_processing_runs')
      .select('id, project_id, status')
      .eq('id', processingRunId)
      .maybeSingle();

    if (runError) {
      return NextResponse.json({ error: runError.message }, { status: 500 });
    }
    if (!processingRun) {
      return NextResponse.json({ error: 'Processing run not found' }, { status: 404 });
    }
    if (processingRun.project_id !== projectId) {
      return NextResponse.json(
        { error: 'Processing run does not belong to this project.' },
        { status: 403 }
      );
    }
    if (!READY_PROCESSING_STATUSES.includes(processingRun.status)) {
      return NextResponse.json({ error: 'Processing run is not ready for scoring.' }, { status: 400 });
    }

    const result = await processFeasibility(supabase, projectId, processingRunId);
    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: result.status || 500 });
    }
    const report = 'data' in result ? result.data : null;
    if (!report) {
      return NextResponse.json(
        { error: 'Feasibility report could not be persisted.' },
        { status: 500 }
      );
    }

    return NextResponse.json({ data: report });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

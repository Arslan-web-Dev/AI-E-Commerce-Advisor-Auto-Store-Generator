import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { isMissingAttemptTableError } from '@/lib/attempts/feasibility-attempt';
import { buildDashboardMetrics } from '@/lib/reports/dashboard';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' } as const;

/**
 * GET /api/dashboard/metrics
 * Entrepreneur dashboard KPIs + per-project feasibility attempt summaries.
 * Owners see only their own projects/attempts; admins get an all-projects
 * inspection scope. Attempt data degrades explicitly when the B4 table is not
 * yet migrated on the deployment.
 */
export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();
    const isAdmin = profile?.role === 'admin';

    let projectQuery = supabase.from('projects').select('*');
    if (!isAdmin) projectQuery = projectQuery.eq('owner_id', user.id);
    const { data: projects, error: projectsError } = await projectQuery.order('updated_at', {
      ascending: false,
    });
    if (projectsError) {
      return NextResponse.json(
        { error: projectsError.message || 'Failed to load projects.' },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    let attempts: Record<string, unknown>[] = [];
    let attemptsUnavailable = false;
    try {
      let attemptQuery = supabase.from('feasibility_attempts').select('*');
      if (!isAdmin) attemptQuery = attemptQuery.eq('owner_id', user.id);
      const { data, error } = await attemptQuery.order('attempt_number', { ascending: false });
      if (error) {
        if (isMissingAttemptTableError(error)) {
          attemptsUnavailable = true;
        } else {
          return NextResponse.json(
            { error: error.message || 'Failed to load feasibility attempts.' },
            { status: 500, headers: NO_STORE_HEADERS }
          );
        }
      } else if (Array.isArray(data)) {
        attempts = data as unknown as Record<string, unknown>[];
      }
    } catch (err: unknown) {
      const dbError = { message: err instanceof Error ? err.message : String(err) };
      if (isMissingAttemptTableError(dbError)) {
        attemptsUnavailable = true;
      } else {
        return NextResponse.json({ error: dbError.message }, { status: 500, headers: NO_STORE_HEADERS });
      }
    }

    const metrics = buildDashboardMetrics({
      projects: Array.isArray(projects) ? projects : [],
      attempts,
      scope: isAdmin ? 'admin' : 'owner',
      viewerId: user.id,
      attemptsUnavailable,
    });

    return NextResponse.json({ data: metrics }, { headers: NO_STORE_HEADERS });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE_HEADERS });
  }
}

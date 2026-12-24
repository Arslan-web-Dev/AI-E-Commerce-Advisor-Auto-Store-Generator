import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { isMissingAttemptTableError } from '@/lib/attempts/feasibility-attempt';
import { buildAdminInspection } from '@/lib/reports/dashboard';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' } as const;
const ADMIN_INSPECTION_LIMIT = 500;

/**
 * GET /api/admin/feasibility
 * System-admin inspection of all projects and their feasibility attempt
 * history. Admin role is verified server-side from `profiles`; no service-role
 * client is used. Missing attempt history degrades with an explicit disclosure.
 */
export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();
    if (profile?.role !== 'admin') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: NO_STORE_HEADERS });
    }

    const [projectsResult, attemptsResult] = await Promise.all([
      supabase
        .from('projects')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(ADMIN_INSPECTION_LIMIT),
      (async () => {
        try {
          const { data, error } = await supabase
            .from('feasibility_attempts')
            .select('*')
            .order('attempt_number', { ascending: false })
            .limit(ADMIN_INSPECTION_LIMIT);
          return { data, error };
        } catch (err: unknown) {
          return { data: null, error: { message: err instanceof Error ? err.message : String(err) } };
        }
      })(),
    ]);

    if (projectsResult.error) {
      return NextResponse.json(
        { error: projectsResult.error.message || 'Failed to load projects.' },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    let attempts: Record<string, unknown>[] = [];
    let attemptsUnavailable = false;
    if (attemptsResult.error) {
      if (isMissingAttemptTableError(attemptsResult.error)) {
        attemptsUnavailable = true;
      } else {
        return NextResponse.json(
          { error: attemptsResult.error.message || 'Failed to load feasibility attempts.' },
          { status: 500, headers: NO_STORE_HEADERS }
        );
      }
    } else if (Array.isArray(attemptsResult.data)) {
      attempts = attemptsResult.data as unknown as Record<string, unknown>[];
    }

    const projects = Array.isArray(projectsResult.data) ? projectsResult.data : [];
    const inspection = buildAdminInspection({
      projects,
      attempts,
      attemptsUnavailable,
      sampled: projects.length >= ADMIN_INSPECTION_LIMIT || attempts.length >= ADMIN_INSPECTION_LIMIT,
    });

    return NextResponse.json({ data: inspection }, { headers: NO_STORE_HEADERS });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE_HEADERS });
  }
}

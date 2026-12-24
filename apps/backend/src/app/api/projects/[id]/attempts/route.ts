import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireProjectAccess } from '@/lib/security/project-authorization-route';
import {
  asAttemptSupabase,
  createAttempt,
  listAttempts,
} from '@/lib/attempts/feasibility-attempt';

interface RouteContext {
  params: Promise<{ id: string }>;
}

function parseInputs(body: unknown): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  const record = body as Record<string, unknown>;
  if ('inputs' in record) return record.inputs;
  if ('overrides' in record) return record.overrides;
  return record;
}

/**
 * GET /api/projects/[id]/attempts
 * Lists every feasibility attempt for a project (newest first). Read access is
 * owner-or-admin via requireProjectAccess + forced RLS.
 */
export async function GET(_request: NextRequest, context: RouteContext) {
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

    const gate = await requireProjectAccess(supabase, id, user.id);
    if (gate.response) return gate.response;

    const listed = await listAttempts(asAttemptSupabase(supabase), id);
    if (listed.error) {
      return NextResponse.json({ error: listed.error }, { status: 500 });
    }

    return NextResponse.json({
      project_id: id,
      attempts: listed.attempts,
      count: listed.attempts.length,
      unavailable: listed.unavailable,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * POST /api/projects/[id]/attempts
 * Creates a new immutable-input feasibility attempt for the project container.
 * Owner-only: admins have visibility but do not create attempts for others.
 * Supports unlimited attempts; retries pass retry_of_attempt_id and create a
 * brand new attempt (history is never overwritten).
 */
export async function POST(request: NextRequest, context: RouteContext) {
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

    const { data: project, error: projectError } = await supabase
      .from('projects')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (projectError) {
      return NextResponse.json({ error: projectError.message }, { status: 500 });
    }
    if (!project) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }
    if (project.owner_id !== user.id) {
      return NextResponse.json(
        { error: 'Access denied: only the project owner can create feasibility attempts.' },
        { status: 403 }
      );
    }

    let body: unknown = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    if (body !== null && (typeof body !== 'object' || Array.isArray(body))) {
      return NextResponse.json({ error: 'Request body must be a JSON object.' }, { status: 400 });
    }

    const record = (body ?? {}) as Record<string, unknown>;
    const retryOfAttemptId =
      typeof record.retry_of_attempt_id === 'string' && record.retry_of_attempt_id.trim()
        ? record.retry_of_attempt_id.trim()
        : null;

    const created = await createAttempt(
      asAttemptSupabase(supabase),
      id,
      project as Record<string, unknown>,
      parseInputs(body),
      { retryOfAttemptId }
    );

    if (created.unavailable) {
      return NextResponse.json(
        {
          error: 'Feasibility attempts are not available on this deployment.',
          unavailable: true,
        },
        { status: 503 }
      );
    }
    if (created.error || !created.attempt) {
      return NextResponse.json(
        { error: created.error || 'Failed to create feasibility attempt.', details: created.details },
        { status: created.status ?? 500 }
      );
    }

    return NextResponse.json(
      {
        message: 'Feasibility attempt created. Generate the preliminary assessment before confirmation.',
        attempt: created.attempt,
      },
      { status: 201 }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

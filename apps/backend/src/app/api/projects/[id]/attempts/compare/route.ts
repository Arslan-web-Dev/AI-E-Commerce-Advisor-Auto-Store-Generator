import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireProjectAccess } from '@/lib/security/project-authorization-route';
import {
  asAttemptSupabase,
  compareAttempts,
} from '@/lib/attempts/feasibility-attempt';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/projects/[id]/attempts/compare?ids=a,b
 * Compares 2-5 attempts of the same project (inputs, scores, status, snapshot
 * freshness) without mutating any historical attempt.
 */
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

    const gate = await requireProjectAccess(supabase, id, user.id);
    if (gate.response) return gate.response;

    const url = new URL(request.url);
    const raw = url.searchParams.get('ids') ?? url.searchParams.get('attempt_ids') ?? '';
    const ids = raw
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);

    if (ids.length < 2 || ids.length > 5) {
      return NextResponse.json(
        { error: 'Select between 2 and 5 attempts to compare.' },
        { status: 400 }
      );
    }

    const compared = await compareAttempts(asAttemptSupabase(supabase), id, ids);
    if (compared.unavailable) {
      return NextResponse.json(
        {
          error: 'Feasibility attempts are not available on this deployment.',
          unavailable: true,
        },
        { status: 503 }
      );
    }
    if (compared.error || !compared.comparison) {
      return NextResponse.json(
        { error: compared.error || 'Failed to compare feasibility attempts.' },
        { status: compared.status ?? 500 }
      );
    }

    return NextResponse.json({
      project_id: id,
      comparison: compared.comparison,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

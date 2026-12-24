import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { runDataCollection } from '@/lib/data-collection/orchestrator';
import { isCategoryConfirmationMatch } from '@/lib/feasibility/preliminary';
import {
  asAttemptSupabase,
  confirmAttempt,
  getAttempt,
  markAttemptFailed,
} from '@/lib/attempts/feasibility-attempt';

interface RouteContext {
  params: Promise<{ id: string; attemptId: string }>;
}

/**
 * POST /api/projects/[id]/attempts/[attemptId]/confirm
 * Stage B of BR-04 for one immutable attempt:
 *   - owner only, explicit confirmed === true, category must match attempt
 *   - requires the attempt's own linked preliminary assessment
 *   - confirm_feasibility_attempt RPC atomically gates submitted state
 *   - only after confirmation does Smart Data Aggregation start (scoped to
 *     this attempt's immutable inputs)
 */
export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { id, attemptId } = await context.params;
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
        { error: 'Access denied: only the project owner can confirm feasibility attempts.' },
        { status: 403 }
      );
    }

    const loaded = await getAttempt(asAttemptSupabase(supabase), id, attemptId);
    if (loaded.unavailable) {
      return NextResponse.json(
        {
          error: 'Feasibility attempts are not available on this deployment.',
          unavailable: true,
        },
        { status: 503 }
      );
    }
    if (loaded.error || !loaded.attempt) {
      return NextResponse.json(
        { error: loaded.error || 'Feasibility attempt not found.' },
        { status: loaded.status ?? 404 }
      );
    }
    let attempt = loaded.attempt;

    // Idempotent: already confirmed/submitted/completed attempt.
    if (
      attempt.status === 'submitted' ||
      attempt.status === 'analyzing' ||
      attempt.status === 'completed'
    ) {
      return NextResponse.json({
        message: 'Feasibility attempt has already been confirmed and submitted for detailed analysis',
        confirmed: true,
        already_submitted: true,
        attempt,
        project,
        attempt_id: attempt.id,
        collection: null,
      });
    }

    if (attempt.status === 'failed') {
      return NextResponse.json(
        { error: 'Failed feasibility attempts cannot be confirmed; create a new attempt.' },
        { status: 409 }
      );
    }

    let body: { confirmed?: unknown; confirmed_category?: unknown } = {};
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'Explicit confirmation payload is required.' },
        { status: 400 }
      );
    }

    if (body.confirmed !== true) {
      return NextResponse.json(
        {
          error: 'Explicit confirmation (confirmed: true) is required before detailed analysis can start.',
        },
        { status: 400 }
      );
    }

    const confirmedCategory =
      typeof body.confirmed_category === 'string' ? body.confirmed_category.trim() : '';
    if (!confirmedCategory) {
      return NextResponse.json(
        { error: 'confirmed_category is required to confirm the business category.' },
        { status: 400 }
      );
    }

    if (!isCategoryConfirmationMatch(attempt.category, confirmedCategory)) {
      return NextResponse.json(
        {
          error: 'Confirmed business category does not match the attempt category.',
          expected_category: attempt.category,
        },
        { status: 400 }
      );
    }

    if (!attempt.preliminary_assessment_id) {
      return NextResponse.json(
        { error: 'No preliminary assessment is linked to this attempt.' },
        { status: 409 }
      );
    }

    const confirmed = await confirmAttempt(
      asAttemptSupabase(supabase),
      attempt,
      confirmedCategory
    );
    if (confirmed.unavailable) {
      return NextResponse.json(
        {
          error: 'Feasibility attempts are not available on this deployment.',
          unavailable: true,
        },
        { status: 503 }
      );
    }
    if (confirmed.error) {
      return NextResponse.json(
        { error: confirmed.error },
        { status: confirmed.status ?? 409 }
      );
    }
    if (confirmed.alreadySubmitted) {
      return NextResponse.json({
        message: 'Feasibility attempt has already been confirmed and submitted for detailed analysis',
        confirmed: true,
        already_submitted: true,
        attempt: confirmed.attempt ?? attempt,
        project,
        attempt_id: attemptId,
        collection: null,
      });
    }
    attempt = confirmed.attempt ?? attempt;

    let collectionResult = null;
    try {
      collectionResult = await runDataCollection(id, user.id, { attemptId });
    } catch (collErr) {
      console.warn('Attempt data collection handoff notice:', collErr);
      const message = collErr instanceof Error ? collErr.message : String(collErr);
      const failed = await markAttemptFailed(asAttemptSupabase(supabase), attemptId, message);
      if (failed.attempt) attempt = failed.attempt;
      collectionResult = {
        success: false,
        status: 'failed',
        error: message,
      };
    }

    return NextResponse.json({
      message: 'Attempt preliminary assessment confirmed. Detailed feasibility analysis has started.',
      confirmed: true,
      confirmed_category: attempt.confirmed_category ?? confirmedCategory,
      project,
      attempt,
      attempt_id: attempt.id,
      collection: collectionResult,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { runDataCollection } from '@/lib/data-collection/orchestrator';
import { isCategoryConfirmationMatch } from '@/lib/feasibility/preliminary';
import {
  asAttemptSupabase,
  confirmAttempt,
  ensureAttemptForProject,
  linkAttemptPreliminary,
  markAttemptFailed,
} from '@/lib/attempts/feasibility-attempt';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Stage B of BR-04 — explicit confirmation of the preliminary assessment.
 *
 * Requires:
 *   - the project is owned by the caller and in 'preliminary_ready' status
 *   - a linked preliminary assessment exists
 *   - body.confirmed === true and body.confirmed_category matches the project category
 *
 * Only after the confirmation RPC succeeds does Smart Data Aggregation start.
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

    const { data: project, error: fetchError } = await supabase
      .from('projects')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchError) {
      return NextResponse.json({ error: fetchError.message }, { status: 500 });
    }

    if (!project) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    if (project.owner_id !== user.id) {
      return NextResponse.json({ error: 'Access denied: You do not own this project' }, { status: 403 });
    }

    // Idempotent: detailed analysis was already confirmed.
    if (project.status === 'submitted' || project.status === 'analyzing' || project.status === 'completed') {
      return NextResponse.json({
        message: 'Project has already been confirmed and submitted for detailed feasibility analysis',
        project,
        report_id: project.report_id,
        confirmed: true,
        already_submitted: true,
      });
    }

    if (project.status !== 'preliminary_ready') {
      return NextResponse.json(
        {
          error:
            'A preliminary feasibility assessment must be generated before confirming. ' +
            'Run the preliminary assessment first.',
        },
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
        { error: 'Explicit confirmation (confirmed: true) is required before detailed analysis can start.' },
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

    if (!isCategoryConfirmationMatch(project.category, confirmedCategory)) {
      return NextResponse.json(
        {
          error: 'Confirmed business category does not match the project category.',
          expected_category: project.category,
        },
        { status: 400 }
      );
    }

    if (!project.preliminary_assessment_id) {
      return NextResponse.json(
        { error: 'No preliminary assessment is linked to this project.' },
        { status: 409 }
      );
    }

    // Atomic confirmation + guarded submit (DB enforces the gate independently).
    const { data: rpcData, error: rpcError } = await supabase.rpc('confirm_project_for_feasibility', {
      p_project_id: id,
      p_confirmed_category: confirmedCategory,
    });

    if (rpcError || !rpcData?.success) {
      const message = rpcError?.message || 'Confirmation RPC returned an unsuccessful result';
      console.error('[Confirm Project] Confirmation RPC failed:', message);
      const isClientError =
        /category|preliminary|confirm|required|must be|does not match/i.test(message);
      return NextResponse.json(
        {
          error: isClientError
            ? message
            : 'Failed to confirm the preliminary assessment. Please retry.',
        },
        { status: isClientError ? 400 : 500 }
      );
    }

    const reportId = rpcData.report_id ?? null;
    const { data: refreshedProj } = await supabase
      .from('projects')
      .select('*')
      .eq('id', id)
      .single();

    // Start Smart Data Aggregation only for a newly confirmed project.
    let attemptId: string | undefined;
    let attemptSummary: Record<string, unknown> | null = null;
    if (rpcData.already_submitted !== true) {
      // B4: confirm the separate feasibility attempt entity (its own lifecycle
      // and immutable input snapshot). Pre-B4 deployments fall back cleanly.
      try {
        const attemptClient = asAttemptSupabase(supabase);
        const preliminaryId = project.preliminary_assessment_id
          ? String(project.preliminary_assessment_id)
          : null;
        const ensured = await ensureAttemptForProject(
          attemptClient,
          id,
          project,
          preliminaryId ? { assessmentId: preliminaryId, result: {} } : undefined
        );
        if (!ensured.unavailable) {
          if (ensured.error) {
            return NextResponse.json(
              { error: ensured.error },
              { status: ensured.status ?? 500 }
            );
          }
          let currentAttempt = ensured.attempt;
          if (currentAttempt && !currentAttempt.preliminary_assessment_id && preliminaryId) {
            const linked = await linkAttemptPreliminary(attemptClient, currentAttempt, {
              preliminaryAssessmentId: preliminaryId,
            });
            if (linked.error && !linked.unavailable) {
              return NextResponse.json(
                { error: linked.error },
                { status: linked.status ?? 500 }
              );
            }
            currentAttempt = linked.attempt ?? currentAttempt;
          }
          if (currentAttempt) {
            if (
              currentAttempt.status !== 'submitted' &&
              currentAttempt.status !== 'analyzing' &&
              currentAttempt.status !== 'completed'
            ) {
              const confirmedAttempt = await confirmAttempt(
                attemptClient,
                currentAttempt,
                confirmedCategory
              );
              if (confirmedAttempt.error && !confirmedAttempt.unavailable) {
                return NextResponse.json(
                  { error: confirmedAttempt.error },
                  { status: confirmedAttempt.status ?? 409 }
                );
              }
              currentAttempt = confirmedAttempt.attempt ?? currentAttempt;
            }
            attemptId = currentAttempt.id;
            attemptSummary = {
              id: currentAttempt.id,
              attempt_number: currentAttempt.attempt_number,
              status: currentAttempt.status,
              category: currentAttempt.category,
              preliminary_assessment_id: currentAttempt.preliminary_assessment_id,
              confirmed_category: currentAttempt.confirmed_category,
            };
          }
        }
      } catch (attemptErr) {
        console.warn('[Confirm Project] Feasibility attempt linkage notice:', attemptErr);
      }
    }

    let collectionResult = null;
    if (rpcData.already_submitted === true) {
      collectionResult = {
        success: true,
        status: 'partial',
        error: 'Project was already confirmed; no duplicate collection run was created.',
      };
    } else {
      try {
        collectionResult = await runDataCollection(
          id,
          user.id,
          attemptId ? { attemptId } : undefined
        );
      } catch (collErr) {
        console.warn('Initial data collection handoff notice:', collErr);
        if (attemptId) {
          const message = collErr instanceof Error ? collErr.message : String(collErr);
          await markAttemptFailed(asAttemptSupabase(supabase), attemptId, message);
        }
      }
    }

    return NextResponse.json({
      message: 'Preliminary assessment confirmed. Detailed feasibility analysis has started.',
      confirmed: true,
      confirmed_category: rpcData.confirmed_category ?? confirmedCategory,
      project: refreshedProj || project,
      report_id: reportId,
      attempt_id: attemptId ?? null,
      attempt: attemptSummary,
      collection: collectionResult,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

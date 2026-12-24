import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { validateCompleteProject } from '@/lib/validation/project';
import { convertUsdToPkr } from '@/lib/currency/exchange-rate';
import { PAKISTAN_BOUNDS } from '@/lib/geo/pakistan-geography';
import { buildPreliminaryAssessment } from '@/lib/feasibility/preliminary';
import {
  asAttemptSupabase,
  getAttempt,
  isMissingAttemptColumnError,
  linkAttemptPreliminary,
  mapAttemptToProject,
} from '@/lib/attempts/feasibility-attempt';

interface RouteContext {
  params: Promise<{ id: string; attemptId: string }>;
}

function compactPreliminaryResult(
  assessment: ReturnType<typeof buildPreliminaryAssessment>,
  assessmentId: string
): Record<string, unknown> {
  return {
    assessment_id: assessmentId,
    stage: assessment.stage,
    label: assessment.label,
    score: assessment.score,
    score_kind: assessment.score_kind,
    score_method: assessment.score_method,
    assessment_version: assessment.assessment_version,
    engine_version: assessment.engine_version,
    category_id: assessment.category_id,
    category_name: assessment.category_name,
    verified_information: assessment.verified_information,
    missing_information: assessment.missing_information,
    user_assumptions: assessment.user_assumptions,
    deterministic_estimates: assessment.deterministic_estimates,
    preliminary_risks: assessment.preliminary_risks,
    limitations: assessment.limitations,
    recommendations: assessment.recommendations,
  };
}

/**
 * POST /api/projects/[id]/attempts/[attemptId]/preliminary
 * Generates the PRELIMINARY assessment for one immutable attempt using only
 * that attempt's snapshotted inputs. Does not start Smart Data Aggregation.
 */
export async function POST(_request: NextRequest, context: RouteContext) {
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
        { error: 'Access denied: only the project owner can generate attempt assessments.' },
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
    const attempt = loaded.attempt;

    // Idempotent: this attempt already owns its preliminary assessment.
    if (attempt.preliminary_assessment_id) {
      const { data: existing } = await supabase
        .from('preliminary_assessments')
        .select('*')
        .eq('id', attempt.preliminary_assessment_id)
        .eq('project_id', id)
        .maybeSingle();
      return NextResponse.json({
        message:
          'Preliminary assessment already generated for this attempt. Explicit confirmation is required before detailed analysis.',
        stage: 'preliminary',
        status: attempt.status,
        preliminary: existing ?? null,
        preliminary_assessment_id: attempt.preliminary_assessment_id,
        attempt,
        already_preliminary: true,
        collection_started: false,
      });
    }

    if (attempt.status === 'failed') {
      return NextResponse.json(
        { error: 'Failed feasibility attempts are immutable; create a new attempt to retry.' },
        { status: 409 }
      );
    }
    if (
      attempt.status === 'submitted' ||
      attempt.status === 'analyzing' ||
      attempt.status === 'completed'
    ) {
      return NextResponse.json(
        { error: 'This feasibility attempt has already been confirmed and submitted.' },
        { status: 409 }
      );
    }

    const effectiveProject = mapAttemptToProject(
      attempt,
      project as Record<string, unknown>
    );

    // Server-side validation of the attempt's immutable inputs.
    const validation = validateCompleteProject(effectiveProject);
    if (!validation.valid) {
      return NextResponse.json(
        {
          error: 'Cannot generate preliminary assessment: required fields are missing or invalid',
          details: validation.errors,
        },
        { status: 400 }
      );
    }

    const lat = Number(effectiveProject.lat);
    const lng = Number(effectiveProject.lng);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < PAKISTAN_BOUNDS.minLat ||
      lat > PAKISTAN_BOUNDS.maxLat ||
      lng < PAKISTAN_BOUNDS.minLng ||
      lng > PAKISTAN_BOUNDS.maxLng
    ) {
      return NextResponse.json(
        {
          error:
            'Valid Pakistan coordinates are required for feasibility assessment ' +
            `(Lat: ${PAKISTAN_BOUNDS.minLat}–${PAKISTAN_BOUNDS.maxLat}, Lng: ${PAKISTAN_BOUNDS.minLng}–${PAKISTAN_BOUNDS.maxLng}).`,
        },
        { status: 400 }
      );
    }

    if (typeof effectiveProject.city !== 'string' || !effectiveProject.city.trim()) {
      return NextResponse.json(
        { error: 'Please specify a target city within Pakistan before submitting.' },
        { status: 400 }
      );
    }

    if (
      effectiveProject.country &&
      String(effectiveProject.country).toLowerCase() !== 'pakistan' &&
      String(effectiveProject.country).toUpperCase() !== 'PK'
    ) {
      return NextResponse.json(
        { error: 'This platform evaluates business feasibility exclusively within Pakistan.' },
        { status: 400 }
      );
    }

    const requestedRadiusKm = Number(effectiveProject.radius_km);
    if (!Number.isFinite(requestedRadiusKm) || requestedRadiusKm < 5 || requestedRadiusKm > 15) {
      return NextResponse.json(
        { error: 'Analysis radius must be between 5 and 15 km (10 km standard default).' },
        { status: 400 }
      );
    }

    const rawBudget = Number(effectiveProject.budget_amount);
    let budgetPkr = Number(effectiveProject.budget_pkr);
    if (!Number.isFinite(budgetPkr) || budgetPkr <= 0) {
      budgetPkr =
        String(effectiveProject.budget_currency || 'PKR').toUpperCase() === 'USD'
          ? convertUsdToPkr(rawBudget)
          : Math.round(rawBudget);
    }
    if (!Number.isFinite(budgetPkr) || budgetPkr < 10_000 || budgetPkr > 50_000_000) {
      return NextResponse.json(
        { error: 'Project investment capital must be between Rs. 10,000 and Rs. 50,000,000 PKR.' },
        { status: 400 }
      );
    }

    const assessment = buildPreliminaryAssessment(effectiveProject);
    const preliminaryInsert: Record<string, unknown> = {
      project_id: id,
      owner_id: user.id,
      attempt_id: attempt.id,
      assessment_version: assessment.assessment_version,
      engine_version: assessment.engine_version,
      stage: assessment.stage,
      label: assessment.label,
      score: assessment.score,
      score_kind: assessment.score_kind,
      score_method: assessment.score_method,
      category_id: assessment.category_id,
      category_name: assessment.category_name,
      verified_information: assessment.verified_information,
      missing_information: assessment.missing_information,
      user_assumptions: assessment.user_assumptions,
      deterministic_estimates: assessment.deterministic_estimates,
      preliminary_risks: assessment.preliminary_risks,
      limitations: assessment.limitations,
      recommendations: assessment.recommendations,
      financial_result: assessment.financial_result,
      provenance: assessment.provenance,
    };

    let { data: assessmentRow, error: insertError } = await supabase
      .from('preliminary_assessments')
      .insert(preliminaryInsert)
      .select('*')
      .single();

    if (insertError && isMissingAttemptColumnError(insertError)) {
      const legacyInsert = { ...preliminaryInsert };
      delete legacyInsert.attempt_id;
      ({ data: assessmentRow, error: insertError } = await supabase
        .from('preliminary_assessments')
        .insert(legacyInsert)
        .select('*')
        .single());
    }

    if (insertError || !assessmentRow) {
      console.error(
        '[Attempt Preliminary] Failed to persist assessment:',
        insertError?.message
      );
      return NextResponse.json(
        { error: 'Failed to persist preliminary assessment. Please retry.' },
        { status: 500 }
      );
    }

    const linked = await linkAttemptPreliminary(asAttemptSupabase(supabase), attempt, {
      preliminaryAssessmentId: String(assessmentRow.id),
      preliminaryResult: compactPreliminaryResult(assessment, String(assessmentRow.id)),
      provenance: {
        source: 'preliminary_assessment',
        assessment_id: String(assessmentRow.id),
        engine_version: assessment.engine_version,
      },
    });
    if (linked.unavailable) {
      return NextResponse.json(
        {
          error: 'Feasibility attempts are not available on this deployment.',
          unavailable: true,
        },
        { status: 503 }
      );
    }
    if (linked.error) {
      return NextResponse.json(
        { error: linked.error },
        { status: linked.status ?? 500 }
      );
    }

    // Keep the project container pointing at its newest preliminary when it is
    // still editable; never overwrite a confirmed/submitted project.
    try {
      const projectUpdate: Record<string, unknown> = {
        preliminary_assessment_id: assessmentRow.id,
        current_step: 3,
      };
      if (project.status === 'draft') {
        projectUpdate.status = 'preliminary_ready';
      }
      await supabase
        .from('projects')
        .update(projectUpdate)
        .eq('id', id)
        .eq('owner_id', user.id)
        .in('status', ['draft', 'preliminary_ready']);
    } catch (projectUpdateErr) {
      console.warn(
        '[Attempt Preliminary] Project container sync skipped:',
        projectUpdateErr
      );
    }

    const updatedAttempt = linked.attempt ?? attempt;

    return NextResponse.json({
      message:
        'Preliminary feasibility assessment generated (PRELIMINARY). Review it and explicitly confirm ' +
        'the business category before Smart Data Aggregation starts.',
      stage: 'preliminary',
      status: updatedAttempt.status,
      preliminary_assessment_id: assessmentRow.id,
      preliminary: assessmentRow,
      attempt: updatedAttempt,
      already_preliminary: false,
      collection_started: false,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

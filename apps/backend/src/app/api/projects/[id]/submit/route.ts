import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { validateCompleteProject } from '@/lib/validation/project';
import { convertUsdToPkr } from '@/lib/currency/exchange-rate';
import { PAKISTAN_BOUNDS } from '@/lib/geo/pakistan-geography';
import { buildPreliminaryAssessment } from '@/lib/feasibility/preliminary';
import { createAdminClient } from '@/lib/supabase/admin';
import { supabaseErrorToHttp } from '@/lib/api/errors';
import {
  asAttemptSupabase,
  ensureAttemptForProject,
} from '@/lib/attempts/feasibility-attempt';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Stage A of BR-04 — generate and persist a PRELIMINARY feasibility assessment.
 *
 * This route deliberately does NOT invoke the detailed submission RPC and does
 * NOT start Smart Data Aggregation. Detailed analysis begins only after the
 * entrepreneur explicitly confirms the preliminary assessment and category via
 * POST /api/projects/[id]/confirm.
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

    // Fetch existing project to verify ownership and initial state
    const { data: project, error: fetchError } = await supabase
      .from('projects')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchError) {
      return supabaseErrorToHttp(fetchError, 'Failed to load project');
    }

    if (!project) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    if (project.owner_id !== user.id) {
      return NextResponse.json({ error: 'Access denied: You do not own this project' }, { status: 403 });
    }

    // Idempotent: a preliminary assessment is already awaiting confirmation.
    if (project.status === 'preliminary_ready') {
      const { data: existingAssessment } = project.preliminary_assessment_id
        ? await supabase
            .from('preliminary_assessments')
            .select('*')
            .eq('id', project.preliminary_assessment_id)
            .eq('owner_id', user.id)
            .maybeSingle()
        : { data: null };
      return NextResponse.json({
        message: 'Preliminary assessment already generated. Explicit confirmation is required before detailed analysis.',
        stage: 'preliminary',
        status: 'preliminary_ready',
        preliminary: existingAssessment,
        preliminary_assessment_id: project.preliminary_assessment_id,
        project,
        already_preliminary: true,
        collection_started: false,
      });
    }

    // Idempotent safeguard: if detailed analysis was already requested, return the existing state.
    if (project.status === 'submitted' || project.status === 'analyzing' || project.status === 'completed') {
      return NextResponse.json({
        message: 'Project has already been submitted for feasibility analysis',
        project,
        report_id: project.report_id,
        already_submitted: true,
      });
    }

    // Server-side validation of the complete project before generating the preliminary assessment
    const validation = validateCompleteProject(project);
    if (!validation.valid) {
      return NextResponse.json(
        {
          error: 'Cannot generate preliminary assessment: required fields are missing or invalid',
          details: validation.errors,
        },
        { status: 400 }
      );
    }

    // Geographic verification: strictly inside Pakistan
    const lat = Number(project.lat);
    const lng = Number(project.lng);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < PAKISTAN_BOUNDS.minLat || lat > PAKISTAN_BOUNDS.maxLat ||
      lng < PAKISTAN_BOUNDS.minLng || lng > PAKISTAN_BOUNDS.maxLng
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

    if (typeof project.city !== 'string' || !project.city.trim()) {
      return NextResponse.json(
        { error: 'Please specify a target city within Pakistan before submitting.' },
        { status: 400 }
      );
    }

    if (project.country && project.country.toLowerCase() !== 'pakistan') {
      return NextResponse.json(
        { error: 'This platform evaluates business feasibility exclusively within Pakistan.' },
        { status: 400 }
      );
    }

    // Radius validation: 5 km to 15 km
    const requestedRadiusKm = Number(project.radius_km);
    if (!Number.isFinite(requestedRadiusKm) || requestedRadiusKm < 5 || requestedRadiusKm > 15) {
      return NextResponse.json(
        { error: 'Analysis radius must be between 5 and 15 km (10 km standard default).' },
        { status: 400 }
      );
    }
    // Compute canonical integer PKR budget and currency metadata
    const rawBudget = Number(project.budget_amount);
    let budgetPkr = Number(project.budget_pkr);
    if (!Number.isFinite(budgetPkr) || budgetPkr <= 0) {
      budgetPkr = project.budget_currency === 'USD'
        ? convertUsdToPkr(rawBudget)
        : Math.round(rawBudget);
    }

    if (budgetPkr < 10_000 || budgetPkr > 50_000_000) {
      return NextResponse.json(
        { error: 'Project investment capital must be between Rs. 10,000 and Rs. 50,000,000 PKR.' },
        { status: 400 }
      );
    }

    // Persist the canonical PKR budget on the owned draft project so the
    // preliminary assessment and later confirmation RPC read the correct value.
    let normalizedProject = project;
    if (Number(project.budget_pkr) !== budgetPkr) {
      const { error: budgetSyncError } = await supabase
        .from('projects')
        .update({ budget_pkr: budgetPkr })
        .eq('id', id)
        .eq('owner_id', user.id);

      if (budgetSyncError) {
        console.error('[Preliminary Assessment] Failed to normalize canonical PKR budget:', budgetSyncError.message);
        return supabaseErrorToHttp(budgetSyncError, 'Failed to finalize project budget before assessment. Please retry.');
      }
      normalizedProject = { ...project, budget_pkr: budgetPkr };
    }

    // Deterministic preliminary assessment (no market data, no ML, no fabrication).
    const assessment = buildPreliminaryAssessment(normalizedProject);

    // Persist the immutable preliminary assessment row (owner-scoped RLS).
    const { data: assessmentRow, error: insertError } = await supabase
      .from('preliminary_assessments')
      .insert({
        project_id: id,
        owner_id: user.id,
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
      })
      .select('*')
      .single();

    if (insertError || !assessmentRow) {
      console.error('[Preliminary Assessment] Failed to persist assessment:', insertError?.message);
      if (insertError) {
        return supabaseErrorToHttp(insertError, 'Failed to persist preliminary assessment. Please retry.');
      }
      return NextResponse.json(
        { error: 'Failed to persist preliminary assessment. Please retry.' },
        { status: 500 }
      );
    }

    // Clean up an orphan assessment row only when another concurrent submit won
    // the status transition race; never leave an unattached preliminary row.
    const cleanupOrphanAssessment = async () => {
      try {
        const admin = createAdminClient();
        await admin.from('preliminary_assessments').delete().eq('id', assessmentRow.id);
      } catch (cleanupErr) {
        console.warn('[Preliminary Assessment] Orphan cleanup skipped:', cleanupErr);
      }
    };

    // Move the project to the preliminary gate state. Guarded on status='draft'
    // so a concurrent confirmation/submission cannot be overwritten.
    const { data: updatedProject, error: updateError } = await supabase
      .from('projects')
      .update({
        status: 'preliminary_ready',
        preliminary_assessment_id: assessmentRow.id,
        current_step: 3,
      })
      .eq('id', id)
      .eq('owner_id', user.id)
      .eq('status', 'draft')
      .select('*');

    if (updateError) {
      console.error('[Preliminary Assessment] Failed to update project status:', updateError.message);
      await cleanupOrphanAssessment();
      return supabaseErrorToHttp(updateError, 'Failed to update project with preliminary assessment. Please retry.');
    }

    if (!Array.isArray(updatedProject) || updatedProject.length === 0) {
      await cleanupOrphanAssessment();
      return NextResponse.json(
        { error: 'Project state changed concurrently. Reload the project and try again.' },
        { status: 409 }
      );
    }

    // B4: create (or reuse) the separate feasibility attempt entity for this
    // preliminary assessment. The attempt snapshots inputs immutably; the
    // project remains the business-idea container. Pre-B4 deployments skip.
    let linkedAttemptId: string | null = null;
    try {
      const attemptLink = await ensureAttemptForProject(
        asAttemptSupabase(supabase),
        id,
        normalizedProject,
        {
          assessmentId: String(assessmentRow.id),
          result: {
            assessment_id: assessmentRow.id,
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
          },
        }
      );
      if (!attemptLink.unavailable && attemptLink.attempt?.id) {
        linkedAttemptId = attemptLink.attempt.id;
      }
    } catch (attemptErr) {
      console.warn('[Preliminary Assessment] Feasibility attempt linkage skipped:', attemptErr);
    }

    return NextResponse.json({
      message:
        'Preliminary feasibility assessment generated (PRELIMINARY). Review it and explicitly confirm ' +
        'the business category before Smart Data Aggregation starts.',
      stage: 'preliminary',
      status: 'preliminary_ready',
      preliminary_assessment_id: assessmentRow.id,
      preliminary: assessmentRow,
      project: updatedProject[0],
      attempt_id: linkedAttemptId,
      collection_started: false,
    });
  } catch (err: unknown) {
    return supabaseErrorToHttp(
      err instanceof Error ? { message: err.message } : {},
      'Failed to generate preliminary assessment'
    );
  }
}

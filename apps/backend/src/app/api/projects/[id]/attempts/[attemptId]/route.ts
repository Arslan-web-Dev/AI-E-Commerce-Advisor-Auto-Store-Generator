import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireProjectAccess } from '@/lib/security/project-authorization-route';
import {
  asAttemptSupabase,
  getAttempt,
  type FeasibilityAttempt,
} from '@/lib/attempts/feasibility-attempt';

interface RouteContext {
  params: Promise<{ id: string; attemptId: string }>;
}

async function loadOptionalRow(
  supabase: Awaited<ReturnType<typeof createClient>>,
  table: string,
  rowId: string | null | undefined,
  projectId: string
): Promise<Record<string, unknown> | null> {
  if (!rowId) return null;
  try {
    const { data, error } = await supabase
      .from(table)
      .select('*')
      .eq('id', rowId)
      .eq('project_id', projectId)
      .maybeSingle();
    if (error || !data) return null;
    return data as unknown as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * GET /api/projects/[id]/attempts/[attemptId]
 * Full attempt detail: immutable inputs, lifecycle status/timestamps, result
 * summaries, provenance and freshness/missing-data disclosures, plus its own
 * linked preliminary assessment / aggregation run+snapshot / processing run /
 * detailed report / advisory report.
 */
export async function GET(_request: NextRequest, context: RouteContext) {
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

    const gate = await requireProjectAccess(supabase, id, user.id);
    if (gate.response) return gate.response;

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

    const attempt: FeasibilityAttempt = loaded.attempt;
    const [preliminary, aggregationSnapshot, collectionRun, processingRun, feasibilityReport, advisoryReport] =
      await Promise.all([
        loadOptionalRow(supabase, 'preliminary_assessments', attempt.preliminary_assessment_id, id),
        loadOptionalRow(supabase, 'aggregation_snapshots', attempt.aggregation_snapshot_id, id),
        loadOptionalRow(supabase, 'project_collection_runs', attempt.aggregation_run_id, id),
        loadOptionalRow(supabase, 'project_processing_runs', attempt.processing_run_id, id),
        loadOptionalRow(supabase, 'project_feasibility_runs', attempt.feasibility_report_id, id),
        loadOptionalRow(supabase, 'project_advisory_reports', attempt.advisory_report_id, id),
      ]);

    const freshness = (attempt.freshness ?? {}) as Record<string, unknown>;
    const missingData = Array.isArray(attempt.missing_data) ? attempt.missing_data : [];

    return NextResponse.json({
      project_id: id,
      attempt,
      resources: {
        preliminary,
        aggregation_snapshot: aggregationSnapshot,
        collection_run: collectionRun,
        processing_run: processingRun,
        feasibility_report: feasibilityReport,
        advisory_report: advisoryReport,
      },
      disclosures: {
        freshness,
        missing_data: missingData,
        stale: Boolean(freshness.has_stale_data),
        provenance: attempt.provenance ?? {},
        snapshot_validation_status:
          freshness.snapshot_validation_status ??
          (aggregationSnapshot?.validation_status as string | undefined) ??
          null,
        snapshot_expires_at:
          freshness.snapshot_expires_at ??
          (aggregationSnapshot?.expires_at as string | undefined) ??
          null,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireProjectAccess } from '@/lib/security/project-authorization-route';
import { asAttemptSupabase, getAttempt } from '@/lib/attempts/feasibility-attempt';
import {
  ALLOWED_DETAILED_SCORING_MODES,
  SUPERVISED_EXPORT_BLOCK_MESSAGE,
  buildDetailedReportDocument,
  buildPreliminaryReportDocument,
  buildReportFilename,
  getReportContentType,
  getReportDisposition,
  normalizeReportFormat,
  normalizeReportKind,
  serializeReportDocument,
} from '@/lib/reports/feasibility-reports';

export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ id: string }>;
}

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' } as const;
const ATTEMPT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;
type Row = Record<string, unknown>;

async function loadProjectRow(
  supabase: SupabaseClient,
  table: string,
  rowId: unknown,
  projectId: string
): Promise<Row | null> {
  if (typeof rowId !== 'string' || rowId.trim() === '') return null;
  try {
    const { data, error } = await supabase
      .from(table)
      .select('*')
      .eq('id', rowId)
      .eq('project_id', projectId)
      .maybeSingle();
    if (error || !data) return null;
    return data as unknown as Row;
  } catch {
    return null;
  }
}

async function loadLatestRow(
  supabase: SupabaseClient,
  table: string,
  projectId: string,
  column: string
): Promise<Row | null> {
  try {
    const { data, error } = await supabase
      .from(table)
      .select('*')
      .eq('project_id', projectId)
      .order(column, { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    return data as unknown as Row;
  } catch {
    return null;
  }
}

async function loadLatestAdvisoryForRun(
  supabase: SupabaseClient,
  projectId: string,
  feasibilityRunId: string
): Promise<Row | null> {
  try {
    const { data, error } = await supabase
      .from('project_advisory_reports')
      .select('*')
      .eq('project_id', projectId)
      .eq('feasibility_run_id', feasibilityRunId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    return data as unknown as Row;
  } catch {
    return null;
  }
}

/**
 * GET /api/projects/[id]/reports/export?kind=preliminary|detailed&format=json|csv|print[&attempt_id=...]
 *
 * Read-only report artifact export. Owner-or-admin via requireProjectAccess +
 * forced RLS; no database writes and no service-role client. Supervised-model
 * rows are refused (OI-6) and missing artifacts return an explicit 404.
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
    const kindParam = url.searchParams.get('kind');
    if (kindParam === null || kindParam.trim() === '') {
      return NextResponse.json(
        { error: 'Query parameter kind is required (preliminary or detailed).' },
        { status: 400 }
      );
    }
    const kind = normalizeReportKind(kindParam);
    if (!kind) {
      return NextResponse.json(
        { error: 'Query parameter kind must be preliminary or detailed.' },
        { status: 400 }
      );
    }

    const format = normalizeReportFormat(url.searchParams.get('format'));
    if (!format) {
      return NextResponse.json(
        { error: 'Query parameter format must be json, csv, or print.' },
        { status: 400 }
      );
    }

    const rawAttemptId = url.searchParams.get('attempt_id');
    const attemptId = rawAttemptId === null ? '' : rawAttemptId.trim();
    if (attemptId !== '' && !ATTEMPT_ID_PATTERN.test(attemptId)) {
      return NextResponse.json({ error: 'Invalid attempt_id.' }, { status: 400 });
    }

    const { data: projectData, error: projectError } = await supabase
      .from('projects')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (projectError) {
      return NextResponse.json(
        { error: projectError.message || 'Failed to load project.' },
        { status: 500 }
      );
    }
    if (!projectData) {
      return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
    }
    const project = projectData as unknown as Row;

    let attempt: Row | null = null;
    if (attemptId !== '') {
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
      attempt = loaded.attempt as unknown as Row;
    }

    if (kind === 'preliminary') {
      let preliminary: Row | null = null;
      if (attempt) {
        preliminary = await loadProjectRow(
          supabase,
          'preliminary_assessments',
          attempt.preliminary_assessment_id,
          id
        );
        if (!preliminary && attempt.preliminary_result && typeof attempt.preliminary_result === 'object') {
          preliminary = attempt.preliminary_result as Row;
        }
      } else {
        preliminary =
          (await loadProjectRow(supabase, 'preliminary_assessments', project.preliminary_assessment_id, id)) ??
          (await loadLatestRow(supabase, 'preliminary_assessments', id, 'created_at'));
      }
      if (!preliminary) {
        return NextResponse.json(
          { error: 'No preliminary assessment is available for this project yet.' },
          { status: 404, headers: NO_STORE_HEADERS }
        );
      }

      const document = buildPreliminaryReportDocument({
        project,
        preliminary,
        attempt,
      });
      const filename = buildReportFilename({
        projectTitle: project.title,
        kind,
        format,
        attemptNumber: document.attempt?.attempt_number ?? null,
      });
      return new NextResponse(serializeReportDocument(document, format), {
        status: 200,
        headers: {
          ...NO_STORE_HEADERS,
          'Content-Type': getReportContentType(format),
          'Content-Disposition': getReportDisposition(format, filename),
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    // Detailed report resolution.
    let feasibilityRun: Row | null = null;
    if (attempt) {
      feasibilityRun = await loadProjectRow(
        supabase,
        'project_feasibility_runs',
        attempt.feasibility_report_id,
        id
      );
      if (!feasibilityRun && attempt.detailed_result && typeof attempt.detailed_result === 'object') {
        feasibilityRun = attempt.detailed_result as Row;
      }
    } else {
      try {
        const { data, error } = await supabase
          .from('project_feasibility_runs')
          .select('*')
          .eq('project_id', id)
          .eq('status', 'completed')
          .in('scoring_mode', [...ALLOWED_DETAILED_SCORING_MODES])
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) {
          return NextResponse.json(
            { error: error.message || 'Failed to load the detailed feasibility report.' },
            { status: 500 }
          );
        }
        feasibilityRun = (data as unknown as Row | null) ?? null;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to load detailed report.';
        return NextResponse.json({ error: message }, { status: 500 });
      }
    }

    if (!feasibilityRun) {
      return NextResponse.json(
        { error: 'No detailed feasibility report is available for this project yet.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const snapshotId =
      attempt?.aggregation_snapshot_id ?? feasibilityRun.aggregation_snapshot_id ?? null;
    const [aggregationSnapshot, advisoryReport] = await Promise.all([
      loadProjectRow(supabase, 'aggregation_snapshots', snapshotId, id),
      attempt
        ? loadProjectRow(supabase, 'project_advisory_reports', attempt.advisory_report_id, id)
        : typeof feasibilityRun.id === 'string'
          ? loadLatestAdvisoryForRun(supabase, id, feasibilityRun.id)
          : Promise.resolve(null),
    ]);

    const document = buildDetailedReportDocument({
      project,
      feasibilityRun,
      aggregationSnapshot,
      attempt,
      advisoryReport,
    });
    if (!document) {
      return NextResponse.json(
        { error: SUPERVISED_EXPORT_BLOCK_MESSAGE },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }

    const filename = buildReportFilename({
      projectTitle: project.title,
      kind,
      format,
      attemptNumber: document.attempt?.attempt_number ?? null,
    });
    return new NextResponse(serializeReportDocument(document, format), {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        'Content-Type': getReportContentType(format),
        'Content-Disposition': getReportDisposition(format, filename),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

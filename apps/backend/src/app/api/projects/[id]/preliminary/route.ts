import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireProjectAccess } from '@/lib/security/project-authorization-route';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Returns the latest PRELIMINARY feasibility assessment for a project.
 * Accessible to the project owner and to admins (via requireProjectAccess).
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

    const { data: project, error: projectError } = await supabase
      .from('projects')
      .select('id, status, preliminary_assessment_id, preliminary_confirmed_at, preliminary_confirmed_category')
      .eq('id', id)
      .maybeSingle();

    if (projectError) {
      return NextResponse.json({ error: projectError.message }, { status: 500 });
    }
    if (!project) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    let assessment = null;
    if (project.preliminary_assessment_id) {
      const { data, error } = await supabase
        .from('preliminary_assessments')
        .select('*')
        .eq('id', project.preliminary_assessment_id)
        .maybeSingle();
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      assessment = data;
    }

    if (!assessment) {
      const { data, error } = await supabase
        .from('preliminary_assessments')
        .select('*')
        .eq('project_id', id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
      }
      assessment = data;
    }

    return NextResponse.json({
      preliminary: assessment,
      project_status: project.status,
      preliminary_confirmed_at: project.preliminary_confirmed_at ?? null,
      preliminary_confirmed_category: project.preliminary_confirmed_category ?? null,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

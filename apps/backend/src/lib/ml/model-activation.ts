import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { mlClient } from '@/lib/ml-client';

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

interface ModelActivationDeps {
  createClient?: () => Promise<SupabaseClient>;
  mlClient?: {
    getTrainingPolicy(): Promise<unknown>;
    getModelDetails(modelId: string): Promise<unknown>;
    activateModel(modelId: string): Promise<unknown>;
  };
}

export async function handleModelActivationPost(request: Request, deps: ModelActivationDeps = {}) {
  const createClientFn = deps.createClient ?? createClient;
  const client = deps.mlClient ?? mlClient;

  const auth = await (async () => {
    const supabase = await createClientFn();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return { supabase: null, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const;
    }
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();
    if (profileError) {
      return { supabase: null, response: NextResponse.json({ error: 'Unable to verify administrator access' }, { status: 500 }) } as const;
    }
    if (profile?.role !== 'admin') {
      return { supabase: null, response: NextResponse.json({ error: 'Forbidden. Admin role required.' }, { status: 403 }) } as const;
    }
    return { supabase, response: null } as const;
  })();

  if (auth.response) return auth.response;
  const { supabase } = auth;

  try {
    const body = await request.json();
    const { model_id } = body;
    if (!model_id || typeof model_id !== 'string' || !model_id.trim()) {
      return NextResponse.json({ error: 'A non-empty model_id is required.' }, { status: 400 });
    }

    const policy = await client.getTrainingPolicy() as Record<string, unknown> | null;
    const policyRecord = (policy || {}) as Record<string, unknown>;
    const labelPolicy = (policyRecord.label_policy || {}) as Record<string, unknown>;
    const validation = (labelPolicy.oi6_validation || {}) as Record<string, unknown>;
    const approvalComplete = labelPolicy.status === 'APPROVED'
      && validation.approved === true
      && Boolean(validation.approved_by)
      && Boolean(validation.approved_at)
      && Boolean(validation.evidence_reference);
    if (!approvalComplete) {
      return NextResponse.json(
        {
          error: 'Activation blocked (OI-6): status, approved_by, approved_at and evidence_reference must all contain genuine values. Experimental sandbox models are never production-ready.',
          oi6_validation: validation || null,
        },
        { status: 422 }
      );
    }

    const { data: candidate, error: candidateError } = await supabase
      .from('model_registry')
      .select('id, version, label_approval_status, is_active, training_mode, dataset_fingerprint, feature_schema_version, configuration')
      .eq('configuration->>python_model_id', model_id)
      .maybeSingle();

    if (candidateError) {
      return NextResponse.json({ error: `Unable to verify model registry state: ${candidateError.message}` }, { status: 500 });
    }
    if (!candidate) {
      return NextResponse.json({ error: 'No Supabase registry row exists for this Python model.' }, { status: 404 });
    }
    if (
      !candidate.version
      || candidate.label_approval_status !== 'APPROVED'
      || candidate.training_mode !== 'production'
    ) {
      return NextResponse.json(
        {
          error: 'Activation is blocked: the registry row must be versioned, production-mode and carry complete OI-6 approval. No experimental candidate is auto-promoted.',
        },
        { status: 422 }
      );
    }

    if (typeof client.getModelDetails === 'function') {
      let details: Record<string, unknown> | null = null;
      try {
        details = await client.getModelDetails(model_id) as Record<string, unknown> | null;
      } catch (err: unknown) {
        const message = err instanceof Error && err.message ? err.message : 'Failed to fetch Python model details';
        return NextResponse.json({ error: message }, { status: 502 });
      }

      if (!details || details.model_id !== model_id) {
        return NextResponse.json({ error: 'Python model identity does not match the registry request.' }, { status: 422 });
      }
      if (details.label_approval_status !== 'APPROVED' || details.training_mode !== 'production' || details.approved_for_production !== true) {
        return NextResponse.json({ error: 'Python artifact is not production-approved.' }, { status: 422 });
      }
      if (details.serving_ready !== true) {
        return NextResponse.json({ error: 'Python artifact is not serving-ready.' }, { status: 422 });
      }
      if (candidate.feature_schema_version && details.feature_schema_version && candidate.feature_schema_version !== details.feature_schema_version) {
        return NextResponse.json({ error: 'Feature schema version mismatch between registry and artifact.' }, { status: 422 });
      }
      if (candidate.dataset_fingerprint && details.dataset_fingerprint && candidate.dataset_fingerprint !== details.dataset_fingerprint) {
        return NextResponse.json({ error: 'Dataset fingerprint mismatch between registry and artifact.' }, { status: 422 });
      }
      if (details.dataset_production_verified !== true) {
        return NextResponse.json({ error: 'Artifact dataset is not production-verified.' }, { status: 422 });
      }
    }

    const activation = await client.activateModel(model_id);

    const { error: clearError } = await supabase
      .from('model_registry')
      .update({ is_active: false })
      .eq('scoring_mode', 'supervised_model');
    if (clearError) {
      return NextResponse.json({ error: `Python model activated, but registry clear failed: ${clearError.message}`, activation }, { status: 500 });
    }

    const { data: registryRow, error: activateError } = await supabase
      .from('model_registry')
      .update({ is_active: true })
      .eq('configuration->>python_model_id', model_id)
      .select('id, version, label_approval_status')
      .maybeSingle();

    if (activateError) {
      return NextResponse.json({ error: `Python model activated, but registry activation failed: ${activateError.message}`, activation }, { status: 500 });
    }
    if (!registryRow) {
      return NextResponse.json({ error: 'Python model activated, but no matching Supabase registry row exists. Serving state is inconsistent.', activation }, { status: 409 });
    }

    return NextResponse.json({ activation, registry: registryRow });
  } catch (err: unknown) {
    const message = err instanceof Error && err.message ? err.message : 'Failed to activate model';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

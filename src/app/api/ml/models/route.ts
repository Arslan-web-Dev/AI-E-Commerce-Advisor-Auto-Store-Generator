import { handleModelActivationPost } from '@/lib/ml/model-activation';

// GET remains in this file.
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { mlClient } from '@/lib/ml-client';

export const dynamic = 'force-dynamic';

async function requireAdmin() {
  const supabase = await createClient();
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
}

export async function GET(request: Request) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;
  const { supabase } = auth;
  const modelId = new URL(request.url).searchParams.get('model_id');
  try {
    if (modelId) {
      const details = await mlClient.getModelDetails(modelId);
      return NextResponse.json({ model: details });
    }
    const models = await mlClient.listModels();
    return NextResponse.json({ models });
  } catch (err: unknown) {
    const message = err instanceof Error && err.message ? err.message : 'Failed to fetch models';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  return handleModelActivationPost(request);
}

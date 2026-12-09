import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { mlClient } from '@/lib/ml-client';

export const dynamic = 'force-dynamic';

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle();
  if (profile?.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden. Admin role required.' }, { status: 403 });
  }

  try {
    const datasets = await mlClient.listDatasets();
    return NextResponse.json({ datasets });
  } catch (err: unknown) {
    const message = err instanceof Error && err.message ? err.message : 'Failed to list datasets';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).maybeSingle();
  if (profile?.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden. Admin role required.' }, { status: 403 });
  }

  try {
    const formData = await request.formData();
    const action = formData.get('action');

    if (action === 'generate_sample') {
      const parseNumber = (key: string, fallback: number) => {
        const raw = formData.get(key);
        if (raw === null || String(raw).trim() === '') return fallback;
        const parsed = Number(raw);
        return Number.isFinite(parsed) ? parsed : fallback;
      };
      const sample = await mlClient.generateSampleDataset({
        num_samples: parseNumber('num_samples', 5000),
        random_seed: parseNumber('random_seed', 42),
        missing_rate: parseNumber('missing_rate', 0.01),
      });
      return NextResponse.json({ dataset: sample });
    }

    const uploaded = await mlClient.uploadDataset(formData);

    // Record in Supabase ml_datasets. Provenance must be persisted before the
    // dataset is reported as usable, otherwise later training would reference
    // an untracked artifact.
    const { error: insertError } = await supabase.from('ml_datasets').insert({
      id: uploaded.id.length === 36 ? uploaded.id : undefined,
      name: uploaded.name,
      file_name: uploaded.file_name,
      file_path: uploaded.file_path,
      file_size_bytes: uploaded.file_size_bytes,
      row_count: uploaded.row_count,
      column_count: uploaded.column_count,
      target_column: uploaded.target_column,
      problem_type: uploaded.problem_type,
      columns_metadata: uploaded.columns_metadata,
      data_quality_report: uploaded.data_quality_report,
      is_sample: uploaded.is_sample,
      data_source: uploaded.data_source || 'uploaded_unverified',
      dataset_fingerprint: uploaded.dataset_fingerprint || null,
      schema_version: uploaded.schema_version || null,
    });

    if (insertError) {
      console.error('[ml/datasets] Failed to persist dataset provenance:', insertError.message);
      return NextResponse.json(
        { error: 'Dataset provenance could not be persisted. The upload was not accepted.' },
        { status: 500 }
      );
    }

    return NextResponse.json({ dataset: uploaded });
  } catch (err: unknown) {
    const message = err instanceof Error && err.message ? err.message : 'Failed to upload dataset';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { validateProjectFields } from '@/lib/validation/project';
import { validateFinancialInputs } from '@/lib/finance/financial-inputs';
import { apiError, readJsonBody, supabaseErrorToHttp } from '@/lib/api/errors';
import { BENCHMARK_EXCHANGE_RATE, convertUsdToPkr } from '@/lib/currency/exchange-rate';
import {
  buildCoverageSnapshot,
  canonicalRegionName,
  getRegionForDistrict,
  PAKISTAN_BOUNDS,
  PAKISTAN_COUNTRY,
} from '@/lib/geo/pakistan-geography';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Check if user is admin
    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    const isAdmin = profile?.role === 'admin';

    let query = supabase.from('projects').select('*');
    if (!isAdmin) {
      query = query.eq('owner_id', user.id);
    }

    const { data: projects, error } = await query.order('updated_at', { ascending: false });

    if (error) {
      return supabaseErrorToHttp(error, 'Failed to load projects');
    }

    return NextResponse.json({ projects: projects || [] });
  } catch (err: unknown) {
    return supabaseErrorToHttp(
      err instanceof Error ? { message: err.message } : {},
      'Failed to load projects'
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.body;

    // Idempotency: a retried create (same client request id / Idempotency-Key)
    // must never produce duplicate draft projects for the same owner.
    const headerIdempotencyKey = request.headers.get('idempotency-key');
    const rawIdempotencyKey =
      headerIdempotencyKey ??
      (typeof body.client_request_id === 'string' ? body.client_request_id : undefined) ??
      (typeof body.idempotency_key === 'string' ? body.idempotency_key : undefined);
    const draftIdempotencyKey =
      typeof rawIdempotencyKey === 'string' && rawIdempotencyKey.trim().length > 0
        ? rawIdempotencyKey.trim().slice(0, 128)
        : null;

    if (draftIdempotencyKey) {
      const { data: existingByKey, error: idemLookupError } = await supabase
        .from('projects')
        .select('*')
        .eq('owner_id', user.id)
        .eq('metadata->>draft_idempotency_key', draftIdempotencyKey)
        .maybeSingle();

      if (!idemLookupError && existingByKey) {
        return NextResponse.json({ project: existingByKey, idempotent_replay: true }, { status: 200 });
      }
    }

    // Field-level validation: any supplied value is validated server-side even
    // though a draft may legitimately be partial (Task 3 §6, §8).
    const fieldValidation = validateProjectFields(body);
    if (!fieldValidation.valid) {
      return apiError('Validation failed', 400, { details: fieldValidation.errors });
    }

    const category = body.category ? String(body.category).trim() : '';
    const targetLocation = body.target_location ? String(body.target_location).trim() : '';
    const budgetAmount = body.budget_amount ? Number(body.budget_amount) : 0;
    const budgetCurrency = body.budget_currency === 'USD' ? 'USD' : 'PKR';
    const budgetPkr = budgetAmount > 0
      ? (budgetCurrency === 'USD' ? convertUsdToPkr(budgetAmount) : Math.round(budgetAmount))
      : 0;

    const exchangeRate = budgetCurrency === 'USD' ? BENCHMARK_EXCHANGE_RATE : 1.0;
    const exchangeRateSource = budgetCurrency === 'USD' ? 'State Bank of Pakistan Benchmark' : 'Canonical PKR';
    const exchangeRateTimestamp = new Date().toISOString();

    // Validate coordinates if supplied; do NOT inject false defaults
    let lat: number | null = null;
    let lng: number | null = null;
    if (body.lat !== undefined && body.lat !== null && body.lng !== undefined && body.lng !== null) {
      const parsedLat = Number(body.lat);
      const parsedLng = Number(body.lng);
      if (Number.isFinite(parsedLat) && Number.isFinite(parsedLng)) {
        if (
          parsedLat >= PAKISTAN_BOUNDS.minLat &&
          parsedLat <= PAKISTAN_BOUNDS.maxLat &&
          parsedLng >= PAKISTAN_BOUNDS.minLng &&
          parsedLng <= PAKISTAN_BOUNDS.maxLng
        ) {
          lat = parsedLat;
          lng = parsedLng;
        } else {
          return NextResponse.json(
            { error: 'Specified coordinates are outside Pakistan geographic territory (Lat 23.5–37.2, Lng 60.8–77.9).' },
            { status: 400 }
          );
        }
      }
    }

    // Parse simple city if available
    let parsedCity: string | null = typeof body.city === 'string' && body.city ? body.city : null;
    if (!parsedCity && targetLocation.includes(',')) {
      const parts = targetLocation.split(',').map((s: string) => s.trim());
      if (parts.length >= 2) {
        parsedCity = parts[parts.length - 2];
      }
    }

    const district = body.district ? String(body.district).trim() : null;

    // Resolve the region (province / administrative territory) nationally.
    // Prefer an explicitly selected region (name or ISO code); otherwise infer it
    // from a recognised district. NEVER silently default to Punjab.
    const regionName =
      canonicalRegionName(body.region ? String(body.region) : null) ||
      (district ? getRegionForDistrict(district)?.name ?? null : null);

    // Persist a coverage snapshot inside the existing `projects.metadata` JSONB.
    // Geographic identity and data coverage stay separate; no new columns/tables.
    const metadata: Record<string, unknown> =
      body.metadata && typeof body.metadata === 'object' ? { ...(body.metadata as Record<string, unknown>) } : {};

    // Itemized financial inputs (14 fields): accept the top-level wizard field or
    // `metadata.financial_inputs`, validate, and persist the normalized object so
    // unavailable inputs stay explicit and are never coerced to zero.
    const rawFinancialInputs =
      body.financial_inputs !== undefined
        ? body.financial_inputs
        : metadata.financial_inputs !== undefined
          ? metadata.financial_inputs
          : undefined;
    if (rawFinancialInputs !== undefined) {
      const financialValidation = validateFinancialInputs(rawFinancialInputs);
      if (!financialValidation.valid) {
        return apiError('Validation failed', 400, { details: financialValidation.errors });
      }
      metadata.financial_inputs = financialValidation.value;
    }

    metadata.geo = buildCoverageSnapshot({ region: regionName, district, city: parsedCity });
    if (draftIdempotencyKey) {
      metadata.draft_idempotency_key = draftIdempotencyKey;
    }

    const newProject = {
      owner_id: user.id, // Strictly derived from server session
      title: body.title ? String(body.title).trim() : `${category} Venture`,
      category,
      custom_category: body.custom_category || null,
      target_location: targetLocation,
      city: parsedCity,
      district,
      region: regionName,
      country: PAKISTAN_COUNTRY,
      postal_code: body.postal_code || null,
      lat,
      lng,
      radius_km: body.radius_km ? Math.min(15, Math.max(5, Number(body.radius_km))) : 10.0,
      budget_amount: budgetAmount,
      budget_currency: budgetCurrency,
      budget_pkr: budgetPkr,
      exchange_rate: exchangeRate,
      exchange_rate_source: exchangeRateSource,
      exchange_rate_timestamp: exchangeRateTimestamp,
      target_audience: body.target_audience || {},
      business_scale: body.business_scale || 'small',
      business_model: body.business_model || 'hybrid',
      storefront_footprint: body.storefront_footprint || 'boutique',
      product_description: body.product_description || '',
      product_types: Array.isArray(body.product_types) ? body.product_types : [],
      // Persist attachment metadata for files uploaded before the draft exists.
      product_file_url: body.product_file_url || null,
      product_file_name: body.product_file_name || null,
      product_file_size:
        body.product_file_size !== undefined && body.product_file_size !== null
          ? Number(body.product_file_size)
          : null,
      current_step: body.current_step ? Number(body.current_step) : 1,
      metadata,
      status: 'draft',
    };

    const { data: project, error: insertError } = await supabase
      .from('projects')
      .insert(newProject)
      .select()
      .single();

    if (insertError) {
      // A concurrent duplicate create with the same idempotency key: resolve to
      // the already-persisted project rather than failing or duplicating it.
      if (insertError.code === '23505' && draftIdempotencyKey) {
        const { data: existingByKey } = await supabase
          .from('projects')
          .select('*')
          .eq('owner_id', user.id)
          .eq('metadata->>draft_idempotency_key', draftIdempotencyKey)
          .maybeSingle();
        if (existingByKey) {
          return NextResponse.json({ project: existingByKey, idempotent_replay: true }, { status: 200 });
        }
      }
      return supabaseErrorToHttp(insertError, 'Failed to save project draft');
    }

    return NextResponse.json({ project }, { status: 201 });
  } catch (err: unknown) {
    return supabaseErrorToHttp(
      err instanceof Error ? { message: err.message } : {},
      'Failed to create project'
    );
  }
}

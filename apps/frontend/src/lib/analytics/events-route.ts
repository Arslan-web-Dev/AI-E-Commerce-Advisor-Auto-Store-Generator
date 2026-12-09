import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { validateEventPayload, isValidStoreId } from '@/lib/analytics/events';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';

export const MAX_ANALYTICS_BODY_BYTES = 16 * 1024;
export const ANALYTICS_RATE_LIMIT = { limit: 100, windowMs: 60_000 };

export interface AnalyticsRouteContext {
  params: Promise<{ id: string }>;
}

export interface AnalyticsSupabaseClient {
  from(table: string): {
    select(...args: unknown[]): {
      eq(...args: unknown[]): {
        maybeSingle(): PromiseLike<{ data: unknown; error: unknown }>;
      };
    };
    insert(payload: unknown): PromiseLike<{ error: unknown }>;
  };
}

export interface AnalyticsRouteDeps {
  createClient?: () => Promise<AnalyticsSupabaseClient>;
  now?: () => number;
}

export async function handleAnalyticsEventPost(
  request: Request,
  context: AnalyticsRouteContext,
  deps: AnalyticsRouteDeps = {},
) {
  const { id: storeId } = await context.params;

  if (!isValidStoreId(storeId)) {
    return NextResponse.json({ error: 'Invalid store ID' }, { status: 400 });
  }

  const rateLimit = checkRateLimit(
    `analytics:${getClientIp(request)}:${storeId}`,
    ANALYTICS_RATE_LIMIT,
  );
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: 'Too many requests', retry_after_seconds: rateLimit.retryAfterSeconds },
      { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } },
    );
  }

  const contentType = request.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return NextResponse.json({ error: 'Content-Type must be application/json' }, { status: 415 });
  }

  const contentLength = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_ANALYTICS_BODY_BYTES) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
  }

  let rawBody = '';
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json({ error: 'Failed to read request body' }, { status: 400 });
  }
  if (rawBody.length > MAX_ANALYTICS_BODY_BYTES) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
  }

  let body: unknown;
  try {
    body = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    return NextResponse.json({ error: 'Malformed JSON payload' }, { status: 400 });
  }

  if (body && typeof body === 'object' && !Array.isArray(body)) {
    (body as Record<string, unknown>).store_id = storeId;
  }

  const { valid, error, sanitized } = validateEventPayload(body);
  if (!valid || !sanitized) {
    return NextResponse.json({ error: error || 'Invalid event payload' }, { status: 422 });
  }

  let supabase: AnalyticsSupabaseClient;
  try {
    const createClientFn = deps.createClient ?? (createClient as unknown as () => Promise<AnalyticsSupabaseClient>);
    supabase = await createClientFn();
  } catch {
    return NextResponse.json({ error: 'Analytics storage is unavailable' }, { status: 503 });
  }

  const { data: store, error: storeErr } = await supabase
    .from('stores')
    .select('id, is_banned, status')
    .eq('id', storeId)
    .maybeSingle();

  if (storeErr) {
    return NextResponse.json({ error: 'Failed to verify store' }, { status: 500 });
  }
  const typedStore = store as { id: string; is_banned?: boolean | null; status?: string | null } | null;
  if (!typedStore) {
    return NextResponse.json({ error: 'Store not found' }, { status: 404 });
  }
  if (typedStore.is_banned) {
    return NextResponse.json({ error: 'Store is suspended' }, { status: 403 });
  }

  const { error: insertErr } = await supabase.from('store_analytics_events').insert({
    store_id: storeId,
    session_id: sanitized.session_id,
    event_type: sanitized.event_type,
    product_id: sanitized.product_id || null,
    referrer: sanitized.referrer || null,
    utm_source: sanitized.utm_source || null,
    utm_medium: sanitized.utm_medium || null,
    utm_campaign: sanitized.utm_campaign || null,
    metadata: sanitized.metadata || {},
  });

  if (insertErr) {
    return NextResponse.json({ error: 'Failed to record event' }, { status: 500 });
  }

  return NextResponse.json({ success: true, recorded: true }, { status: 201 });
}

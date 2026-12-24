import { NextResponse } from 'next/server';

/**
 * Shared API error helpers for backend route handlers.
 *
 * Goals:
 * - Never swallow Supabase/PostgREST/PostgreSQL errors into a generic opaque 500.
 * - Map database failures to accurate, meaningful HTTP status codes.
 * - Provide safe JSON body parsing that returns 400 (not 500) on malformed input.
 */

export interface ApiErrorBody {
  error: string;
  details?: unknown;
  code?: string;
  [key: string]: unknown;
}

export function apiError(
  message: string,
  status: number,
  extra: Record<string, unknown> = {}
): NextResponse {
  return NextResponse.json({ error: message, ...extra }, { status });
}

type JsonBodyResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; response: NextResponse };

/**
 * Safely parse a JSON request body. Rejects malformed JSON and non-object
 * payloads (arrays, primitives, null) with HTTP 400 instead of throwing a 500.
 */
export async function readJsonBody(request: Request): Promise<JsonBodyResult> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return {
      ok: false,
      response: apiError('Invalid JSON request body.', 400),
    };
  }

  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      response: apiError('Request body must be a JSON object.', 400),
    };
  }

  return { ok: true, body: raw as Record<string, unknown> };
}

interface SupabaseLikeError {
  message?: string;
  code?: string;
  details?: string | null;
  hint?: string | null;
}

/**
 * Translate a Supabase/PostgREST/PostgreSQL error into a meaningful HTTP
 * response. Returns both the response and a normalized code for logging.
 */
export function supabaseErrorToHttp(
  error: SupabaseLikeError,
  fallbackMessage: string
): NextResponse {
  const message = error?.message || fallbackMessage;
  const code = error?.code || '';
  const lower = message.toLowerCase();

  // PostgREST schema cache drift (e.g. missing column/function in schema cache).
  if (
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    lower.includes('schema cache')
  ) {
    console.error('[API] Supabase schema cache error:', code, message);
    return apiError(
      `${fallbackMessage} The database schema is out of date with the application (${message}). ` +
        'Apply pending migrations and reload the PostgREST schema cache.',
      500,
      { code: code || undefined, reason: 'schema_cache' }
    );
  }

  // PostgreSQL error codes.
  switch (code) {
    case '23505': // unique_violation
      return apiError(
        'A conflicting record already exists for this operation.',
        409,
        { code, reason: 'conflict' }
      );
    case '23514': // check_violation
      return apiError(
        `The submitted data violates a database constraint: ${message}`,
        422,
        { code, reason: 'invalid_business_data' }
      );
    case '23503': // foreign_key_violation
    case '23502': // not_null_violation
    case '22007': // invalid_datetime_format
    case '22008': // datetime_field_overflow
    case '22P02': // invalid_text_representation (e.g. bad uuid)
      return apiError(
        `The submitted data is invalid: ${message}`,
        422,
        { code, reason: 'invalid_business_data' }
      );
    case '42501': // insufficient_privilege (incl. RLS policy violation)
      return apiError(
        'Permission denied for this operation.',
        403,
        { code, reason: 'forbidden' }
      );
    case 'PGRST116': // no rows returned for .single()
      return apiError('Resource not found.', 404, {
        code,
        reason: 'not_found',
      });
  }

  // Row-level security / JWT failures surface as messages rather than codes.
  if (lower.includes('row-level security') || lower.includes('rls')) {
    return apiError('Permission denied for this operation.', 403, {
      code: code || undefined,
      reason: 'forbidden',
    });
  }
  if (code === 'PGRST301' || lower.includes('jwt') || lower.includes('invalid token')) {
    return apiError('Authentication required or session expired.', 401, {
      code: code || undefined,
      reason: 'unauthorized',
    });
  }

  console.error('[API] Unhandled Supabase error:', code, message);
  return apiError(message || fallbackMessage, 500, { code: code || undefined });
}

/**
 * Express-style catch handler for unexpected thrown errors (including our
 * own validation flows that throw). Maps known shapes and defaults to 500.
 */
export function handleRouteError(
  err: unknown,
  fallbackMessage = 'Internal Server Error'
): NextResponse {
  if (err && typeof err === 'object' && 'message' in err) {
    const maybe = err as SupabaseLikeError;
    // Abort/timeout style errors.
    if (maybe.code === 'ABORT_ERR' || /aborted|timed out|timeout/i.test(maybe.message || '')) {
      return apiError('Request timed out. Please retry.', 408, { reason: 'timeout' });
    }
    if (maybe.code && /^(\d{2}|PGRST)/.test(String(maybe.code))) {
      return supabaseErrorToHttp(maybe, fallbackMessage);
    }
  }
  const message = err instanceof Error ? err.message : fallbackMessage;
  console.error('[API] Route handler error:', err);
  return apiError(message || fallbackMessage, 500);
}

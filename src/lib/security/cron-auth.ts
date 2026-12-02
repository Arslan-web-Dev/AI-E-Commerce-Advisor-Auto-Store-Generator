/**
 * Shared authorization for scheduled cron route handlers.
 * Accepts Authorization: Bearer <CRON_SECRET> or x-cron-secret header.
 * Never exposes the secret in responses.
 */

/**
 * Compares two strings without short-circuiting on the first differing byte.
 * Length differences are still mixed into the result so a prefix match never
 * succeeds. Works in Node.js and edge runtimes because it uses TextEncoder.
 */
export function timingSafeEqualString(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const length = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let index = 0; index < length; index += 1) {
    diff |= (aBytes[index] ?? 0) ^ (bBytes[index] ?? 0);
  }
  return diff === 0;
}

export function assertCronAuthorized(request: Request): { ok: true } | { ok: false; status: number; error: string } {
  const configured = process.env.CRON_SECRET?.trim();
  if (!configured) {
    return {
      ok: false,
      status: 503,
      error: 'CRON_SECRET is not configured. Scheduled endpoints are disabled.',
    };
  }

  const authHeader = request.headers.get('authorization') || '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const headerSecret = request.headers.get('x-cron-secret')?.trim() || '';
  const provided = bearer || headerSecret;

  if (!provided || !timingSafeEqualString(provided, configured)) {
    return { ok: false, status: 401, error: 'Unauthorized cron request' };
  }

  return { ok: true };
}

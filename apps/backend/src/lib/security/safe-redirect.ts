/**
 * Safe redirect resolution for OAuth callbacks.
 *
 * The callback receives an attacker-controllable `next`/`redirectTo` value.
 * A single `startsWith('/')` check is not sufficient because encoded slashes,
 * backslashes and double-encoded absolute URLs can escape the application
 * origin after normalization. This helper validates every decoding layer and
 * returns only an internal path.
 */

export const SAFE_REDIRECT_FALLBACK = '/account/security';

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;
const ABSOLUTE_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const MAX_DECODE_ROUNDS = 3;

function toBaseUrl(base: string | URL): URL {
  return base instanceof URL ? base : new URL(base);
}

/**
 * Resolve a redirect candidate to a trusted same-origin path.
 * Anything ambiguous, external, encoded more than three times, or malformed
 * falls back to the authenticated account page.
 */
export function resolveSafeRedirect(
  raw: string | null | undefined,
  base: string | URL = 'https://localhost'
): string {
  if (typeof raw !== 'string') return SAFE_REDIRECT_FALLBACK;
  const initial = raw.trim();
  if (!initial) return SAFE_REDIRECT_FALLBACK;

  const baseUrl = toBaseUrl(base);
  const forms: string[] = [initial];
  let current = initial;

  for (let round = 0; round < MAX_DECODE_ROUNDS; round += 1) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return SAFE_REDIRECT_FALLBACK;
    }
    if (decoded === current) break;
    forms.push(decoded);
    current = decoded;
  }

  // Do not leave a still-encoded slash/backslash for a later decoding layer.
  if (/%2f|%5c/i.test(current)) return SAFE_REDIRECT_FALLBACK;

  let safePath = SAFE_REDIRECT_FALLBACK;
  for (const candidate of forms) {
    if (!candidate) return SAFE_REDIRECT_FALLBACK;
    if (CONTROL_CHARS.test(candidate)) return SAFE_REDIRECT_FALLBACK;
    if (candidate.includes('\\')) return SAFE_REDIRECT_FALLBACK;
    if (candidate.startsWith('//')) return SAFE_REDIRECT_FALLBACK;
    if (ABSOLUTE_SCHEME.test(candidate)) return SAFE_REDIRECT_FALLBACK;

    let parsed: URL;
    try {
      parsed = new URL(candidate, baseUrl);
    } catch {
      return SAFE_REDIRECT_FALLBACK;
    }

    if (parsed.origin !== baseUrl.origin || parsed.protocol !== baseUrl.protocol) {
      return SAFE_REDIRECT_FALLBACK;
    }
    if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) {
      return SAFE_REDIRECT_FALLBACK;
    }

    safePath = `${parsed.pathname}${parsed.search}${parsed.hash}` || SAFE_REDIRECT_FALLBACK;
  }

  return safePath;
}

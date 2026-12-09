/**
 * Security headers for the independent Next.js frontend application.
 *
 * Intentionally relaxed directives (documented for Phase 4 security review):
 * - `script-src` includes `'unsafe-inline'` and `'unsafe-eval'` because Next.js
 *   App Router hydration/chunk loading and Leaflet/Three runtime scripts require
 *   inline bootstrap execution without a dynamic per-request nonce proxy.
 * - `style-src` includes `'unsafe-inline'` for dynamic merchant storefront CSS
 *   variables (`themeCssVariables`) and Tailwind/Leaflet inline styles.
 * - `img-src` allows `https:` alongside `data:` and `blob:` because merchant
 *   stores render uploaded product/logo URLs and OpenStreetMap Leaflet tiles.
 */

export interface SecurityHeaderEntry {
  key: string;
  value: string;
}

export function resolveAllowedApiOrigin(rawUrl: string | undefined): string | null {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function buildFrontendCsp(env: NodeJS.ProcessEnv = process.env): string {
  const isProd = env.NODE_ENV === 'production';
  const connectSources = new Set<string>([
    "'self'",
    'https://*.supabase.co',
    'wss://*.supabase.co',
    'https://unpkg.com',
  ]);

  const apiOrigin = resolveAllowedApiOrigin(env.NEXT_PUBLIC_API_BASE_URL);
  if (apiOrigin) {
    connectSources.add(apiOrigin);
  }

  const appOrigin = resolveAllowedApiOrigin(env.NEXT_PUBLIC_APP_URL);
  if (appOrigin) {
    connectSources.add(appOrigin);
  }

  if (!isProd) {
    connectSources.add('http://localhost:3001');
    connectSources.add('http://127.0.0.1:3001');
  }

  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://unpkg.com https://cdnjs.cloudflare.com https://www.googletagmanager.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com https://cdnjs.cloudflare.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    `connect-src ${Array.from(connectSources).join(' ')}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "worker-src blob: 'self'",
  ].join('; ');
}

export function buildFrontendSecurityHeaders(
  env: NodeJS.ProcessEnv = process.env,
): SecurityHeaderEntry[] {
  return [
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    {
      key: 'Strict-Transport-Security',
      value: 'max-age=31536000; includeSubDomains',
    },
    {
      key: 'Content-Security-Policy',
      value: buildFrontendCsp(env),
    },
  ];
}

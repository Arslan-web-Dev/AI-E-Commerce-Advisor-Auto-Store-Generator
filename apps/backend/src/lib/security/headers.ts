/**
 * Security headers for the API-only Next.js backend application.
 *
 * Uses a strict `default-src 'none'` Content-Security-Policy since this service
 * only exposes JSON API endpoints, `/auth/callback`, `/opengraph-image`, and
 * minimal status/metadata routes.
 */

export interface SecurityHeaderEntry {
  key: string;
  value: string;
}

export function buildBackendSecurityHeaders(): SecurityHeaderEntry[] {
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
      value: "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    },
  ];
}

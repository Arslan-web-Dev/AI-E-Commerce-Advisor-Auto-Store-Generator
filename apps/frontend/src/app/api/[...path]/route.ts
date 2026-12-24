import { NextRequest, NextResponse } from 'next/server';

/**
 * Same-origin API proxy for the UI-only frontend deployment.
 *
 * Production architecture runs the frontend and backend as separate Vercel
 * projects. When `NEXT_PUBLIC_API_BASE_URL` is empty at build time, the
 * browser calls relative `/api/*` URLs. Without this handler those requests hit
 * the frontend deployment (which has no API routes) and return 404.
 *
 * This route forwards `/api/*` to the backend API origin at runtime so relative
 * client calls keep working without a rebuild-time env var. It forwards the
 * caller's own Authorization header (never a service-role key) and returns the
 * upstream status/body verbatim — no fabricated success responses.
 *
 * Vercel Deployment Protection: if the backend project is protected by Vercel
 * Authentication, Vercel answers with a 302 to `https://vercel.com/sso-api` and
 * sets an SSO nonce cookie. Forwarding that redirect verbatim breaks browser
 * fetch calls (opaque redirect/CORS failure), so it is converted into an
 * explicit JSON 502. When `VERCEL_AUTOMATION_BYPASS_SECRET` is configured on
 * this project, the secret is attached server-side as `x-vercel-protection-bypass`.
 */

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Slightly below the browser client's 30s timeout so the proxy can return a
// structured 504 JSON response before the caller aborts.
const UPSTREAM_TIMEOUT_MS = 25000;
const PROTECTION_BYPASS_HEADER = 'x-vercel-protection-bypass';

const FORWARD_REQUEST_HEADERS = [
  'authorization',
  'cookie',
  'content-type',
  'accept',
  'accept-language',
  'idempotency-key',
  'x-requested-with',
  'x-request-id',
  'user-agent',
] as const;

const FORWARD_RESPONSE_HEADERS = [
  'content-type',
  'content-disposition',
  'cache-control',
  'retry-after',
  'location',
  'etag',
  'last-modified',
  'x-request-id',
] as const;

type RouteContext = {
  params: Promise<{ path?: string[] }>;
};

function normalizeOrigin(raw: string | undefined): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function resolveBackendOrigin(): string | null {
  const explicit =
    process.env.BACKEND_API_ORIGIN ||
    process.env.BACKEND_URL ||
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    '';
  const configured = normalizeOrigin(explicit);
  if (configured) return configured;
  if (process.env.NODE_ENV !== 'production') {
    return 'http://127.0.0.1:3001';
  }
  return null;
}

function resolveProtectionBypassSecret(): string | null {
  const raw = (
    process.env.VERCEL_AUTOMATION_BYPASS_SECRET ||
    process.env.VERCEL_PROTECTION_BYPASS ||
    ''
  ).trim();
  return raw || null;
}

/**
 * Detect Vercel Deployment Protection challenges so they are never forwarded
 * to the browser as an external SSO redirect with an SSO nonce cookie.
 */
function isVercelProtectionResponse(upstream: Response, bodyBytes: ArrayBuffer | null): boolean {
  const location = upstream.headers.get('location');
  if (location) {
    try {
      const target = new URL(location);
      const host = target.hostname.toLowerCase();
      const isVercelHost = host === 'vercel.com' || host.endsWith('.vercel.com');
      if (
        isVercelHost &&
        (target.pathname === '/sso-api' ||
          target.pathname === '/sso' ||
          target.pathname.startsWith('/sso/') ||
          target.pathname === '/login')
      ) {
        return true;
      }
    } catch {
      // Relative/invalid Location — not a Vercel SSO redirect.
    }
  }
  const wwwAuth = (upstream.headers.get('www-authenticate') || '').toLowerCase();
  if (wwwAuth.includes('vercel')) return true;
  if (bodyBytes && bodyBytes.byteLength > 0) {
    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/') || contentType.includes('json')) {
      const snippet = Buffer.from(
        bodyBytes,
        0,
        Math.min(bodyBytes.byteLength, 4096)
      ).toString('utf8');
      if (/protected by vercel authentication/i.test(snippet)) return true;
    }
  }
  return false;
}

function protectionBlockedResponse(): NextResponse {
  return NextResponse.json(
    {
      error:
        'The API backend deployment is protected by Vercel Authentication, so requests from this ' +
        'site are being blocked (HTTP 502). Disable Deployment Protection for the backend production ' +
        'deployment, or enable Protection Bypass for Automation on the backend project and set ' +
        'VERCEL_AUTOMATION_BYPASS_SECRET on the frontend project.',
      code: 'backend_protection',
      reason: 'vercel_protection',
    },
    { status: 502, headers: { 'Cache-Control': 'no-store' } }
  );
}

async function proxyRequest(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  const resolved = await context.params;
  const segments = Array.isArray(resolved.path) ? resolved.path : [];
  const encodedPath = segments.map((segment) => encodeURIComponent(segment)).join('/');

  const backendOrigin = resolveBackendOrigin();
  if (!backendOrigin) {
    return NextResponse.json(
      {
        error:
          'API backend is not configured for this deployment (HTTP 503). Set BACKEND_API_ORIGIN ' +
          '(or NEXT_PUBLIC_API_BASE_URL) to the backend API origin and redeploy.',
        code: 'backend_unconfigured',
        reason: 'backend_unconfigured',
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  // Loop guard: never proxy the frontend to itself.
  const incomingHost = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '').split(',')[0].trim();
  const incomingProto = (request.headers.get('x-forwarded-proto') || request.nextUrl.protocol.replace(':', '')).split(',')[0].trim();
  if (incomingHost && incomingProto) {
    const incomingOrigin = normalizeOrigin(`${incomingProto}://${incomingHost}`);
    if (incomingOrigin && incomingOrigin === backendOrigin) {
      return NextResponse.json(
        {
          error:
            'API proxy is misconfigured: the backend origin resolves to this deployment (HTTP 503). ' +
            'Point BACKEND_API_ORIGIN at the backend API project.',
          code: 'backend_loop',
          reason: 'backend_loop',
        },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      );
    }
  }

  const targetUrl = `${backendOrigin}/api/${encodedPath}${request.nextUrl.search}`;

  const forwardHeaders = new Headers();
  for (const name of FORWARD_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) forwardHeaders.set(name, value);
  }
  // Do not forward a compressed-body expectation we cannot safely re-stream.
  forwardHeaders.delete('content-encoding');
  // Server-only automation bypass for Vercel Deployment Protection. Any client
  // supplied value is ignored because request headers are whitelisted above.
  const bypassSecret = resolveProtectionBypassSecret();
  if (bypassSecret) {
    forwardHeaders.set(PROTECTION_BYPASS_HEADER, bypassSecret);
  }

  const method = request.method.toUpperCase();
  let body: ArrayBuffer | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    try {
      const buffer = await request.arrayBuffer();
      if (buffer && buffer.byteLength > 0) body = buffer;
    } catch {
      return NextResponse.json(
        { error: 'Failed to read request body (HTTP 400).', code: 'invalid_body' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, UPSTREAM_TIMEOUT_MS);
  const onClientAbort = () => controller.abort();
  if (request.signal.aborted) controller.abort();
  else request.signal.addEventListener('abort', onClientAbort, { once: true });

  try {
    const upstream = await fetch(targetUrl, {
      method,
      headers: forwardHeaders,
      body,
      cache: 'no-store',
      redirect: 'manual',
      signal: controller.signal,
    });

    const noBodyStatus =
      upstream.status === 204 || upstream.status === 205 || upstream.status === 304;
    const upstreamBody =
      method === 'HEAD' || noBodyStatus ? null : await upstream.arrayBuffer();

    if (isVercelProtectionResponse(upstream, upstreamBody)) {
      return protectionBlockedResponse();
    }

    const responseHeaders = new Headers();
    for (const name of FORWARD_RESPONSE_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    if (!responseHeaders.has('cache-control')) {
      responseHeaders.set('cache-control', 'no-store');
    }
    const setCookies =
      typeof upstream.headers.getSetCookie === 'function' ? upstream.headers.getSetCookie() : [];
    for (const cookie of setCookies) {
      responseHeaders.append('set-cookie', cookie);
    }

    return new NextResponse(upstreamBody, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch (err) {
    if (timedOut) {
      return NextResponse.json(
        {
          error: 'The API request timed out (HTTP 504). The backend did not respond in time; please retry.',
          code: 'backend_timeout',
          reason: 'timeout',
        },
        { status: 504, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    console.error('[frontend/api-proxy] Upstream request failed:', err);
    return NextResponse.json(
      {
        error:
          'The API backend is unreachable (HTTP 502). Check the deployment configuration ' +
          '(BACKEND_API_ORIGIN) and retry — your data in this browser has not been lost.',
        code: 'backend_unreachable',
        reason: 'network',
      },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  } finally {
    clearTimeout(timeout);
    request.signal.removeEventListener('abort', onClientAbort);
  }
}

export async function GET(request: NextRequest, context: RouteContext) {
  return proxyRequest(request, context);
}
export async function POST(request: NextRequest, context: RouteContext) {
  return proxyRequest(request, context);
}
export async function PATCH(request: NextRequest, context: RouteContext) {
  return proxyRequest(request, context);
}
export async function PUT(request: NextRequest, context: RouteContext) {
  return proxyRequest(request, context);
}
export async function DELETE(request: NextRequest, context: RouteContext) {
  return proxyRequest(request, context);
}
export async function OPTIONS(request: NextRequest, context: RouteContext) {
  return proxyRequest(request, context);
}
export async function HEAD(request: NextRequest, context: RouteContext) {
  return proxyRequest(request, context);
}

import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { isValidStoreSlug, normalizeHost } from '@/lib/store-management/tenant';

export interface VerifiedStoreDomainRecord {
  id: string;
  owner_id?: string | null;
  slug: string;
  status: string;
  is_banned: boolean;
  custom_domain: string | null;
  domain_status: string | null;
}

export type CustomDomainLookup = (
  hostname: string,
) => Promise<VerifiedStoreDomainRecord | null>;

export interface CorsEvaluationResult {
  hasOrigin: boolean;
  allowed: boolean;
  reason:
    | 'no_origin'
    | 'static_allowlist'
    | 'verified_custom_domain'
    | 'verified_wildcard_domain'
    | 'malformed_origin'
    | 'disallowed_protocol'
    | 'unexpected_port'
    | 'unverified_or_unknown_domain'
    | 'disabled_or_banned_store'
    | 'domain_mismatch'
    | 'lookup_unavailable';
  headers: Record<string, string>;
}

const BASE_CORS_HEADERS: Record<string, string> = {
  Vary: 'Origin',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Authorization, X-Requested-With, Idempotency-Key, x-cron-secret',
  'Access-Control-Max-Age': '86400',
};

/**
 * Parse and strictly validate an HTTP `Origin` header value.
 * Rejects paths, query strings, hashes, credentials, trailing slashes, and
 * malformed URLs so substring matching or origin confusion cannot occur.
 */
export function parseStrictOrigin(rawOrigin: string | null | undefined): {
  valid: boolean;
  origin: string;
  protocol: 'http:' | 'https:';
  hostname: string;
  port: string;
} | null {
  if (typeof rawOrigin !== 'string') return null;
  const trimmed = rawOrigin.trim();
  if (!trimmed || trimmed === 'null') return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') return null;
    // Exact canonical origin match ensures no trailing slash or malformed syntax.
    if (parsed.origin !== trimmed) return null;

    const hostname = parsed.hostname.toLowerCase();
    if (!hostname) return null;

    return {
      valid: true,
      origin: parsed.origin,
      protocol: parsed.protocol,
      hostname,
      port: parsed.port,
    };
  } catch {
    return null;
  }
}

export function buildStaticAllowedOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const allowed = new Set<string>();
  const isProd = env.NODE_ENV === 'production';

  for (const candidate of [env.FRONTEND_ORIGIN, env.NEXT_PUBLIC_APP_URL, env.APP_BASE_URL]) {
    const parsed = parseStrictOrigin(candidate?.replace(/\/+$/, ''));
    if (!parsed) continue;
    if (isProd && parsed.protocol !== 'https:') continue;
    allowed.add(parsed.origin);
  }

  for (const hostEntry of (env.APP_HOSTNAMES ?? '').split(',')) {
    const normalized = normalizeHost(hostEntry);
    if (normalized) allowed.add(`https://${normalized}`);
  }

  if (!isProd) {
    allowed.add('http://localhost:3000');
    allowed.add('http://127.0.0.1:3000');
  }

  return allowed;
}

export async function lookupVerifiedStoreByCustomDomain(
  hostname: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<VerifiedStoreDomainRecord | null> {
  const url = env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL || '';
  const key =
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    env.SUPABASE_ANON_KEY ||
    '';
  if (!url || !key) return null;

  const supabase = createSupabaseClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const { data, error } = await supabase
    .from('stores')
    .select('id, owner_id, slug, status, is_banned, custom_domain, domain_status')
    .eq('custom_domain', hostname)
    .eq('domain_status', 'verified')
    .eq('status', 'published')
    .eq('is_banned', false)
    .maybeSingle();

  if (error || !data) return null;
  return data as VerifiedStoreDomainRecord;
}

export async function lookupPublishedStoreBySlug(
  slug: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<VerifiedStoreDomainRecord | null> {
  const url = env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL || '';
  const key =
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    env.SUPABASE_ANON_KEY ||
    '';
  if (!url || !key) return null;

  const supabase = createSupabaseClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const { data, error } = await supabase
    .from('stores')
    .select('id, owner_id, slug, status, is_banned, custom_domain, domain_status')
    .eq('slug', slug)
    .eq('status', 'published')
    .eq('is_banned', false)
    .maybeSingle();

  if (error || !data) return null;
  return data as VerifiedStoreDomainRecord;
}

function allowHeaders(origin: string): Record<string, string> {
  return {
    ...BASE_CORS_HEADERS,
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
  };
}

function rejectResult(reason: CorsEvaluationResult['reason']): CorsEvaluationResult {
  return {
    hasOrigin: true,
    allowed: false,
    reason,
    headers: { ...BASE_CORS_HEADERS },
  };
}

/**
 * Evaluate incoming request Origin against static app origins and verified,
 * published, unbanned tenant store domains. Fails closed on any error or
 * state mismatch.
 */
export async function evaluateCorsOrigin(
  rawOrigin: string | null | undefined,
  deps: {
    env?: NodeJS.ProcessEnv;
    lookupCustomDomain?: CustomDomainLookup;
    lookupWildcardSlug?: (slug: string) => Promise<VerifiedStoreDomainRecord | null>;
  } = {},
): Promise<CorsEvaluationResult> {
  if (rawOrigin === null || rawOrigin === undefined || rawOrigin === '') {
    return {
      hasOrigin: false,
      allowed: true,
      reason: 'no_origin',
      headers: { ...BASE_CORS_HEADERS },
    };
  }

  const parsed = parseStrictOrigin(rawOrigin);
  if (!parsed) {
    return rejectResult('malformed_origin');
  }

  const env = deps.env ?? process.env;
  const staticAllowed = buildStaticAllowedOrigins(env);
  if (staticAllowed.has(parsed.origin)) {
    return {
      hasOrigin: true,
      allowed: true,
      reason: 'static_allowlist',
      headers: allowHeaders(parsed.origin),
    };
  }

  // Tenant custom domains and wildcard domains must use HTTPS with default port.
  if (parsed.protocol !== 'https:') {
    return rejectResult('disallowed_protocol');
  }
  if (parsed.port !== '') {
    return rejectResult('unexpected_port');
  }

  const normalizedHostname = normalizeHost(parsed.hostname);
  if (!normalizedHostname) {
    return rejectResult('malformed_origin');
  }

  // Optional wildcard subdomain (<slug>.<STORE_ROOT_DOMAIN>) check.
  const rootDomain = normalizeHost(env.STORE_ROOT_DOMAIN);
  if (rootDomain && normalizedHostname.endsWith(`.${rootDomain}`)) {
    const label = normalizedHostname.slice(0, -(rootDomain.length + 1));
    if (!label.includes('.') && isValidStoreSlug(label)) {
      try {
        const lookupSlug =
          deps.lookupWildcardSlug ?? ((s) => lookupPublishedStoreBySlug(s, env));
        const store = await lookupSlug(label);
        if (!store) return rejectResult('unverified_or_unknown_domain');
        if (store.status !== 'published' || store.is_banned) {
          return rejectResult('disabled_or_banned_store');
        }
        if (store.slug !== label) return rejectResult('domain_mismatch');
        return {
          hasOrigin: true,
          allowed: true,
          reason: 'verified_wildcard_domain',
          headers: allowHeaders(parsed.origin),
        };
      } catch {
        return rejectResult('lookup_unavailable');
      }
    }
  }

  // Custom domain check against authoritative store record.
  try {
    const lookup =
      deps.lookupCustomDomain ?? ((host) => lookupVerifiedStoreByCustomDomain(host, env));
    const store = await lookup(normalizedHostname);
    if (!store) return rejectResult('unverified_or_unknown_domain');
    if (store.status !== 'published' || store.is_banned) {
      return rejectResult('disabled_or_banned_store');
    }
    const storedDomain = normalizeHost(store.custom_domain);
    if (
      !storedDomain ||
      storedDomain !== normalizedHostname ||
      store.domain_status !== 'verified'
    ) {
      return rejectResult('domain_mismatch');
    }
    return {
      hasOrigin: true,
      allowed: true,
      reason: 'verified_custom_domain',
      headers: allowHeaders(parsed.origin),
    };
  } catch {
    return rejectResult('lookup_unavailable');
  }
}

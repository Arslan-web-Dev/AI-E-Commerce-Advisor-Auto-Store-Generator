/**
 * Best-effort, per-process rate limiting. This is intentionally not presented
 * as a distributed or globally consistent limiter; production deployments
 * should place a shared limiter (for example at the edge or in Redis) in front
 * of these routes.
 */

export interface RateLimitOptions {
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

function cleanupExpired(now: number) {
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

export function checkRateLimit(key: string, options: RateLimitOptions): RateLimitResult {
  const now = Date.now();
  cleanupExpired(now);

  const existing = buckets.get(key);
  const resetAt = existing && existing.resetAt > now ? existing.resetAt : now + options.windowMs;
  const bucket = existing && existing.resetAt > now ? existing : { count: 0, resetAt };

  bucket.count += 1;
  buckets.set(key, bucket);

  const allowed = bucket.count <= options.limit;
  const remaining = Math.max(0, options.limit - bucket.count);
  const retryAfterSeconds = allowed ? 0 : Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

  return { allowed, limit: options.limit, remaining, resetAt: bucket.resetAt, retryAfterSeconds };
}

export function resetRateLimits() {
  buckets.clear();
}

function isIpv4(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function isIpv6(value: string): boolean {
  return /^[0-9a-fA-F:]+$/.test(value) && value.includes(':');
}

export function getClientIp(request: Request): string {
  const nextRequest = request as Request & { ip?: string | null };
  const candidates = [
    nextRequest.ip,
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim(),
    request.headers.get('x-real-ip')?.trim(),
    request.headers.get('cf-connecting-ip')?.trim(),
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate && (isIpv4(candidate) || isIpv6(candidate))) {
      return candidate;
    }
  }
  return 'unknown';
}

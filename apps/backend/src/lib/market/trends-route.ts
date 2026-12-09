import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { mlClient } from '@/lib/ml-client';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';

export const MARKET_TRENDS_RATE_LIMIT = { limit: 20, windowMs: 60_000 };
export const MARKET_TRENDS_CACHE_TTL_MS = 5 * 60 * 1000;
export const MAX_MARKET_TRENDS_KEYWORDS = 5;

interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

const trendCache = new Map<string, CacheEntry>();

export function clearMarketTrendCache() {
  trendCache.clear();
}

function safeText(value: string | null, maxLength: number): string | null {
  if (value === null) return null;
  const cleaned = value.trim();
  if (!cleaned || cleaned.length > maxLength || !/^[A-Za-z0-9 ,._-]+$/.test(cleaned)) return null;
  return cleaned;
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export interface MarketTrendsDeps {
  mlClient?: { getTrends: (keywords: string[], geo: string, timeframe: string) => Promise<unknown> };
  createClient?: () => Promise<{
    from(table: string): {
      insert(payload: Record<string, unknown>): PromiseLike<{ error: unknown }>;
    };
  }>;
  now?: () => number;
}

export async function handleMarketTrendsGet(request: Request, deps: MarketTrendsDeps = {}) {
  const rateLimit = checkRateLimit(
    `market-trends:${getClientIp(request)}`,
    MARKET_TRENDS_RATE_LIMIT,
  );
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: 'Too many requests', retry_after_seconds: rateLimit.retryAfterSeconds },
      { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } },
    );
  }

  const { searchParams } = new URL(request.url);
  const keywordsParam = searchParams.get('keywords');
  if (!keywordsParam) {
    return NextResponse.json({ error: 'keywords parameter is required (comma-separated)' }, { status: 400 });
  }

  const keywords = keywordsParam.split(',').map((keyword) => keyword.trim()).filter(Boolean);
  if (keywords.length === 0 || keywords.length > MAX_MARKET_TRENDS_KEYWORDS) {
    return NextResponse.json({ error: `Provide 1-${MAX_MARKET_TRENDS_KEYWORDS} keywords` }, { status: 400 });
  }
  if (keywords.some((keyword) => keyword.length > 50) || keywords.join(',').length > 200) {
    return NextResponse.json({ error: 'Keywords are too long' }, { status: 400 });
  }
  if (keywords.some((keyword) => !/^[A-Za-z0-9 &._-]+$/.test(keyword))) {
    return NextResponse.json({ error: 'Keywords contain invalid characters' }, { status: 400 });
  }

  const geo = searchParams.get('geo') || 'PK';
  if (!/^[A-Z]{2}$/.test(geo)) {
    return NextResponse.json({ error: 'geo must be a two-letter country code' }, { status: 400 });
  }

  const timeframe = searchParams.get('timeframe') || 'today 12-m';
  if (timeframe.length > 32 || !/^[A-Za-z0-9 _-]+$/.test(timeframe)) {
    return NextResponse.json({ error: 'Invalid timeframe' }, { status: 400 });
  }

  const district = searchParams.get('district');
  const validatedDistrict = district === null ? null : safeText(district, 80);
  if (district !== null && validatedDistrict === null) {
    return NextResponse.json({ error: 'Invalid district' }, { status: 400 });
  }

  const category = searchParams.get('category');
  let validatedCategory: number | null = null;
  if (category !== null) {
    if (!/^\d+$/.test(category)) {
      return NextResponse.json({ error: 'category must be a non-negative integer' }, { status: 400 });
    }
    validatedCategory = Number(category);
    if (!Number.isSafeInteger(validatedCategory) || validatedCategory < 0 || validatedCategory > 10000) {
      return NextResponse.json({ error: 'category is out of range' }, { status: 400 });
    }
  }

  const startDate = searchParams.get('start_date');
  const endDate = searchParams.get('end_date');
  if (startDate !== null && !isValidDate(startDate)) {
    return NextResponse.json({ error: 'start_date must be YYYY-MM-DD' }, { status: 400 });
  }
  if (endDate !== null && !isValidDate(endDate)) {
    return NextResponse.json({ error: 'end_date must be YYYY-MM-DD' }, { status: 400 });
  }
  if (startDate && endDate && startDate > endDate) {
    return NextResponse.json({ error: 'start_date must be before end_date' }, { status: 400 });
  }

  const limitParam = searchParams.get('limit');
  let limit = 10;
  if (limitParam !== null) {
    if (!/^\d+$/.test(limitParam)) {
      return NextResponse.json({ error: 'limit must be an integer' }, { status: 400 });
    }
    limit = Number(limitParam);
    if (limit < 1 || limit > 50) {
      return NextResponse.json({ error: 'limit must be between 1 and 50' }, { status: 400 });
    }
  }

  const cacheKey = JSON.stringify({
    keywords,
    geo,
    timeframe,
    district: validatedDistrict,
    category: validatedCategory,
    startDate,
    endDate,
    limit,
  });

  const cached = trendCache.get(cacheKey);
  const now = deps.now ? deps.now() : Date.now();
  if (cached && cached.expiresAt > now) {
    return NextResponse.json({ trends: cached.value, cached: true }, { status: 200 });
  }

  const client = deps.mlClient ?? mlClient;
  let trends: unknown;
  try {
    trends = await client.getTrends(keywords, geo, timeframe);
  } catch {
    return NextResponse.json({ error: 'Failed to fetch market trends' }, { status: 502 });
  }

  trendCache.set(cacheKey, { value: trends, expiresAt: now + MARKET_TRENDS_CACHE_TTL_MS });

  // Best-effort cache persistence. A cache write failure must not turn a
  // successful provider response into an error.
  try {
    const supabase = await (deps.createClient ?? createClient)();
    for (const keyword of keywords) {
      const analytics = (trends as { analytics?: Record<string, unknown> })?.analytics?.[keyword];
      await supabase.from('market_trend_queries').insert({
        keyword,
        geo,
        timeframe,
        category: validatedCategory ?? 0,
        interest_over_time: (trends as { interest_over_time?: unknown })?.interest_over_time ?? [],
        related_queries: (trends as { related_queries?: Record<string, unknown> })?.related_queries?.[keyword] ?? {},
        trend_slope: (analytics as { trend_slope?: unknown })?.trend_slope ?? null,
        trend_direction: (analytics as { trend_direction?: unknown })?.trend_direction ?? null,
        peak_month: (analytics as { peak_month?: unknown })?.peak_month ?? null,
      });
    }
  } catch {
    // Non-blocking cache persistence.
  }

  return NextResponse.json({ trends, cached: false }, { status: 200 });
}

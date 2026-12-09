import { NextResponse } from 'next/server';
import { mlClient } from '@/lib/ml-client';
import { PUNJAB_DISTRICT_BENCHMARKS } from '@/lib/constants/punjab-benchmarks';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';

// Per-process best-effort guard; deploy a shared limiter for global enforcement.
const DEMAND_ANALYSIS_LIMIT = { limit: 20, windowMs: 60_000 };

export async function POST(request: Request) {
  const rate = checkRateLimit(`market-demand:${getClientIp(request)}`, DEMAND_ANALYSIS_LIMIT);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Too many demand-analysis requests. Please retry shortly.' },
      {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      }
    );
  }

  try {
    const body = await request.json();
    const { primary_keyword, district, comparison_keywords } = body;

    if (!primary_keyword || !district) {
      return NextResponse.json(
        { error: 'primary_keyword and district are required.' },
        { status: 400 }
      );
    }

    const matchedDistrict = PUNJAB_DISTRICT_BENCHMARKS.find(
      (d) => d.district.toLowerCase() === String(district).toLowerCase()
    );

    // Coverage honesty: verified demand-analysis benchmarks currently exist for
    // the Punjab corpus only. Never substitute another district's (e.g. Lahore's)
    // benchmarks for an uncovered location.
    if (!matchedDistrict) {
      return NextResponse.json(
        {
          analysis: null,
          coverage: {
            status: 'unavailable',
            district: String(district),
            source_note:
              'Verified demand-analysis coverage is currently Punjab-only. No benchmark data exists for this district, and another district\u2019s benchmarks are not substituted.',
          },
        },
        { status: 200 }
      );
    }

    const result = await mlClient.getMarketDemandAnalysis(
      primary_keyword,
      matchedDistrict.district,
      comparison_keywords,
      matchedDistrict
    );

    return NextResponse.json({ analysis: result });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Market demand analysis failed';
    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}

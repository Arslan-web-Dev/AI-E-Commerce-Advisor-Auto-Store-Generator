import type {
  CompetitorRecord,
  MarketObservation,
  DemandTrendRecord,
  CostEstimateRecord,
  DataProvenance,
} from '@/types/data-collection';
import type { Project } from '@/types/project';
import type {
  DomainCompletenessSummary,
  ProvenanceBreakdown,
  DataCompleteness,
} from '@/types/feature-processing';
import { isUsableDemandTrend } from './trend-validity';
import {
  getRegion,
  PAKISTAN_COUNTRY,
  PAKISTAN_COUNTRY_CODE,
} from '@/lib/geo/pakistan-geography';

export interface CleanedDataset {
  competitors: CompetitorRecord[];
  population: number | null;
  /** Null when no in-range observation exists; never silently benchmark-filled. */
  internet_penetration_pct: number | null;
  ecommerce_growth_rate_pct: number | null;
  demand_trend: DemandTrendRecord | null;
  /** PKR/sq.ft from a labelled rent_cache record; null means no sourced rent. */
  rent_per_sqft: number | null;
  /** False when the rent cost row is explicitly unavailable or invalid. */
  rent_available: boolean;
  costs: {
    setup: number | null;
    rent_monthly: number | null;
    marketing_initial: number | null;
    logistics_per_order: number | null;
    currency: 'USD' | 'PKR';
  };
  quality_score: number;
  data_completeness: DataCompleteness;
  imputations_count: number;
  domain_completeness: DomainCompletenessSummary;
  provenance_summary: ProvenanceBreakdown;
}

const PKR_TO_USD_RATE = 278;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
/** Manual estimates stay usable but must remain labelled as estimates. */
const TRUSTED_EVIDENCE_FRESHNESS = new Set(['live', 'cached', 'verified_benchmark', 'manual_estimate']);
const TRUSTED_EVIDENCE_PROVENANCE = new Set(['external_api', 'licensed_dataset', 'manual_estimate']);
type TrendProject = Pick<Project, 'city' | 'district' | 'region' | 'lat' | 'lng' | 'target_location'>;

function finiteInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function validCostMidpoint(record: CostEstimateRecord | undefined): number | null {
  if (!record) return null;
  const { amount_min, amount_max } = record;
  if (!finiteInRange(amount_min, 0, Number.MAX_SAFE_INTEGER)) return null;
  if (!finiteInRange(amount_max, 0, Number.MAX_SAFE_INTEGER)) return null;
  if (amount_min > amount_max) return null;
  return (amount_min + amount_max) / 2;
}

function normaliseScope(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

function scopeTokens(value: unknown): string[] {
  const scope = normaliseScope(value);
  if (!scope) return [];
  return scope
    .split(/[,;()]/)
    .map((token) => token.replace(/[~0-9.]+\s*km.*$/i, '').trim())
    .filter((token) => token.length > 0);
}

function isNationalScope(value: string): boolean {
  return (
    value === PAKISTAN_COUNTRY.toLowerCase() ||
    value === PAKISTAN_COUNTRY_CODE.toLowerCase() ||
    value.includes('national')
  );
}

function projectScopes(project: TrendProject | null): string[] {
  if (!project) return [];
  const region = getRegion(project.region ?? null);
  return [project.city, project.district, project.region, project.target_location, region?.name, region?.code]
    .map(normaliseScope)
    .filter((value): value is string => value !== null);
}

/** National fallbacks are not local evidence when the project has a local scope. */
function geographyMatchesProject(geography: unknown, project: TrendProject | null): boolean {
  const tokens = scopeTokens(geography);
  if (tokens.length === 0) return false;
  const accepted = projectScopes(project);
  if (tokens.some((token) => accepted.includes(token))) return true;
  if (
    project?.lat != null &&
    project?.lng != null &&
    Number.isFinite(Number(project.lat)) &&
    Number.isFinite(Number(project.lng)) &&
    normaliseScope(geography)?.replace(/\s+/g, '') ===
      `${Number(project.lat).toFixed(4)},${Number(project.lng).toFixed(4)}`
  ) {
    return true;
  }
  const hasLocalScope = accepted.some((scope) => !isNationalScope(scope));
  return tokens.some(isNationalScope) && !hasLocalScope;
}

/** Cost rows carry their source geography only in the rent assumptions text. */
function costGeographyMatches(record: CostEstimateRecord, project: TrendProject | null): boolean {
  if (!project || typeof record.assumptions !== 'string') return true;
  const source = record.assumptions.match(/Source geography:\s*([^\.]+)/i);
  if (!source) return true;
  const tokens = scopeTokens(source[1]);
  if (tokens.length === 0) return true;
  const accepted = projectScopes(project);
  if (tokens.some((token) => accepted.includes(token))) return true;
  const hasLocalScope = accepted.some((scope) => !isNationalScope(scope));
  return tokens.some(isNationalScope) && !hasLocalScope;
}

function evidenceIsFresh(
  record: { freshness?: unknown; retrieved_at?: unknown; period_year?: unknown },
  nowMs: number
): boolean {
  const freshness = typeof record.freshness === 'string' ? record.freshness.toLowerCase() : '';
  if (freshness && !TRUSTED_EVIDENCE_FRESHNESS.has(freshness)) return false;
  const retrievedAt = typeof record.retrieved_at === 'string' ? Date.parse(record.retrieved_at) : NaN;
  if (!Number.isFinite(retrievedAt) || retrievedAt > nowMs + FUTURE_TOLERANCE_MS) return false;
  if (
    typeof record.period_year === 'number' &&
    record.period_year > new Date(nowMs).getUTCFullYear()
  ) {
    return false;
  }
  return true;
}

function evidenceIsTrusted(provenance: unknown): boolean {
  return typeof provenance === 'string' && TRUSTED_EVIDENCE_PROVENANCE.has(provenance.toLowerCase());
}

function citationIsConsistent(
  provenance: unknown,
  provider: string,
  citation: string | undefined
): boolean {
  if (
    /synthetic[\s_]demo|demo mode/i.test(`${provider} ${citation ?? ''}`) &&
    provenance !== 'synthetic_demo'
  ) {
    return false;
  }
  return true;
}

/**
 * A rent row can quote a cached rate while carrying a different provenance
 * label. Treat that mismatch as unverified rather than as sourced evidence.
 */
function costAssumptionsAreConsistent(record: CostEstimateRecord): boolean {
  if (typeof record.assumptions === 'string' && /provenance:\s*synthetic_demo/i.test(record.assumptions)) {
    return false;
  }
  return citationIsConsistent(record.provenance, record.provider, record.assumptions);
}

export function cleanAndValidateData(
  competitors: CompetitorRecord[],
  observations: MarketObservation[],
  trends: DemandTrendRecord | null,
  costs: CostEstimateRecord[],
  targetCurrency: 'USD' | 'PKR' = 'PKR',
  project: TrendProject | null = null
): CleanedDataset {
  let imputations_count = 0;
  let score = 0;
  const nowMs = Date.now();

  // Stale, future-dated, out-of-scope or synthetic/mislabelled rows are stored
  // for audit but never verified as evidence for a feature or a quality point.
  const acceptedObservations = observations.filter(
    (o) =>
      evidenceIsTrusted(o.provenance) &&
      evidenceIsFresh(o, nowMs) &&
      citationIsConsistent(o.provenance, o.provider, o.source_citation) &&
      geographyMatchesProject(o.geography, project)
  );
  const acceptedCosts = costs.filter(
    (c) =>
      evidenceIsTrusted(c.provenance) &&
      evidenceIsFresh(c, nowMs) &&
      costAssumptionsAreConsistent(c) &&
      costGeographyMatches(c, project)
  );

  // 1. Process Competitors Domain (Max 25 pts)
  const validCompetitors = competitors.filter(
    (c) => typeof c.lat === 'number' && typeof c.lng === 'number' && Boolean(c.name)
  );
  const compMissingFields: string[] = [];
  if (validCompetitors.length === 0) compMissingFields.push('competitors_empty');

  const competitorsQuality = validCompetitors.length > 0 ? 25 : 5;
  score += competitorsQuality;

  // 2. Process Regional Demographics Domain (Max 25 pts)
  const popObs = acceptedObservations.find((o) => o.metric_name === 'population');
  const netObs = acceptedObservations.find((o) => o.metric_name === 'internet_penetration_pct');
  const ecomObs = acceptedObservations.find((o) => o.metric_name === 'ecommerce_growth_rate_pct');

  const demoMissingFields: string[] = [];
  if (acceptedObservations.length < observations.length) {
    demoMissingFields.push('observations_unverified_stale_future_or_out_of_scope');
  }
  let population: number | null = null;
  if (popObs && finiteInRange(popObs.metric_value, 1, Number.MAX_SAFE_INTEGER)) {
    population = Math.round(popObs.metric_value);
    score += 15;
  } else {
    demoMissingFields.push('population_missing');
  }

  let internet_penetration_pct: number | null = null;
  if (netObs && finiteInRange(netObs.metric_value, 0, 100)) {
    internet_penetration_pct = netObs.metric_value;
    score += 5;
  } else {
    imputations_count++;
    demoMissingFields.push('internet_penetration_unavailable');
  }

  let ecommerce_growth_rate_pct: number | null = null;
  if (ecomObs && finiteInRange(ecomObs.metric_value, 0, 100)) {
    ecommerce_growth_rate_pct = ecomObs.metric_value;
    score += 5;
  } else {
    imputations_count++;
    demoMissingFields.push('ecommerce_growth_unavailable');
  }

  // 3. Process Demand Trends Domain (Max 25 pts). Stale and cross-region
  // observations are retained for audit but score no quality points.
  const trendsMissingFields: string[] = [];
  let trendsQuality = 0;
  const usableTrend = Boolean(
    trends &&
      evidenceIsTrusted(trends.provenance) &&
      evidenceIsFresh(trends, nowMs) &&
      isUsableDemandTrend(trends, project)
  );
  if (usableTrend && trends && trends.trend_series && trends.trend_series.length >= 6) {
    trendsQuality = 25;
  } else if (usableTrend && trends) {
    trendsQuality = 15;
    trendsMissingFields.push('trend_series_short');
  } else if (trends) {
    trendsMissingFields.push('demand_trend_unusable_scope_or_freshness');
  } else {
    trendsMissingFields.push('demand_trend_unavailable');
  }
  score += trendsQuality;

  // 4. Process Costs Domain (Max 25 pts)
  const costsMissingFields: string[] = [];
  if (acceptedCosts.length < costs.length) {
    costsMissingFields.push('cost_estimates_unverified_stale_future_or_out_of_scope');
  }
  const setupRecord = acceptedCosts.find((c) => c.cost_type === 'setup');
  const rentRecord = acceptedCosts.find((c) => c.cost_type === 'rent_monthly');
  const mktRecord = acceptedCosts.find((c) => c.cost_type === 'marketing_initial');
  const logRecord = acceptedCosts.find((c) => c.cost_type === 'logistics_per_order');

  const setupMidpoint = validCostMidpoint(setupRecord);
  const rentMidpoint = validCostMidpoint(rentRecord);
  const mktMidpoint = validCostMidpoint(mktRecord);
  const logMidpoint = validCostMidpoint(logRecord);

  let costsQuality = 0;
  if (setupMidpoint !== null) costsQuality += 8; else costsMissingFields.push('setup_missing_or_invalid');
  if (rentMidpoint !== null) costsQuality += 9; else costsMissingFields.push('rent_missing_or_invalid');
  if (mktMidpoint !== null) costsQuality += 4; else costsMissingFields.push('marketing_missing_or_invalid');
  if (logMidpoint !== null) costsQuality += 4; else costsMissingFields.push('logistics_missing_or_invalid');
  score += costsQuality;

  // Helper to convert valid cost amounts to the target currency. Invalid and
  // missing amounts stay null; no benchmark is substituted as a local cost.
  const convertAmount = (midpoint: number | null, currency: CostEstimateRecord['currency'] | undefined): number | null => {
    if (midpoint === null || !currency) return null;
    if (currency === targetCurrency) return midpoint;
    if (currency === 'USD' && targetCurrency === 'PKR') return midpoint * PKR_TO_USD_RATE;
    if (currency === 'PKR' && targetCurrency === 'USD') return midpoint / PKR_TO_USD_RATE;
    return null;
  };

  const normalizedCosts = {
    setup: convertAmount(setupMidpoint, setupRecord?.currency),
    rent_monthly: convertAmount(rentMidpoint, rentRecord?.currency),
    marketing_initial: convertAmount(mktMidpoint, mktRecord?.currency),
    logistics_per_order: convertAmount(logMidpoint, logRecord?.currency),
    currency: targetCurrency,
  };

  // Rent provenance must remain explicit. The BenchmarkCostEstimateProvider
  // embeds the sourced PKR/sq.ft value in the rent cost assumptions. Parsing it
  // keeps the feature traceable to rent_cache rather than inventing a rate.
  const rentPerSqftMatch = rentRecord?.assumptions?.match(
    /Rs\.\s*([0-9]+(?:\.[0-9]+)?)\s*\/\s*sq\.?\s*ft/i
  );
  const rentPerSqftPkr = rentPerSqftMatch ? Number(rentPerSqftMatch[1]) : null;
  // The parsed cache rate is PKR/sq.ft. Keep the whole feature record in one
  // currency so the UI never labels a PKR number as USD.
  const rentPerSqft =
    rentPerSqftPkr !== null && targetCurrency === 'USD'
      ? rentPerSqftPkr / PKR_TO_USD_RATE
      : rentPerSqftPkr;
  const rentAvailable = Boolean(
    rentMidpoint !== null &&
    rentMidpoint > 0 &&
    rentRecord &&
    rentRecord.freshness !== 'unavailable'
  );

  // Compute Provenance Breakdown
  const provenances: DataProvenance[] = [
    ...competitors.map((c) => c.provenance),
    ...acceptedObservations.map((o) => o.provenance),
    ...(usableTrend && trends ? [trends.provenance] : []),
    ...acceptedCosts.map((c) => c.provenance),
  ];

  const breakdown: ProvenanceBreakdown = {
    external_api_count: provenances.filter((p) => p === 'external_api').length,
    synthetic_demo_count: provenances.filter((p) => p === 'synthetic_demo').length,
    licensed_dataset_count: provenances.filter((p) => p === 'licensed_dataset').length,
    manual_estimate_count: provenances.filter((p) => p === 'manual_estimate').length,
    primary_source: provenances.length > 0 ? 'external_api' : 'unavailable',
  };

  const maxProvenance = Math.max(
    breakdown.external_api_count,
    breakdown.synthetic_demo_count,
    breakdown.licensed_dataset_count,
    breakdown.manual_estimate_count
  );

  if (provenances.length === 0) breakdown.primary_source = 'unavailable';
  else if (maxProvenance === breakdown.synthetic_demo_count) breakdown.primary_source = 'synthetic_demo';
  else if (maxProvenance === breakdown.licensed_dataset_count) breakdown.primary_source = 'licensed_dataset';
  else if (maxProvenance === breakdown.manual_estimate_count) breakdown.primary_source = 'manual_estimate';
  else breakdown.primary_source = 'external_api';

  // Overall completeness assessment
  let completeness: DataCompleteness = 'unavailable';
  if (score >= 80 && population !== null) {
    completeness = 'complete';
  } else if (score >= 40) {
    completeness = 'partial';
  }

  const domain_completeness: DomainCompletenessSummary = {
    competitors: {
      available: validCompetitors.length > 0,
      item_count: validCompetitors.length,
      provenance: validCompetitors[0]?.provenance || 'unavailable',
      quality_pct: Math.round((competitorsQuality / 25) * 100),
      missing_fields: compMissingFields,
    },
    regional_stats: {
      available: acceptedObservations.length > 0,
      item_count: acceptedObservations.length,
      provenance: popObs?.provenance || 'unavailable',
      quality_pct: Math.round(
        (((population !== null ? 15 : 0) +
          (internet_penetration_pct !== null ? 5 : 0) +
          (ecommerce_growth_rate_pct !== null ? 5 : 0)) / 25) * 100
      ),
      missing_fields: demoMissingFields,
    },
    trends: {
      available: usableTrend,
      item_count: usableTrend && trends ? trends.trend_series?.length || 0 : 0,
      provenance: usableTrend && trends ? trends.provenance : 'unavailable',
      quality_pct: Math.round((trendsQuality / 25) * 100),
      missing_fields: trendsMissingFields,
    },
    costs: {
      available: acceptedCosts.length > 0,
      item_count: acceptedCosts.length,
      provenance: acceptedCosts[0]?.provenance || 'unavailable',
      quality_pct: Math.round((costsQuality / 25) * 100),
      missing_fields: costsMissingFields,
    },
  };

  // Any missing or invalid cost component was not imputed from a benchmark.
  imputations_count += costsMissingFields.length;

  return {
    competitors: validCompetitors,
    population,
    internet_penetration_pct,
    ecommerce_growth_rate_pct,
    // A stale, cross-region, synthetic or future-dated trend is nulled here
    // even when the raw row is still available in storage for audit.
    demand_trend: usableTrend ? trends : null,
    rent_per_sqft: rentPerSqft,
    rent_available: rentAvailable,
    costs: normalizedCosts,
    quality_score: Math.min(100, Math.max(0, score)),
    data_completeness: completeness,
    imputations_count,
    domain_completeness,
    provenance_summary: breakdown,
  };
}

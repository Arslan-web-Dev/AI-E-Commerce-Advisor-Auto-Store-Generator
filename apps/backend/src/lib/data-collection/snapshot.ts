/**
 * Phase B3 — Snapshot-preserving aggregation helpers.
 *
 * Implements D-03 / BR-06:
 *   - category + locality scope keys (so changing either triggers a new collect)
 *   - validation of collected records and their provenance
 *   - safe staging followed by atomic activation (previous active preserved)
 *   - snapshot reuse while fresh, refresh after expiry
 *   - active-snapshot resolution for every read route (never mixes snapshots)
 *
 * Pure helpers are exported separately from Supabase-facing helpers so the
 * decision rules can be regression-tested without a database or network.
 */

import type {
  CollectionRun,
  CompetitorRecord,
  CostEstimateRecord,
  DemandTrendRecord,
  DataFreshness,
  DataProvenance,
  MarketObservation,
} from '@/types/data-collection';

export const AGGREGATION_SNAPSHOT_TTL_HOURS = 24;
export const AGGREGATION_SNAPSHOT_TTL_MS = AGGREGATION_SNAPSHOT_TTL_HOURS * 60 * 60 * 1000;

export type SnapshotStatus = 'staged' | 'active' | 'superseded' | 'failed';
export type SnapshotValidationStatus = 'pending' | 'valid' | 'partial' | 'empty' | 'invalid';
export type AggregationDomain = 'competitors' | 'regional_stats' | 'trends' | 'costs';
export type DomainStatus = 'ok' | 'partial' | 'missing' | 'failed' | 'unavailable';

export const AGGREGATION_DOMAINS: AggregationDomain[] = [
  'competitors',
  'regional_stats',
  'trends',
  'costs',
];

const ALLOWED_PROVENANCE: DataProvenance[] = [
  'external_api',
  'synthetic_demo',
  'licensed_dataset',
  'manual_estimate',
];

const ALLOWED_FRESHNESS: DataFreshness[] = [
  'live',
  'cached',
  'stale_cache',
  'verified_benchmark',
  'manual_estimate',
  'synthetic_demo',
  'unavailable',
];

/**
 * Minimal structural Supabase contract so snapshot helpers can be exercised
 * with lightweight fakes. Production uses the cookie-backed client.
 */
export type SnapshotSupabase = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from(table: string): any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rpc?: (...args: any[]) => any;
};

export interface SnapshotScopeProject {
  category?: string | null;
  custom_category?: string | null;
  city?: string | null;
  district?: string | null;
  target_location?: string | null;
  area?: string | null;
  lat?: number | string | null;
  lng?: number | string | null;
  radius_km?: number | string | null;
}

export interface AggregationScope {
  scope_key: string;
  category: string;
  city: string | null;
  district: string | null;
  area: string | null;
  lat: number | null;
  lng: number | null;
  radius_km: number | null;
}

function normalizeToken(value: unknown): string {
  if (value == null) return '';
  return String(value).trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeOptionalToken(value: unknown): string | null {
  const normalized = normalizeToken(value);
  return normalized.length > 0 ? normalized : null;
}

function roundFiniteNumber(value: unknown, digits: number): number | null {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  const factor = 10 ** digits;
  return Math.round(parsed * factor) / factor;
}

/**
 * Normalizes the category + locality + analysis-parameter scope into a stable
 * key. Category changes, coordinate changes, radius changes or locality name
 * changes all produce a different key so stale data is never reused across
 * different scopes.
 */
export function buildAggregationScope(project: SnapshotScopeProject): AggregationScope {
  const baseCategory = normalizeToken(project.category) || 'unspecified category';
  const customCategory = normalizeToken(project.custom_category);
  const category = customCategory
    ? `${baseCategory}::${customCategory}`
    : baseCategory;
  const city = normalizeOptionalToken(project.city);
  const district = normalizeOptionalToken(project.district);
  const area = normalizeOptionalToken(project.area ?? project.target_location);
  const lat = roundFiniteNumber(project.lat, 4);
  const lng = roundFiniteNumber(project.lng, 4);
  const radiusKm = roundFiniteNumber(project.radius_km, 2);

  const scopeKey = [
    `category=${category}`,
    `city=${city ?? ''}`,
    `district=${district ?? ''}`,
    `area=${area ?? ''}`,
    `lat=${lat ?? ''}`,
    `lng=${lng ?? ''}`,
    `radius=${radiusKm ?? ''}`,
  ].join('|');

  return {
    scope_key: scopeKey,
    category,
    city,
    district,
    area,
    lat,
    lng,
    radius_km: radiusKm,
  };
}

export interface SnapshotValidationInput {
  competitors: CompetitorRecord[];
  marketObservations: MarketObservation[];
  demandTrend: DemandTrendRecord | null;
  costEstimates: CostEstimateRecord[];
  providersStatus?: CollectionRun['providers_status'];
}

export interface SnapshotValidationResult {
  validation_status: SnapshotValidationStatus;
  usable: boolean;
  counts: {
    competitors: number;
    market_observations: number;
    demand_trends: number;
    cost_estimates: number;
  };
  domain_status: Record<AggregationDomain, DomainStatus>;
  covered_domains: AggregationDomain[];
  missing_domains: AggregationDomain[];
  invalid_records: string[];
  unavailable_records: string[];
  provenance_errors: string[];
  freshness_summary: Record<string, number>;
  has_stale_data: boolean;
  stale_warnings: string[];
  missing_data: string[];
  warnings: string[];
  failure_reason: string | null;
}

function isAllowedProvenance(value: unknown): boolean {
  return typeof value === 'string' && (ALLOWED_PROVENANCE as string[]).includes(value);
}

function isAllowedFreshness(value: unknown): boolean {
  return typeof value === 'string' && (ALLOWED_FRESHNESS as string[]).includes(value);
}

function isValidTimestamp(value: unknown): boolean {
  if (typeof value !== 'string' || !value.trim()) return false;
  return Number.isFinite(Date.parse(value));
}

function isNonEmptyString(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function isFiniteNumber(value: unknown): boolean {
  return value != null && value !== '' && Number.isFinite(Number(value));
}

function freshnessOf(record: { freshness?: string | null; provenance?: string | null }): DataFreshness {
  if (isAllowedFreshness(record.freshness)) return record.freshness as DataFreshness;
  if (record.provenance === 'synthetic_demo') return 'synthetic_demo';
  if (record.provenance === 'manual_estimate') return 'manual_estimate';
  return 'unavailable';
}

interface RecordCheck {
  valid: boolean;
  usable: boolean;
  errors: string[];
  unavailable: boolean;
  provenance?: string;
  freshness?: DataFreshness;
  stale: boolean;
}

function baseProvenanceErrors(
  provenance: unknown,
  freshness: unknown,
  label: string
): { errors: string[]; provenanceErrors: string[] } {
  const errors: string[] = [];
  const provenanceErrors: string[] = [];
  if (!isAllowedProvenance(provenance)) {
    provenanceErrors.push(`${label}: invalid provenance "${String(provenance ?? '')}"`);
  }
  if (freshness !== undefined && freshness !== null && !isAllowedFreshness(freshness)) {
    errors.push(`invalid freshness "${String(freshness)}"`);
  }
  return { errors, provenanceErrors };
}

function evaluateCompetitor(record: CompetitorRecord, index: number) {
  const label = `competitors[${index}]`;
  const errors: string[] = [];
  const provenanceErrors: string[] = [];
  if (!record || typeof record !== 'object') {
    return { label, check: { valid: false, usable: false, errors: ['record is not an object'], unavailable: false, stale: false }, provenanceErrors };
  }
  if (!isNonEmptyString(record.name)) errors.push('name is required');
  if (!isNonEmptyString(record.category)) errors.push('category is required');
  if (!isNonEmptyString(record.provider)) errors.push('provider is required');
  const prov = baseProvenanceErrors(record.provenance, record.freshness, label);
  errors.push(...prov.errors);
  provenanceErrors.push(...prov.provenanceErrors);
  const lat = Number(record.lat);
  const lng = Number(record.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) errors.push('lat must be a valid coordinate');
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) errors.push('lng must be a valid coordinate');
  if (!isFiniteNumber(record.distance_km) || Number(record.distance_km) < 0) {
    errors.push('distance_km must be a non-negative number');
  }
  if (!isValidTimestamp(record.retrieved_at)) errors.push('retrieved_at must be a valid timestamp');
  const freshness = freshnessOf(record);
  return {
    label,
    check: {
      valid: errors.length === 0 && provenanceErrors.length === 0,
      usable: errors.length === 0 && provenanceErrors.length === 0,
      errors,
      unavailable: false,
      provenance: record.provenance,
      freshness,
      stale: freshness === 'stale_cache',
    } as RecordCheck,
    provenanceErrors,
  };
}

function evaluateObservation(record: MarketObservation, index: number) {
  const label = `market_observations[${index}]`;
  const errors: string[] = [];
  const provenanceErrors: string[] = [];
  if (!record || typeof record !== 'object') {
    return { label, check: { valid: false, usable: false, errors: ['record is not an object'], unavailable: false, stale: false }, provenanceErrors };
  }
  if (!isNonEmptyString(record.metric_name)) errors.push('metric_name is required');
  if (!isFiniteNumber(record.metric_value)) errors.push('metric_value must be numeric');
  if (!isNonEmptyString(record.unit)) errors.push('unit is required');
  if (!isNonEmptyString(record.geography)) errors.push('geography is required');
  if (!isFiniteNumber(record.period_year)) errors.push('period_year must be numeric');
  if (!isNonEmptyString(record.provider)) errors.push('provider is required');
  const prov = baseProvenanceErrors(record.provenance, record.freshness, label);
  errors.push(...prov.errors);
  provenanceErrors.push(...prov.provenanceErrors);
  if (!isValidTimestamp(record.retrieved_at)) errors.push('retrieved_at must be a valid timestamp');
  const freshness = freshnessOf(record);
  const ok = errors.length === 0 && provenanceErrors.length === 0;
  return {
    label,
    check: {
      valid: ok,
      usable: ok,
      errors,
      unavailable: false,
      provenance: record.provenance,
      freshness,
      stale: freshness === 'stale_cache',
    } as RecordCheck,
    provenanceErrors,
  };
}

function evaluateTrend(record: DemandTrendRecord | null) {
  const label = 'demand_trend';
  const errors: string[] = [];
  const provenanceErrors: string[] = [];
  if (!record) {
    return {
      label,
      present: false,
      check: { valid: false, usable: false, errors, unavailable: false, stale: false } as RecordCheck,
      provenanceErrors,
    };
  }
  if (typeof record !== 'object') {
    return {
      label,
      present: true,
      check: { valid: false, usable: false, errors: ['record is not an object'], unavailable: false, stale: false } as RecordCheck,
      provenanceErrors,
    };
  }
  if (!isNonEmptyString(record.category)) errors.push('category is required');
  if (!isNonEmptyString(record.region)) errors.push('region is required');
  if (!isNonEmptyString(record.provider)) errors.push('provider is required');
  const prov = baseProvenanceErrors(record.provenance, record.freshness, label);
  errors.push(...prov.errors);
  provenanceErrors.push(...prov.provenanceErrors);
  if (!isValidTimestamp(record.retrieved_at)) errors.push('retrieved_at must be a valid timestamp');
  if (!isFiniteNumber(record.avg_interest) || Number(record.avg_interest) < 0 || Number(record.avg_interest) > 100) {
    errors.push('avg_interest must be between 0 and 100');
  }
  if (!['growing', 'stable', 'declining'].includes(String(record.trend_slope))) {
    errors.push('trend_slope must be growing, stable or declining');
  }
  const series = record.trend_series;
  if (!Array.isArray(series) || series.length === 0) {
    errors.push('trend_series must contain at least one point');
  } else {
    series.forEach((point, pointIndex) => {
      if (!point || typeof point !== 'object') {
        errors.push(`trend_series[${pointIndex}] is not an object`);
        return;
      }
      if (!isNonEmptyString(point.month)) errors.push(`trend_series[${pointIndex}].month is required`);
      if (!isFiniteNumber(point.index) || Number(point.index) < 0 || Number(point.index) > 100) {
        errors.push(`trend_series[${pointIndex}].index must be between 0 and 100`);
      }
    });
  }
  const freshness = freshnessOf(record);
  const ok = errors.length === 0 && provenanceErrors.length === 0;
  return {
    label,
    present: true,
    check: {
      valid: ok,
      usable: ok,
      errors,
      unavailable: false,
      provenance: record.provenance,
      freshness,
      stale: freshness === 'stale_cache' || record.is_stale === true,
    } as RecordCheck,
    provenanceErrors,
  };
}

function evaluateCost(record: CostEstimateRecord, index: number) {
  const label = `cost_estimates[${index}]`;
  const errors: string[] = [];
  const provenanceErrors: string[] = [];
  if (!record || typeof record !== 'object') {
    return { label, check: { valid: false, usable: false, errors: ['record is not an object'], unavailable: false, stale: false }, provenanceErrors };
  }
  if (!isNonEmptyString(record.cost_type)) errors.push('cost_type is required');
  const min = Number(record.amount_min);
  const max = Number(record.amount_max);
  if (!Number.isFinite(min) || min < 0) errors.push('amount_min must be a non-negative number');
  if (!Number.isFinite(max) || max < 0) errors.push('amount_max must be a non-negative number');
  if (Number.isFinite(min) && Number.isFinite(max) && min > max) errors.push('amount_min must not exceed amount_max');
  if (!['USD', 'PKR'].includes(String(record.currency))) errors.push('currency must be USD or PKR');
  if (!isNonEmptyString(record.period_or_unit)) errors.push('period_or_unit is required');
  if (!isNonEmptyString(record.provider)) errors.push('provider is required');
  const prov = baseProvenanceErrors(record.provenance, record.freshness, label);
  errors.push(...prov.errors);
  provenanceErrors.push(...prov.provenanceErrors);
  if (!isValidTimestamp(record.retrieved_at)) errors.push('retrieved_at must be a valid timestamp');
  const freshness = freshnessOf(record);
  const unavailable = freshness === 'unavailable';
  const ok = errors.length === 0 && provenanceErrors.length === 0 && !unavailable;
  return {
    label,
    check: {
      valid: errors.length === 0 && provenanceErrors.length === 0,
      usable: ok,
      errors: unavailable ? [...errors, 'record is marked unavailable'] : errors,
      unavailable,
      provenance: record.provenance,
      freshness,
      stale: freshness === 'stale_cache',
    } as RecordCheck,
    provenanceErrors,
  };
}

function providerStatusFor(
  providersStatus: CollectionRun['providers_status'] | undefined,
  domain: AggregationDomain
) {
  if (!providersStatus) return undefined;
  if (domain === 'competitors') return providersStatus.competitors;
  if (domain === 'regional_stats') return providersStatus.regional_stats;
  if (domain === 'trends') return providersStatus.trends;
  return providersStatus.costs;
}

const DOMAIN_LABELS: Record<AggregationDomain, string> = {
  competitors: 'Competitors',
  regional_stats: 'Regional statistics',
  trends: 'Demand trends',
  costs: 'Cost estimates',
};

/**
 * Validates collected records and their provenance. Returns an explicit
 * validation status:
 *   - valid   : all four domains have usable records and no invalid records
 *   - partial : some usable records, but at least one domain is incomplete/invalid
 *   - empty   : providers returned no usable records
 *   - invalid : only invalid/provenance-failed records were returned
 */
export function validateAggregationPayload(input: SnapshotValidationInput): SnapshotValidationResult {
  const invalidRecords: string[] = [];
  const unavailableRecords: string[] = [];
  const provenanceErrors: string[] = [];
  const freshnessCounts: Record<string, number> = {};
  const staleCounts: Record<AggregationDomain, number> = {
    competitors: 0,
    regional_stats: 0,
    trends: 0,
    costs: 0,
  };
  const acceptedCounts: Record<AggregationDomain, number> = {
    competitors: 0,
    regional_stats: 0,
    trends: 0,
    costs: 0,
  };
  const rejectedCounts: Record<AggregationDomain, number> = {
    competitors: 0,
    regional_stats: 0,
    trends: 0,
    costs: 0,
  };
  let syntheticSeen = false;

  const recordAccepted = (domain: AggregationDomain, check: RecordCheck) => {
    acceptedCounts[domain] += 1;
    const freshness = check.freshness ?? 'unavailable';
    freshnessCounts[freshness] = (freshnessCounts[freshness] ?? 0) + 1;
    if (check.stale) staleCounts[domain] += 1;
    if (check.provenance === 'synthetic_demo') syntheticSeen = true;
  };

  (input.competitors ?? []).forEach((record, index) => {
    const { label, check, provenanceErrors: provErrors } = evaluateCompetitor(record, index);
    provenanceErrors.push(...provErrors);
    if (check.usable) recordAccepted('competitors', check);
    else {
      if (!check.unavailable && check.errors.length > 0) {
        invalidRecords.push(`${label}: ${check.errors.join(', ')}`);
      } else {
        invalidRecords.push(`${label}: ${check.errors.join(', ') || 'record rejected'}`);
      }
      rejectedCounts.competitors += 1;
    }
  });

  (input.marketObservations ?? []).forEach((record, index) => {
    const { label, check, provenanceErrors: provErrors } = evaluateObservation(record, index);
    provenanceErrors.push(...provErrors);
    if (check.usable) recordAccepted('regional_stats', check);
    else {
      invalidRecords.push(`${label}: ${check.errors.join(', ') || 'record rejected'}`);
      rejectedCounts.regional_stats += 1;
    }
  });

  const trend = evaluateTrend(input.demandTrend);
  provenanceErrors.push(...trend.provenanceErrors);
  if (trend.present) {
    if (trend.check.usable) recordAccepted('trends', trend.check);
    else {
      invalidRecords.push(`${trend.label}: ${trend.check.errors.join(', ') || 'record rejected'}`);
      rejectedCounts.trends += 1;
    }
  }

  (input.costEstimates ?? []).forEach((record, index) => {
    const { label, check, provenanceErrors: provErrors } = evaluateCost(record, index);
    provenanceErrors.push(...provErrors);
    if (check.usable) recordAccepted('costs', check);
    else if (check.unavailable && check.errors.length === 1) {
      unavailableRecords.push(`${label}: marked unavailable by the provider and excluded`);
      rejectedCounts.costs += 1;
    } else {
      invalidRecords.push(`${label}: ${check.errors.join(', ') || 'record rejected'}`);
      rejectedCounts.costs += 1;
    }
  });

  // Provider-level provenance/freshness validation.
  for (const domain of AGGREGATION_DOMAINS) {
    const detail = providerStatusFor(input.providersStatus, domain);
    if (!detail) continue;
    if (detail.provenance !== undefined && !isAllowedProvenance(detail.provenance)) {
      provenanceErrors.push(`providers_status.${domain}: invalid provenance "${String(detail.provenance)}"`);
    }
    if (detail.freshness !== undefined && !isAllowedFreshness(detail.freshness)) {
      invalidRecords.push(`providers_status.${domain}: invalid freshness "${String(detail.freshness)}"`);
    }
    if (detail.provenance === 'synthetic_demo') syntheticSeen = true;
  }

  const domainStatus = {} as Record<AggregationDomain, DomainStatus>;
  const missingData: string[] = [];
  const warnings: string[] = [];

  for (const domain of AGGREGATION_DOMAINS) {
    const detail = providerStatusFor(input.providersStatus, domain);
    const accepted = acceptedCounts[domain];
    const rejected = rejectedCounts[domain];
    const label = DOMAIN_LABELS[domain];
    let status: DomainStatus;
    if (accepted > 0) {
      const providerPartial = detail?.status === 'partial' || detail?.status === 'failed';
      status = rejected > 0 || providerPartial ? 'partial' : 'ok';
    } else if (detail?.status === 'failed') {
      status = 'failed';
    } else if (detail?.status === 'unavailable') {
      status = 'unavailable';
    } else if (detail?.status === 'partial') {
      status = 'partial';
    } else {
      status = 'missing';
    }
    domainStatus[domain] = status;

    const note = detail?.error || detail?.warning || null;
    if (accepted === 0) {
      if (status === 'failed') {
        missingData.push(`${label}: provider failed${note ? ` (${note})` : ''}.`);
      } else if (status === 'unavailable') {
        missingData.push(`${label}: coverage unavailable${note ? ` (${note})` : ''}.`);
      } else if (status === 'partial') {
        missingData.push(`${label}: partial coverage${note ? ` (${note})` : ''}.`);
      } else {
        missingData.push(`${label}: no records returned.`);
      }
    } else if (status === 'partial') {
      const reasons: string[] = [];
      if (rejected > 0) reasons.push(`${rejected} record(s) rejected`);
      if (detail?.status === 'partial' || detail?.status === 'failed') {
        reasons.push(`provider status ${detail.status}`);
      }
      if (note) reasons.push(note);
      const message = `${label}: partial coverage${reasons.length ? ` (${reasons.join('; ')})` : ''}.`;
      missingData.push(message);
      warnings.push(message);
    }
  }

  const staleWarnings: string[] = [];
  for (const domain of AGGREGATION_DOMAINS) {
    if (staleCounts[domain] > 0) {
      staleWarnings.push(
        `${DOMAIN_LABELS[domain]}: ${staleCounts[domain]} record(s) came from stale_cache and are flagged stale.`
      );
    }
  }

  if (invalidRecords.length > 0) {
    warnings.push(`${invalidRecords.length} record(s) failed validation and were excluded from the snapshot.`);
  }
  if (unavailableRecords.length > 0) {
    warnings.push(`${unavailableRecords.length} record(s) were marked unavailable and excluded.`);
  }
  if (syntheticSeen) {
    warnings.push('Synthetic demo data is present; it is not a live observation.');
  }
  warnings.push(...staleWarnings);

  const totalAccepted = AGGREGATION_DOMAINS.reduce((sum, d) => sum + acceptedCounts[d], 0);
  const hasIntegrityErrors = invalidRecords.length > 0 || provenanceErrors.length > 0;
  const anyDomainIncomplete = AGGREGATION_DOMAINS.some((d) => domainStatus[d] !== 'ok');

  let validationStatus: SnapshotValidationStatus;
  if (totalAccepted === 0) {
    validationStatus = hasIntegrityErrors ? 'invalid' : 'empty';
  } else if (hasIntegrityErrors || anyDomainIncomplete) {
    validationStatus = 'partial';
  } else {
    validationStatus = 'valid';
  }

  const usable = validationStatus === 'valid' || validationStatus === 'partial';
  let failureReason: string | null = null;
  if (!usable) {
    if (validationStatus === 'invalid') {
      const details = [...provenanceErrors, ...invalidRecords].slice(0, 3).join('; ');
      failureReason = `Snapshot validation failed: ${details || 'returned records failed provenance/format validation.'}`;
    } else {
      failureReason = 'Empty provider response: no usable records were returned by any provider.';
    }
  }

  const hasStaleData = AGGREGATION_DOMAINS.some((d) => staleCounts[d] > 0);

  return {
    validation_status: validationStatus,
    usable,
    counts: {
      competitors: acceptedCounts.competitors,
      market_observations: acceptedCounts.regional_stats,
      demand_trends: acceptedCounts.trends,
      cost_estimates: acceptedCounts.costs,
    },
    domain_status: domainStatus,
    covered_domains: AGGREGATION_DOMAINS.filter((d) => acceptedCounts[d] > 0),
    missing_domains: AGGREGATION_DOMAINS.filter((d) => acceptedCounts[d] === 0),
    invalid_records: invalidRecords,
    unavailable_records: unavailableRecords,
    provenance_errors: provenanceErrors,
    freshness_summary: freshnessCounts,
    has_stale_data: hasStaleData,
    stale_warnings: staleWarnings,
    missing_data: missingData,
    warnings,
    failure_reason: failureReason,
  };
}

export interface SnapshotDecisionInput {
  validation: SnapshotValidationResult;
  previousActive: {
    id?: unknown;
    scope_key?: unknown;
    validation_status?: unknown;
  } | null;
  scopeKey: string;
}

export interface SnapshotDecision {
  action: 'activate' | 'preserve_previous' | 'fail';
  reason: string;
  same_scope_previous: boolean;
  preserved_previous_snapshot_id: string | null;
}

/**
 * Decides whether a staged snapshot may become active.
 *   - unusable (empty/invalid) never activates; previous active is preserved
 *   - incomplete (partial) refresh for the SAME scope never replaces the active snapshot
 *   - usable data for a NEW scope activates (old snapshot superseded, preserved)
 *   - complete validated data activates and supersedes the previous snapshot
 */
export function decideSnapshotActivation(input: SnapshotDecisionInput): SnapshotDecision {
  const previousId =
    input.previousActive && input.previousActive.id != null
      ? String(input.previousActive.id)
      : null;
  const sameScope =
    Boolean(input.previousActive) &&
    String(input.previousActive?.scope_key ?? '') === input.scopeKey;

  if (!input.validation.usable) {
    const reason =
      input.validation.failure_reason ||
      (input.validation.validation_status === 'invalid'
        ? 'Snapshot validation failed.'
        : 'Empty provider response.');
    if (previousId) {
      return {
        action: 'preserve_previous',
        reason: `${reason} Previous active snapshot ${previousId} was preserved.`,
        same_scope_previous: sameScope,
        preserved_previous_snapshot_id: previousId,
      };
    }
    return {
      action: 'fail',
      reason,
      same_scope_previous: false,
      preserved_previous_snapshot_id: null,
    };
  }

  if (sameScope && input.validation.validation_status === 'partial') {
    return {
      action: 'preserve_previous',
      reason:
        `Incomplete refresh (validation status: partial) for an unchanged scope did not replace ` +
        `the active snapshot${previousId ? ` ${previousId}` : ''}. Previous active snapshot preserved.`,
      same_scope_previous: true,
      preserved_previous_snapshot_id: previousId,
    };
  }

  return {
    action: 'activate',
    reason:
      input.validation.validation_status === 'valid'
        ? 'Validated snapshot activated.'
        : sameScope
          ? 'Validated snapshot activated after previous recovery.'
          : 'Validated partial snapshot activated for a new scope; previous active snapshot superseded and preserved.',
    same_scope_previous: sameScope,
    preserved_previous_snapshot_id: previousId,
  };
}

export interface SnapshotFreshnessLike {
  status?: unknown;
  scope_key?: unknown;
  validation_status?: unknown;
  expires_at?: unknown;
  activated_at?: unknown;
}

/** True only when the active snapshot matches the scope and has not expired. */
export function isSnapshotReusable(
  snapshot: SnapshotFreshnessLike | null | undefined,
  scopeKey: string,
  nowMs: number = Date.now()
): boolean {
  if (!snapshot) return false;
  if (String(snapshot.status ?? '') !== 'active') return false;
  if (String(snapshot.scope_key ?? '') !== scopeKey) return false;
  const validationStatus = String(snapshot.validation_status ?? '');
  if (validationStatus !== 'valid' && validationStatus !== 'partial') return false;
  const expiresMs =
    typeof snapshot.expires_at === 'string' ? Date.parse(snapshot.expires_at) : NaN;
  if (Number.isFinite(expiresMs)) return expiresMs > nowMs;
  const activatedMs =
    typeof snapshot.activated_at === 'string' ? Date.parse(snapshot.activated_at) : NaN;
  if (!Number.isFinite(activatedMs)) return false;
  return activatedMs + AGGREGATION_SNAPSHOT_TTL_MS > nowMs;
}

export interface SnapshotFreshnessState {
  expired: boolean;
  expires_at: string | null;
  age_hours: number | null;
  warns_stale: boolean;
}

export function snapshotFreshnessState(
  snapshot: SnapshotFreshnessLike | null | undefined,
  nowMs: number = Date.now()
): SnapshotFreshnessState {
  if (!snapshot) {
    return { expired: true, expires_at: null, age_hours: null, warns_stale: true };
  }
  const expiresMs =
    typeof snapshot.expires_at === 'string' ? Date.parse(snapshot.expires_at) : NaN;
  const activatedMs =
    typeof snapshot.activated_at === 'string' ? Date.parse(snapshot.activated_at) : NaN;
  const effectiveExpiry = Number.isFinite(expiresMs)
    ? expiresMs
    : Number.isFinite(activatedMs)
      ? activatedMs + AGGREGATION_SNAPSHOT_TTL_MS
      : NaN;
  const expired = Number.isFinite(effectiveExpiry) ? effectiveExpiry <= nowMs : true;
  const ageHours = Number.isFinite(activatedMs)
    ? Math.max(0, (nowMs - activatedMs) / 3_600_000)
    : null;
  return {
    expired,
    expires_at: Number.isFinite(effectiveExpiry) ? new Date(effectiveExpiry).toISOString() : null,
    age_hours: ageHours,
    warns_stale:
      expired ||
      snapshot.validation_status === 'partial' ||
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (snapshot as any).has_stale_data === true,
  };
}

function isMissingRelationError(message: string | undefined): boolean {
  if (!message) return false;
  return /does not exist|could not find the table|schema cache|relation .* does not exist|undefined table/i.test(
    message
  );
}

export interface ActiveSnapshotLoadResult {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: Record<string, any> | null;
  error: string | null;
  unavailable: boolean;
}

export async function loadActiveSnapshot(
  supabase: SnapshotSupabase,
  projectId: string
): Promise<ActiveSnapshotLoadResult> {
  const { data, error } = await supabase
    .from('aggregation_snapshots')
    .select('*')
    .eq('project_id', projectId)
    .eq('status', 'active')
    .order('activated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    const message = String(error.message || 'Failed to read active aggregation snapshot');
    if (isMissingRelationError(message)) {
      return { data: null, error: null, unavailable: true };
    }
    return { data: null, error: message, unavailable: false };
  }
  return { data: data ?? null, error: null, unavailable: false };
}

export interface FinalizeSnapshotParams {
  projectId: string;
  ownerId: string;
  collectionRunId: string;
  project: SnapshotScopeProject;
  validation: SnapshotValidationResult;
  providersStatus?: CollectionRun['providers_status'];
  attemptId?: string | null;
  now?: Date;
  ttlHours?: number;
}

export interface FinalizeSnapshotResult {
  snapshot_available: boolean;
  snapshot_id: string | null;
  attempted_snapshot_id: string | null;
  snapshot_status: 'activated' | 'previous_preserved' | 'failed' | 'unavailable';
  validation_status: SnapshotValidationStatus;
  validation: SnapshotValidationResult;
  preserved_previous_snapshot_id: string | null;
  scope_key: string;
  scope: AggregationScope;
  missing_data: string[];
  warnings: string[];
  failure_reason: string | null;
  activated_at: string | null;
  expires_at: string | null;
  error: string | null;
}

function buildSnapshotWarnings(validation: SnapshotValidationResult): string[] {
  return Array.from(
    new Set([
      ...validation.warnings,
      ...validation.missing_data,
    ])
  );
}

async function markSnapshotFailed(
  supabase: SnapshotSupabase,
  snapshotId: string,
  patch: Record<string, unknown>
): Promise<string | null> {
  const { error } = await supabase
    .from('aggregation_snapshots')
    .update(patch)
    .eq('id', snapshotId);
  return error ? String(error.message || 'Failed to record snapshot failure') : null;
}

/**
 * Stages a new snapshot row, decides whether it may activate, and atomically
 * activates it through the database RPC. Previous active snapshots are never
 * overwritten or deleted; they are marked superseded by the RPC or left
 * untouched when the refresh is empty, failed or incomplete.
 */
export async function finalizeAggregationSnapshot(
  supabase: SnapshotSupabase,
  params: FinalizeSnapshotParams
): Promise<FinalizeSnapshotResult> {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const scope = buildAggregationScope(params.project);
  const validation = params.validation;
  const warnings = buildSnapshotWarnings(validation);

  const base: FinalizeSnapshotResult = {
    snapshot_available: true,
    snapshot_id: null,
    attempted_snapshot_id: null,
    snapshot_status: 'failed',
    validation_status: validation.validation_status,
    validation,
    preserved_previous_snapshot_id: null,
    scope_key: scope.scope_key,
    scope,
    missing_data: validation.missing_data,
    warnings,
    failure_reason: validation.failure_reason,
    activated_at: null,
    expires_at: null,
    error: null,
  };

  const activeResult = await loadActiveSnapshot(supabase, params.projectId);
  if (activeResult.unavailable) {
    return {
      ...base,
      snapshot_available: false,
      snapshot_status: 'unavailable',
      error: null,
    };
  }
  if (activeResult.error) {
    return {
      ...base,
      error: `Failed to read the previous active snapshot: ${activeResult.error}`,
      failure_reason: `Failed to read the previous active snapshot: ${activeResult.error}`,
    };
  }

  const previousActive = activeResult.data;
  const previousId = previousActive?.id != null ? String(previousActive.id) : null;
  const decision = decideSnapshotActivation({
    validation,
    previousActive,
    scopeKey: scope.scope_key,
  });

  const stagedRow: Record<string, unknown> = {
    project_id: params.projectId,
    owner_id: params.ownerId,
    collection_run_id: params.collectionRunId,
    status: 'staged',
    validation_status: validation.validation_status,
    scope_key: scope.scope_key,
    category: scope.category,
    city: scope.city,
    district: scope.district,
    area: scope.area,
    lat: scope.lat,
    lng: scope.lng,
    radius_km: scope.radius_km,
    scope,
    counts: validation.counts,
    freshness_summary: validation.freshness_summary,
    missing_data: validation.missing_data,
    validation_errors: [...validation.provenance_errors, ...validation.invalid_records],
    warnings,
    provenance_summary: params.providersStatus ?? {},
    has_stale_data: validation.has_stale_data,
    failure_reason: decision.action === 'activate' ? null : decision.reason,
    staged_at: nowIso,
    failed_at: decision.action === 'fail' ? nowIso : null,
    created_at: nowIso,
  };
  if (params.attemptId) {
    stagedRow.attempt_id = params.attemptId;
  }

  let { data: stagedData, error: stageError } = await supabase
    .from('aggregation_snapshots')
    .insert(stagedRow)
    .select('*')
    .single();
  // Pre-B4 deployed schema may lack the attempt_id linkage column; never lose
  // the snapshot because the optional attempt link cannot be stored.
  if (stageError && params.attemptId && /attempt_id/i.test(String(stageError.message ?? ''))) {
    const legacyStagedRow: Record<string, unknown> = { ...stagedRow };
    delete legacyStagedRow.attempt_id;
    ({ data: stagedData, error: stageError } = await supabase
      .from('aggregation_snapshots')
      .insert(legacyStagedRow)
      .select('*')
      .single());
  }

  if (stageError || !stagedData?.id) {
    const message = `Failed to stage aggregation snapshot: ${
      stageError?.message || 'no snapshot row was returned'
    }`;
    return {
      ...base,
      snapshot_id: previousId,
      snapshot_status: previousId ? 'previous_preserved' : 'failed',
      preserved_previous_snapshot_id: previousId,
      failure_reason: decision.action === 'activate' ? validation.failure_reason : decision.reason,
      error: message,
    };
  }

  const attemptedId = String(stagedData.id);

  if (decision.action === 'preserve_previous') {
    const failPatch = {
      status: 'failed',
      failed_at: nowIso,
      failure_reason: decision.reason,
    };
    const markError = await markSnapshotFailed(supabase, attemptedId, failPatch);
    return {
      ...base,
      snapshot_id: previousId,
      attempted_snapshot_id: attemptedId,
      snapshot_status: 'previous_preserved',
      validation_status: validation.validation_status,
      preserved_previous_snapshot_id: previousId,
      failure_reason: decision.reason,
      error: markError ? `Snapshot attempt could not be marked failed: ${markError}` : null,
    };
  }

  if (decision.action === 'fail') {
    const markError = await markSnapshotFailed(supabase, attemptedId, {
      status: 'failed',
      failed_at: nowIso,
      failure_reason: decision.reason,
    });
    return {
      ...base,
      snapshot_id: null,
      attempted_snapshot_id: attemptedId,
      snapshot_status: 'failed',
      validation_status: validation.validation_status,
      failure_reason: decision.reason,
      error: markError ? `Snapshot attempt could not be marked failed: ${markError}` : null,
    };
  }

  // decision.action === 'activate' — atomic staged -> active via RPC.
  if (typeof supabase.rpc !== 'function') {
    const reason = 'Snapshot activation RPC is unavailable.';
    const markError = await markSnapshotFailed(supabase, attemptedId, {
      status: 'failed',
      failed_at: nowIso,
      failure_reason: reason,
    });
    return {
      ...base,
      snapshot_id: previousId,
      attempted_snapshot_id: attemptedId,
      snapshot_status: previousId ? 'previous_preserved' : 'failed',
      preserved_previous_snapshot_id: previousId,
      failure_reason: `${reason}${previousId ? ` Previous active snapshot ${previousId} was preserved.` : ''}`,
      error: markError ? `${reason} (${markError})` : reason,
    };
  }

  const ttlHours = Math.max(1, Math.min(168, Math.floor(params.ttlHours ?? AGGREGATION_SNAPSHOT_TTL_HOURS)));
  const { data: activationData, error: activationError } = await supabase.rpc(
    'activate_aggregation_snapshot',
    { p_snapshot_id: attemptedId, p_ttl_hours: ttlHours }
  );

  if (activationError) {
    const reason = `Snapshot activation failed: ${activationError.message || 'unknown error'}`;
    const markError = await markSnapshotFailed(supabase, attemptedId, {
      status: 'failed',
      failed_at: nowIso,
      failure_reason: reason,
    });
    return {
      ...base,
      snapshot_id: previousId,
      attempted_snapshot_id: attemptedId,
      snapshot_status: previousId ? 'previous_preserved' : 'failed',
      preserved_previous_snapshot_id: previousId,
      failure_reason: `${reason}${previousId ? ` Previous active snapshot ${previousId} was preserved.` : ''}`,
      error: markError ? `${reason} (${markError})` : reason,
    };
  }

  const activatedRow = Array.isArray(activationData) ? activationData[0] : activationData;
  const activatedRecord =
    activatedRow && typeof activatedRow === 'object'
      ? (activatedRow as Record<string, unknown>)
      : {};
  const activatedId =
    activatedRecord.id != null ? String(activatedRecord.id) : attemptedId;
  const activatedAt =
    typeof activatedRecord.activated_at === 'string'
      ? activatedRecord.activated_at
      : nowIso;
  const expiresAt =
    typeof activatedRecord.expires_at === 'string'
      ? activatedRecord.expires_at
      : new Date(now.getTime() + ttlHours * 60 * 60 * 1000).toISOString();

  return {
    ...base,
    snapshot_id: activatedId,
    attempted_snapshot_id: attemptedId,
    snapshot_status: 'activated',
    validation_status: validation.validation_status,
    preserved_previous_snapshot_id: previousId,
    failure_reason: null,
    activated_at: activatedAt,
    expires_at: expiresAt,
    error: null,
  };
}

export interface ActiveSnapshotContext {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  snapshot: Record<string, any> | null;
  collection_run_id: string | null;
  snapshot_available: boolean;
  source: 'active_snapshot' | 'legacy_latest_run' | 'none';
  error: string | null;
}

/**
 * Resolves which collection run a read route must scope its rows to.
 * Prefers the active aggregation snapshot; falls back to the latest
 * completed/partial collection run only when no snapshot ledger exists yet
 * (pre-B3 deployed schema or legacy projects).
 */
export async function resolveActiveSnapshotContext(
  supabase: SnapshotSupabase,
  projectId: string
): Promise<ActiveSnapshotContext> {
  const active = await loadActiveSnapshot(supabase, projectId);
  if (active.error) {
    return {
      snapshot: null,
      collection_run_id: null,
      snapshot_available: true,
      source: 'none',
      error: active.error,
    };
  }
  if (active.unavailable) {
    return {
      snapshot: null,
      collection_run_id: null,
      snapshot_available: false,
      source: 'none',
      error: null,
    };
  }
  if (active.data) {
    const runId =
      active.data.collection_run_id != null ? String(active.data.collection_run_id) : null;
    if (runId) {
      return {
        snapshot: active.data,
        collection_run_id: runId,
        snapshot_available: true,
        source: 'active_snapshot',
        error: null,
      };
    }
  }

  const { data: latestRun, error: runError } = await supabase
    .from('project_collection_runs')
    .select('id, status, started_at, completed_at')
    .eq('project_id', projectId)
    .in('status', ['completed', 'partial'])
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (runError) {
    return {
      snapshot: active.data,
      collection_run_id: null,
      snapshot_available: true,
      source: 'none',
      error: String(runError.message || 'Failed to resolve the latest collection run'),
    };
  }

  const legacyRunId = latestRun?.id != null ? String(latestRun.id) : null;
  return {
    snapshot: active.data,
    collection_run_id: legacyRunId,
    snapshot_available: true,
    source: legacyRunId ? 'legacy_latest_run' : 'none',
    error: null,
  };
}

export interface ReusedSnapshotOutcome {
  snapshot_id: string;
  collection_run_id: string;
  status: 'completed' | 'partial';
  summary: {
    competitor_count: number;
    market_metric_count: number;
    has_trend_data: boolean;
    cost_estimate_count: number;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  providers_status: Record<string, any>;
  freshness_summary: Record<string, number>;
  missing_data: string[];
  warnings: string[];
  has_stale_data: boolean;
  activated_at: string | null;
  expires_at: string | null;
}

function numericCount(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

/** Builds the orchestrator early-return payload for a reused fresh snapshot. */
export function snapshotReuseOutcome(snapshot: Record<string, unknown>): ReusedSnapshotOutcome {
  const counts = (snapshot.counts ?? {}) as Record<string, unknown>;
  const freshness = (snapshot.freshness_summary ?? {}) as Record<string, number>;
  const missing = Array.isArray(snapshot.missing_data)
    ? (snapshot.missing_data as unknown[]).map(String)
    : [];
  const warnings = Array.isArray(snapshot.warnings)
    ? (snapshot.warnings as unknown[]).map(String)
    : [];
  const competitorCount = numericCount(counts.competitors);
  const marketCount = numericCount(counts.market_observations);
  const trendCount = numericCount(counts.demand_trends);
  const costCount = numericCount(counts.cost_estimates);
  const validationStatus = String(snapshot.validation_status ?? 'partial');
  return {
    snapshot_id: String(snapshot.id ?? ''),
    collection_run_id: snapshot.collection_run_id != null ? String(snapshot.collection_run_id) : '',
    status: validationStatus === 'valid' ? 'completed' : 'partial',
    summary: {
      competitor_count: competitorCount,
      market_metric_count: marketCount,
      has_trend_data: trendCount > 0,
      cost_estimate_count: costCount,
    },
    providers_status:
      snapshot.provenance_summary && typeof snapshot.provenance_summary === 'object'
        ? (snapshot.provenance_summary as Record<string, unknown>)
        : {},
    freshness_summary: freshness && typeof freshness === 'object' ? freshness : {},
    missing_data: missing,
    warnings: [
      'Reused a fresh validated aggregation snapshot; providers were not called again.',
      ...warnings,
    ],
    has_stale_data: snapshot.has_stale_data === true,
    activated_at: typeof snapshot.activated_at === 'string' ? snapshot.activated_at : null,
    expires_at: typeof snapshot.expires_at === 'string' ? snapshot.expires_at : null,
  };
}

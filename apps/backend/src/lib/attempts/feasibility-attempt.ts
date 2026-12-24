/**
 * Feasibility attempts service (Phase B4 / BR-02).
 *
 * A project is the business-idea container. Every feasibility attempt is a
 * separate entity with an immutable input snapshot, its own lifecycle and its
 * own links to preliminary assessment / aggregation snapshot / processing run /
 * detailed report / advisory report. Attempts are never overwritten; a retry
 * creates a new attempt.
 *
 * Kept free of Next.js server imports so the pure helpers and database
 * operations can be exercised with lightweight fakes in Node tests.
 */

import { validateCompleteProject } from '@/lib/validation/project';
import { convertUsdToPkr } from '@/lib/currency/exchange-rate';
import { PAKISTAN_BOUNDS } from '@/lib/geo/pakistan-geography';
import { isCategoryConfirmationMatch } from '@/lib/feasibility/preliminary';
import type {
  BudgetCurrency,
  BusinessModel,
  BusinessScale,
  StorefrontFootprint,
  TargetAudience,
} from '@/types/project';

export const ATTEMPT_ANALYSIS_VERSION = 'attempt-v1' as const;

export const ATTEMPT_STATUSES = [
  'draft',
  'preliminary_ready',
  'submitted',
  'analyzing',
  'completed',
  'failed',
] as const;

export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

export interface FeasibilityAttempt {
  id: string;
  project_id: string;
  owner_id: string;
  attempt_number: number;
  status: AttemptStatus;
  analysis_version: string;
  title: string | null;
  category: string;
  custom_category: string | null;
  idea_description: string | null;
  target_location: string | null;
  city: string | null;
  district: string | null;
  region: string | null;
  country: string | null;
  lat: number | string | null;
  lng: number | string | null;
  radius_km: number | string | null;
  budget_amount: number | string | null;
  budget_currency: string | null;
  budget_pkr: number | string | null;
  business_model: string | null;
  business_scale: string | null;
  storefront_footprint: string | null;
  target_audience: Record<string, unknown> | null;
  product_types: string[] | null;
  inputs: Record<string, unknown> | null;
  preliminary_assessment_id: string | null;
  aggregation_run_id: string | null;
  aggregation_snapshot_id: string | null;
  processing_run_id: string | null;
  feasibility_report_id: string | null;
  advisory_report_id: string | null;
  legacy_report_id: string | null;
  report_version: number | null;
  preliminary_result: Record<string, unknown> | null;
  detailed_result: Record<string, unknown> | null;
  risks_and_recommendations: Record<string, unknown> | null;
  report_version_refs: Record<string, unknown> | null;
  provenance: Record<string, unknown> | null;
  freshness: Record<string, unknown> | null;
  missing_data: unknown[] | null;
  failure_reason: string | null;
  confirmed_category: string | null;
  confirmed_at: string | null;
  submitted_at: string | null;
  completed_at: string | null;
  failed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AttemptInputContract {
  title: string;
  category: string;
  custom_category: string;
  idea_description: string;
  target_location: string;
  city: string;
  district: string;
  region: string;
  country: string;
  lat: number;
  lng: number;
  radius_km: number;
  budget_amount: number;
  budget_currency: BudgetCurrency;
  budget_pkr: number;
  business_model: BusinessModel;
  business_scale: BusinessScale;
  storefront_footprint: StorefrontFootprint;
  target_audience: TargetAudience;
  product_types: string[];
  inputs: Record<string, unknown>;
}

export type BuildAttemptInputsResult =
  | { ok: true; inputs: AttemptInputContract }
  | { ok: false; errors: Record<string, string> };

// ---------------------------------------------------------------------------
// Minimal structural Supabase contract (fakes implement this shape).
// ---------------------------------------------------------------------------

export interface AttemptDbError {
  message?: string | null;
  code?: string | null;
}

export interface AttemptDbResult {
  data: unknown;
  error: AttemptDbError | null;
}

export interface AttemptQueryBuilder extends PromiseLike<AttemptDbResult> {
  select(columns?: string): AttemptQueryBuilder;
  insert(values: Record<string, unknown> | Record<string, unknown>[]): AttemptQueryBuilder;
  update(values: Record<string, unknown>): AttemptQueryBuilder;
  eq(column: string, value: unknown): AttemptQueryBuilder;
  in(column: string, values: unknown[]): AttemptQueryBuilder;
  order(column: string, options?: { ascending?: boolean }): AttemptQueryBuilder;
  limit(count: number): AttemptQueryBuilder;
  single(): Promise<AttemptDbResult>;
  maybeSingle(): Promise<AttemptDbResult>;
}

export interface AttemptSupabase {
  from(table: string): AttemptQueryBuilder;
  rpc?(
    functionName: string,
    args: Record<string, unknown>
  ): Promise<AttemptDbResult>;
}

export function asAttemptSupabase(client: unknown): AttemptSupabase {
  return client as AttemptSupabase;
}

export interface AttemptOperationResult {
  attempt: FeasibilityAttempt | null;
  unavailable: boolean;
  error: string | null;
  status?: number;
  details?: Record<string, string>;
}

export interface AttemptListOutcome {
  attempts: FeasibilityAttempt[];
  unavailable: boolean;
  error: string | null;
}

// ---------------------------------------------------------------------------
// Error classification (pre-B4 schema degradation).
// ---------------------------------------------------------------------------

export function isMissingAttemptTableError(error: AttemptDbError | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code ?? '');
  const message = String(error.message ?? '');
  if (code === '42P01' || code === 'PGRST205') return true;
  return /relation .*feasibility_attempts.*does not exist|could not find the table .*feasibility_attempts|table .*feasibility_attempts.*not found/i.test(
    message
  );
}

export function isMissingAttemptColumnError(error: AttemptDbError | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code ?? '');
  const message = String(error.message ?? '');
  if (code === '42703' || code === 'PGRST204') return true;
  return /column .*attempt_id.*does not exist|could not find the .*attempt_id.* column/i.test(message);
}

export function isMissingAttemptRpcError(error: AttemptDbError | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code ?? '');
  const message = String(error.message ?? '');
  if (code === 'PGRST202' || code === '42883' || code === '404') return true;
  return /could not find the function .*create_feasibility_attempt|could not find the function .*confirm_feasibility_attempt|function .*does not exist/i.test(
    message
  );
}

function statusForDbError(error: AttemptDbError): number {
  const code = String(error.code ?? '');
  if (code === '28000') return 401;
  if (code === '42501') return 403;
  if (code === 'P0002') return 404;
  if (code === 'P0001' || code === '23505' || code === '23514' || code === '23502') return 400;
  return 500;
}

function errorMessage(error: AttemptDbError, fallback: string): string {
  return error.message ? String(error.message) : fallback;
}

// ---------------------------------------------------------------------------
// Small type guards / coercion helpers.
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
    .filter((entry) => entry.length > 0);
}

function extractRow(data: unknown): Record<string, unknown> | null {
  if (Array.isArray(data)) {
    const first = data[0];
    return isRecord(first) ? first : null;
  }
  return isRecord(data) ? data : null;
}

function castAttempt(row: Record<string, unknown>): FeasibilityAttempt {
  return row as unknown as FeasibilityAttempt;
}

// ---------------------------------------------------------------------------
// Pure attempt-input helpers.
// ---------------------------------------------------------------------------

const OVERRIDE_STRING_KEYS = [
  'title',
  'category',
  'custom_category',
  'idea_description',
  'target_location',
  'city',
  'district',
  'region',
  'country',
  'business_model',
  'business_scale',
  'storefront_footprint',
] as const;

const OVERRIDE_NUMERIC_KEYS = [
  'lat',
  'lng',
  'radius_km',
  'budget_amount',
  'budget_pkr',
] as const;

const ALLOWED_OVERRIDE_KEYS = new Set<string>([
  ...OVERRIDE_STRING_KEYS,
  ...OVERRIDE_NUMERIC_KEYS,
  'budget_currency',
  'target_audience',
  'product_types',
  'financial_inputs',
  'product_description',
]);

/**
 * Allowlist and normalise attempt input overrides. Unknown keys (owner_id,
 * status, links, etc.) are ignored so callers can never forge identity.
 */
export function sanitizeAttemptOverrides(input: unknown): Record<string, unknown> {
  if (!isRecord(input)) return {};
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(input)) {
    if (!ALLOWED_OVERRIDE_KEYS.has(key)) continue;
    const value = input[key];
    if (value === undefined) continue;
    out[key] = value;
  }
  if (out.idea_description === undefined && input.product_description !== undefined) {
    out.idea_description = input.product_description;
  }
  delete out.product_description;
  return out;
}

function copyBaseAudience(value: unknown): TargetAudience {
  return isRecord(value) ? ({ ...value } as TargetAudience) : {};
}

function chooseEnum<T extends string>(value: string, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/**
 * Build the immutable attempt input snapshot from the project container plus
 * validated allowlisted overrides, and validate it with the shared server
 * validation contract (never defaults required fields).
 */
export function buildAttemptInputs(
  project: Record<string, unknown>,
  rawOverrides?: unknown
): BuildAttemptInputsResult {
  const overrides = sanitizeAttemptOverrides(rawOverrides);
  const errors: Record<string, string> = {};
  const projectMetadata = isRecord(project.metadata) ? project.metadata : {};
  const appliedOverrides: string[] = [];

  const readString = (key: string, base: unknown): string => {
    if (Object.prototype.hasOwnProperty.call(overrides, key)) {
      appliedOverrides.push(key);
      const value = overrides[key];
      return typeof value === 'string' ? value.trim() : asString(value);
    }
    return asString(base);
  };

  const readNumber = (key: string, base: unknown): number | null => {
    if (Object.prototype.hasOwnProperty.call(overrides, key)) {
      appliedOverrides.push(key);
      const value = asFiniteNumber(overrides[key]);
      if (value === null) errors[key] = 'Must be a valid finite number.';
      return value;
    }
    return asFiniteNumber(base);
  };

  const title = readString('title', project.title);
  const category = readString('category', project.category);
  const customCategory = readString('custom_category', project.custom_category);
  const ideaDescription = readString('idea_description', project.product_description);
  const targetLocation = readString('target_location', project.target_location);
  const city = readString('city', project.city);
  const district = readString('district', project.district);
  const region = readString('region', project.region);
  const country = readString('country', project.country) || 'Pakistan';
  const lat = readNumber('lat', project.lat);
  const lng = readNumber('lng', project.lng);
  const radiusKm = readNumber('radius_km', project.radius_km);
  const budgetAmount = readNumber('budget_amount', project.budget_amount);
  const businessModel = readString('business_model', project.business_model) || 'hybrid';
  const businessScale = readString('business_scale', project.business_scale) || 'small';
  const storefrontFootprint =
    readString('storefront_footprint', project.storefront_footprint) || 'boutique';

  let budgetCurrency: string;
  if (Object.prototype.hasOwnProperty.call(overrides, 'budget_currency')) {
    appliedOverrides.push('budget_currency');
    budgetCurrency = asString(overrides.budget_currency).toUpperCase();
  } else {
    budgetCurrency = asString(project.budget_currency).toUpperCase() || 'PKR';
  }
  if (budgetCurrency !== 'USD' && budgetCurrency !== 'PKR') {
    errors.budget_currency = 'Budget currency must be USD or PKR.';
    budgetCurrency = 'PKR';
  }

  let targetAudience: TargetAudience;
  if (Object.prototype.hasOwnProperty.call(overrides, 'target_audience')) {
    appliedOverrides.push('target_audience');
    if (isRecord(overrides.target_audience)) {
      targetAudience = copyBaseAudience(overrides.target_audience);
    } else {
      errors.target_audience = 'Target audience must be an object.';
      targetAudience = copyBaseAudience(project.target_audience);
    }
  } else {
    targetAudience = copyBaseAudience(project.target_audience);
  }

  let productTypes: string[];
  if (Object.prototype.hasOwnProperty.call(overrides, 'product_types')) {
    appliedOverrides.push('product_types');
    if (Array.isArray(overrides.product_types) && overrides.product_types.every((v) => typeof v === 'string')) {
      productTypes = asStringArray(overrides.product_types);
    } else {
      errors.product_types = 'Product types must be an array of strings.';
      productTypes = asStringArray(project.product_types);
    }
  } else {
    productTypes = asStringArray(project.product_types);
  }

  let budgetPkr: number | null = null;
  const overrideTouchesBudget =
    Object.prototype.hasOwnProperty.call(overrides, 'budget_amount') ||
    Object.prototype.hasOwnProperty.call(overrides, 'budget_currency');
  if (Object.prototype.hasOwnProperty.call(overrides, 'budget_pkr')) {
    appliedOverrides.push('budget_pkr');
    budgetPkr = asFiniteNumber(overrides.budget_pkr);
    if (budgetPkr === null) {
      errors.budget_pkr = 'budget_pkr must be a valid finite number.';
    }
  } else if (!overrideTouchesBudget) {
    budgetPkr = asFiniteNumber(project.budget_pkr);
  }
  if (budgetPkr === null && budgetAmount !== null && budgetAmount > 0) {
    budgetPkr = budgetCurrency === 'USD' ? convertUsdToPkr(budgetAmount) : Math.round(budgetAmount);
  }

  const financialInputsRaw = Object.prototype.hasOwnProperty.call(overrides, 'financial_inputs')
    ? overrides.financial_inputs
    : projectMetadata.financial_inputs;
  if (Object.prototype.hasOwnProperty.call(overrides, 'financial_inputs')) {
    appliedOverrides.push('financial_inputs');
  }
  let financialInputs: Record<string, unknown> | null = null;
  if (Object.prototype.hasOwnProperty.call(overrides, 'financial_inputs')) {
    if (isRecord(financialInputsRaw)) {
      financialInputs = financialInputsRaw;
    } else if (financialInputsRaw !== null && financialInputsRaw !== undefined) {
      errors.financial_inputs = 'financial_inputs must be an object.';
    }
  } else if (isRecord(financialInputsRaw)) {
    financialInputs = financialInputsRaw;
  }

  const numericLat = lat ?? Number.NaN;
  const numericLng = lng ?? Number.NaN;
  const numericRadius = radiusKm ?? Number.NaN;
  const numericBudget = budgetAmount ?? Number.NaN;

  const validationPayload: Record<string, unknown> = {
    title,
    category,
    custom_category: customCategory,
    target_location: targetLocation,
    city,
    district,
    region,
    country,
    lat: numericLat,
    lng: numericLng,
    radius_km: numericRadius,
    budget_amount: numericBudget,
    budget_currency: budgetCurrency,
    business_model: businessModel,
    business_scale: businessScale,
    storefront_footprint: storefrontFootprint,
    product_description: ideaDescription,
    product_types: productTypes,
  };

  const validation = validateCompleteProject(validationPayload);
  for (const [key, message] of Object.entries(validation.errors)) {
    if (!errors[key]) errors[key] = message;
  }

  if (
    !Number.isFinite(numericLat) ||
    !Number.isFinite(numericLng) ||
    numericLat < PAKISTAN_BOUNDS.minLat ||
    numericLat > PAKISTAN_BOUNDS.maxLat ||
    numericLng < PAKISTAN_BOUNDS.minLng ||
    numericLng > PAKISTAN_BOUNDS.maxLng
  ) {
    if (!errors.coordinates) {
      errors.coordinates = `Valid Pakistan coordinates are required (Lat: ${PAKISTAN_BOUNDS.minLat}-${PAKISTAN_BOUNDS.maxLat}, Lng: ${PAKISTAN_BOUNDS.minLng}-${PAKISTAN_BOUNDS.maxLng}).`;
    }
  }

  if (!Number.isFinite(numericRadius) || numericRadius < 5 || numericRadius > 15) {
    if (!errors.radius_km) {
      errors.radius_km = 'Analysis radius must be between 5 and 15 km.';
    }
  }

  if (budgetPkr === null || budgetPkr < 10_000 || budgetPkr > 50_000_000) {
    if (!errors.budget_amount) {
      errors.budget_amount = 'Investment budget must be between Rs. 10,000 and Rs. 50,000,000 PKR.';
    }
  }

  const businessModelEnum = chooseEnum<BusinessModel>(
    businessModel,
    ['d2c', 'hybrid', 'physical'],
    'hybrid'
  );
  const businessScaleEnum = chooseEnum<BusinessScale>(
    businessScale,
    ['small', 'medium', 'large'],
    'small'
  );
  const footprintEnum = chooseEnum<StorefrontFootprint>(
    storefrontFootprint,
    ['kiosk', 'boutique', 'commercial', 'flagship'],
    'boutique'
  );

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  const inputsExtra: Record<string, unknown> = {
    financial_inputs: financialInputs,
    exchange_rate: asFiniteNumber(project.exchange_rate),
    exchange_rate_source: asString(project.exchange_rate_source) || null,
    exchange_rate_timestamp: asString(project.exchange_rate_timestamp) || null,
    source_project_id: asString(project.id) || null,
    captured_overrides: appliedOverrides,
  };

  return {
    ok: true,
    inputs: {
      title,
      category,
      custom_category: customCategory,
      idea_description: ideaDescription,
      target_location: targetLocation,
      city,
      district,
      region,
      country,
      lat: numericLat,
      lng: numericLng,
      radius_km: numericRadius,
      budget_amount: numericBudget,
      budget_currency: budgetCurrency as BudgetCurrency,
      budget_pkr: budgetPkr as number,
      business_model: businessModelEnum,
      business_scale: businessScaleEnum,
      storefront_footprint: footprintEnum,
      target_audience: targetAudience,
      product_types: productTypes,
      inputs: inputsExtra,
    },
  };
}

export function toAttemptRpcPayload(inputs: AttemptInputContract): Record<string, unknown> {
  return {
    title: inputs.title,
    category: inputs.category,
    custom_category: inputs.custom_category,
    idea_description: inputs.idea_description,
    target_location: inputs.target_location,
    city: inputs.city,
    district: inputs.district,
    region: inputs.region,
    country: inputs.country,
    lat: inputs.lat,
    lng: inputs.lng,
    radius_km: inputs.radius_km,
    budget_amount: inputs.budget_amount,
    budget_currency: inputs.budget_currency,
    budget_pkr: inputs.budget_pkr,
    business_model: inputs.business_model,
    business_scale: inputs.business_scale,
    storefront_footprint: inputs.storefront_footprint,
    target_audience: inputs.target_audience,
    product_types: inputs.product_types,
    ...inputs.inputs,
  };
}

/** Derive fresh attempt overrides from an existing attempt (retry flow). */
export function attemptInputsFromAttempt(attempt: Partial<FeasibilityAttempt>): Record<string, unknown> {
  const attemptInputs = isRecord(attempt.inputs) ? attempt.inputs : {};
  return {
    title: attempt.title ?? undefined,
    category: attempt.category ?? undefined,
    custom_category: attempt.custom_category ?? undefined,
    idea_description: attempt.idea_description ?? undefined,
    target_location: attempt.target_location ?? undefined,
    city: attempt.city ?? undefined,
    district: attempt.district ?? undefined,
    region: attempt.region ?? undefined,
    country: attempt.country ?? undefined,
    lat: attempt.lat ?? undefined,
    lng: attempt.lng ?? undefined,
    radius_km: attempt.radius_km ?? undefined,
    budget_amount: attempt.budget_amount ?? undefined,
    budget_currency: attempt.budget_currency ?? undefined,
    budget_pkr: attempt.budget_pkr ?? undefined,
    business_model: attempt.business_model ?? undefined,
    business_scale: attempt.business_scale ?? undefined,
    storefront_footprint: attempt.storefront_footprint ?? undefined,
    target_audience: isRecord(attempt.target_audience) ? attempt.target_audience : undefined,
    product_types: Array.isArray(attempt.product_types) ? attempt.product_types : undefined,
    financial_inputs: isRecord(attemptInputs.financial_inputs)
      ? attemptInputs.financial_inputs
      : undefined,
  };
}

/**
 * Effective project record for the pipeline: replaces the idea container's
 * fields with this attempt's immutable snapshot while preserving identity.
 */
export function mapAttemptToProject(
  attempt: Partial<FeasibilityAttempt>,
  project: Record<string, unknown>
): Record<string, unknown> {
  const baseMetadata = isRecord(project.metadata) ? project.metadata : {};
  const attemptInputs = isRecord(attempt.inputs) ? attempt.inputs : {};
  const financialInputs = isRecord(attemptInputs.financial_inputs)
    ? attemptInputs.financial_inputs
    : isRecord(baseMetadata.financial_inputs)
      ? baseMetadata.financial_inputs
      : null;
  return {
    ...project,
    title: attempt.title ?? project.title ?? null,
    category: attempt.category ?? project.category,
    custom_category: attempt.custom_category ?? project.custom_category ?? null,
    target_location: attempt.target_location ?? project.target_location ?? null,
    city: attempt.city ?? project.city ?? null,
    district: attempt.district ?? project.district ?? null,
    region: attempt.region ?? project.region ?? null,
    country: attempt.country ?? project.country ?? 'Pakistan',
    lat: asFiniteNumber(attempt.lat) ?? asFiniteNumber(project.lat),
    lng: asFiniteNumber(attempt.lng) ?? asFiniteNumber(project.lng),
    radius_km: asFiniteNumber(attempt.radius_km) ?? asFiniteNumber(project.radius_km) ?? 10,
    budget_amount:
      asFiniteNumber(attempt.budget_amount) ?? asFiniteNumber(project.budget_amount) ?? 0,
    budget_currency: attempt.budget_currency ?? project.budget_currency ?? 'PKR',
    budget_pkr: asFiniteNumber(attempt.budget_pkr) ?? asFiniteNumber(project.budget_pkr),
    business_model: attempt.business_model ?? project.business_model,
    business_scale: attempt.business_scale ?? project.business_scale,
    storefront_footprint: attempt.storefront_footprint ?? project.storefront_footprint,
    target_audience: isRecord(attempt.target_audience)
      ? attempt.target_audience
      : isRecord(project.target_audience)
        ? project.target_audience
        : {},
    product_description: attempt.idea_description ?? project.product_description ?? null,
    product_types: Array.isArray(attempt.product_types)
      ? attempt.product_types
      : Array.isArray(project.product_types)
        ? project.product_types
        : [],
    metadata: financialInputs
      ? { ...baseMetadata, financial_inputs: financialInputs }
      : baseMetadata,
  };
}

// ---------------------------------------------------------------------------
// Pure lifecycle / comparison helpers.
// ---------------------------------------------------------------------------

export function nextAttemptNumber(attempts: Array<{ attempt_number?: unknown }>): number {
  let max = 0;
  for (const attempt of attempts) {
    const n = asFiniteNumber(attempt?.attempt_number);
    if (n !== null && n > max) max = Math.floor(n);
  }
  return max + 1;
}

export function isAttemptTerminal(status: AttemptStatus | string | null | undefined): boolean {
  return status === 'completed' || status === 'failed';
}

export function canAppendAdvisoryToAttempt(attempt: Partial<FeasibilityAttempt>): boolean {
  if (attempt.status === 'failed') return false;
  if (attempt.status === 'completed') return !attempt.advisory_report_id;
  return attempt.status === 'analyzing' || attempt.status === 'submitted';
}

const ALLOWED_TRANSITIONS: Record<AttemptStatus, AttemptStatus[]> = {
  draft: ['draft', 'preliminary_ready', 'failed'],
  preliminary_ready: ['preliminary_ready', 'submitted', 'failed'],
  submitted: ['submitted', 'analyzing', 'failed'],
  analyzing: ['analyzing', 'completed', 'failed'],
  completed: ['completed'],
  failed: ['failed'],
};

export function canTransitionAttemptStatus(
  from: AttemptStatus | string,
  to: AttemptStatus | string
): boolean {
  if (!(from in ALLOWED_TRANSITIONS) || !(to in ALLOWED_TRANSITIONS)) return false;
  return ALLOWED_TRANSITIONS[from as AttemptStatus].includes(to as AttemptStatus);
}

export const ATTEMPT_COMPARISON_FIELDS = [
  'category',
  'idea_description',
  'target_location',
  'city',
  'district',
  'region',
  'radius_km',
  'budget_amount',
  'budget_currency',
  'budget_pkr',
  'business_model',
  'business_scale',
  'storefront_footprint',
  'status',
  'preliminary_score',
  'detailed_score',
  'classification',
  'scoring_mode',
  'risk_level',
  'report_version',
  'snapshot_freshness',
] as const;

export type AttemptComparisonField = (typeof ATTEMPT_COMPARISON_FIELDS)[number];

export interface AttemptComparisonRow {
  id: string;
  attempt_number: number;
  status: AttemptStatus;
  created_at: string | null;
  completed_at: string | null;
  links: {
    preliminary_assessment_id: string | null;
    aggregation_run_id: string | null;
    aggregation_snapshot_id: string | null;
    processing_run_id: string | null;
    feasibility_report_id: string | null;
    advisory_report_id: string | null;
  };
  values: Record<AttemptComparisonField, unknown>;
}

export interface AttemptComparison {
  attempt_count: number;
  attempts: AttemptComparisonRow[];
  fields: Array<{ field: AttemptComparisonField; differs: boolean }>;
  differing_fields: AttemptComparisonField[];
  generated_at: string;
}

function flattenAttemptValues(attempt: FeasibilityAttempt): Record<AttemptComparisonField, unknown> {
  const preliminary = isRecord(attempt.preliminary_result) ? attempt.preliminary_result : {};
  const detailed = isRecord(attempt.detailed_result) ? attempt.detailed_result : {};
  return {
    category: attempt.category ?? null,
    idea_description: attempt.idea_description ?? null,
    target_location: attempt.target_location ?? null,
    city: attempt.city ?? null,
    district: attempt.district ?? null,
    region: attempt.region ?? null,
    radius_km: asFiniteNumber(attempt.radius_km),
    budget_amount: asFiniteNumber(attempt.budget_amount),
    budget_currency: attempt.budget_currency ?? null,
    budget_pkr: asFiniteNumber(attempt.budget_pkr),
    business_model: attempt.business_model ?? null,
    business_scale: attempt.business_scale ?? null,
    storefront_footprint: attempt.storefront_footprint ?? null,
    status: attempt.status ?? null,
    preliminary_score: preliminary.score ?? null,
    detailed_score: detailed.score_value ?? null,
    classification: detailed.classification ?? null,
    scoring_mode: detailed.scoring_mode ?? null,
    risk_level: detailed.risk_level ?? null,
    report_version: attempt.report_version ?? null,
    snapshot_freshness: isRecord(attempt.freshness) ? attempt.freshness : null,
  };
}

function stableValueKey(value: unknown): string {
  if (value === undefined) return 'null';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function buildAttemptComparison(attempts: FeasibilityAttempt[]): AttemptComparison {
  const ordered = [...attempts].sort((a, b) => {
    const diff = (asFiniteNumber(a.attempt_number) ?? 0) - (asFiniteNumber(b.attempt_number) ?? 0);
    return diff !== 0 ? diff : String(a.id).localeCompare(String(b.id));
  });
  const rows: AttemptComparisonRow[] = ordered.map((attempt) => ({
    id: attempt.id,
    attempt_number: Number(attempt.attempt_number),
    status: attempt.status,
    created_at: attempt.created_at ?? null,
    completed_at: attempt.completed_at ?? null,
    links: {
      preliminary_assessment_id: attempt.preliminary_assessment_id ?? null,
      aggregation_run_id: attempt.aggregation_run_id ?? null,
      aggregation_snapshot_id: attempt.aggregation_snapshot_id ?? null,
      processing_run_id: attempt.processing_run_id ?? null,
      feasibility_report_id: attempt.feasibility_report_id ?? null,
      advisory_report_id: attempt.advisory_report_id ?? null,
    },
    values: flattenAttemptValues(attempt),
  }));

  const fields = ATTEMPT_COMPARISON_FIELDS.map((field) => {
    const distinct = new Set(rows.map((row) => stableValueKey(row.values[field])));
    return { field, differs: distinct.size > 1 };
  });

  return {
    attempt_count: rows.length,
    attempts: rows,
    fields,
    differing_fields: fields.filter((entry) => entry.differs).map((entry) => entry.field),
    generated_at: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Database operations.
// ---------------------------------------------------------------------------

const IMMUTABLE_ATTEMPT_KEYS = new Set([
  'id',
  'project_id',
  'owner_id',
  'attempt_number',
  'analysis_version',
  'title',
  'category',
  'custom_category',
  'idea_description',
  'target_location',
  'city',
  'district',
  'region',
  'country',
  'lat',
  'lng',
  'radius_km',
  'budget_amount',
  'budget_currency',
  'budget_pkr',
  'business_model',
  'business_scale',
  'storefront_footprint',
  'target_audience',
  'product_types',
  'inputs',
  'created_at',
  'updated_at',
  'status',
]);

const WRITE_ONCE_ATTEMPT_KEYS = [
  'preliminary_assessment_id',
  'preliminary_result',
  'aggregation_run_id',
  'aggregation_snapshot_id',
  'processing_run_id',
  'feasibility_report_id',
  'advisory_report_id',
  'legacy_report_id',
  'detailed_result',
  'report_version',
  'confirmed_category',
  'confirmed_at',
  'submitted_at',
  'completed_at',
  'failed_at',
  'failure_reason',
] as const;

const COMPLETED_APPEND_KEYS = new Set([
  'advisory_report_id',
  'risks_and_recommendations',
  'report_version_refs',
  'provenance',
  'freshness',
  'missing_data',
]);

export async function listAttempts(
  supabase: AttemptSupabase,
  projectId: string
): Promise<AttemptListOutcome> {
  try {
    const { data, error } = await supabase
      .from('feasibility_attempts')
      .select('*')
      .eq('project_id', projectId)
      .order('attempt_number', { ascending: false });
    if (error) {
      if (isMissingAttemptTableError(error)) {
        return { attempts: [], unavailable: true, error: null };
      }
      return {
        attempts: [],
        unavailable: false,
        error: errorMessage(error, 'Failed to list feasibility attempts.'),
      };
    }
    const attempts = Array.isArray(data) ? (data as FeasibilityAttempt[]) : [];
    return { attempts, unavailable: false, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to list feasibility attempts.';
    if (isMissingAttemptTableError({ message })) {
      return { attempts: [], unavailable: true, error: null };
    }
    return { attempts: [], unavailable: false, error: message };
  }
}

export async function getAttempt(
  supabase: AttemptSupabase,
  projectId: string,
  attemptId: string
): Promise<AttemptOperationResult> {
  try {
    const { data, error } = await supabase
      .from('feasibility_attempts')
      .select('*')
      .eq('project_id', projectId)
      .eq('id', attemptId)
      .maybeSingle();
    if (error) {
      if (isMissingAttemptTableError(error)) {
        return { attempt: null, unavailable: true, error: null };
      }
      return {
        attempt: null,
        unavailable: false,
        error: errorMessage(error, 'Failed to load feasibility attempt.'),
        status: 500,
      };
    }
    const row = extractRow(data);
    if (!row) {
      return {
        attempt: null,
        unavailable: false,
        error: 'Feasibility attempt not found.',
        status: 404,
      };
    }
    const attempt = castAttempt(row);
    if (attempt.project_id !== projectId) {
      return {
        attempt: null,
        unavailable: false,
        error: 'Feasibility attempt not found.',
        status: 404,
      };
    }
    return { attempt, unavailable: false, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load feasibility attempt.';
    if (isMissingAttemptTableError({ message })) {
      return { attempt: null, unavailable: true, error: null };
    }
    return { attempt: null, unavailable: false, error: message, status: 500 };
  }
}

async function getAttemptById(
  supabase: AttemptSupabase,
  attemptId: string
): Promise<AttemptOperationResult> {
  try {
    const { data, error } = await supabase
      .from('feasibility_attempts')
      .select('*')
      .eq('id', attemptId)
      .maybeSingle();
    if (error) {
      if (isMissingAttemptTableError(error)) {
        return { attempt: null, unavailable: true, error: null };
      }
      return {
        attempt: null,
        unavailable: false,
        error: errorMessage(error, 'Failed to load feasibility attempt.'),
        status: 500,
      };
    }
    const row = extractRow(data);
    if (!row) {
      return {
        attempt: null,
        unavailable: false,
        error: 'Feasibility attempt not found.',
        status: 404,
      };
    }
    return { attempt: castAttempt(row), unavailable: false, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load feasibility attempt.';
    if (isMissingAttemptTableError({ message })) {
      return { attempt: null, unavailable: true, error: null };
    }
    return { attempt: null, unavailable: false, error: message, status: 500 };
  }
}

function buildDirectInsertRow(
  projectId: string,
  ownerId: string,
  attemptNumber: number,
  inputs: AttemptInputContract
): Record<string, unknown> {
  return {
    project_id: projectId,
    owner_id: ownerId,
    attempt_number: attemptNumber,
    status: 'draft',
    analysis_version: ATTEMPT_ANALYSIS_VERSION,
    title: inputs.title,
    category: inputs.category,
    custom_category: inputs.custom_category,
    idea_description: inputs.idea_description,
    target_location: inputs.target_location,
    city: inputs.city,
    district: inputs.district,
    region: inputs.region,
    country: inputs.country,
    lat: inputs.lat,
    lng: inputs.lng,
    radius_km: inputs.radius_km,
    budget_amount: inputs.budget_amount,
    budget_currency: inputs.budget_currency,
    budget_pkr: inputs.budget_pkr,
    business_model: inputs.business_model,
    business_scale: inputs.business_scale,
    storefront_footprint: inputs.storefront_footprint,
    target_audience: inputs.target_audience,
    product_types: inputs.product_types,
    inputs: toAttemptRpcPayload(inputs),
    provenance: {
      source: 'direct_insert_fallback',
      analysis_version: ATTEMPT_ANALYSIS_VERSION,
    },
  };
}

export interface CreateAttemptOptions {
  retryOfAttemptId?: string | null;
}

export async function createAttempt(
  supabase: AttemptSupabase,
  projectId: string,
  project: Record<string, unknown>,
  overrides?: unknown,
  options?: CreateAttemptOptions
): Promise<AttemptOperationResult> {
  let effectiveOverrides: unknown = overrides;

  if (options?.retryOfAttemptId) {
    const source = await getAttempt(supabase, projectId, options.retryOfAttemptId);
    if (source.unavailable) {
      return { attempt: null, unavailable: true, error: null };
    }
    if (source.error || !source.attempt) {
      return {
        attempt: null,
        unavailable: false,
        error: source.error ?? 'Source feasibility attempt not found.',
        status: source.status ?? 404,
      };
    }
    effectiveOverrides = {
      ...attemptInputsFromAttempt(source.attempt),
      ...(isRecord(overrides) ? overrides : {}),
    };
  }

  const built = buildAttemptInputs(project, effectiveOverrides);
  if (!built.ok) {
    return {
      attempt: null,
      unavailable: false,
      error: 'Attempt inputs are invalid. Review the highlighted fields.',
      status: 400,
      details: built.errors,
    };
  }

  const payload = toAttemptRpcPayload(built.inputs);

  if (typeof supabase.rpc === 'function') {
    try {
      const rpcResult = await supabase.rpc('create_feasibility_attempt', {
        p_project_id: projectId,
        p_inputs: payload,
      });
      if (!rpcResult.error) {
        const row = extractRow(rpcResult.data);
        if (row?.id) {
          return {
            attempt: castAttempt(row),
            unavailable: false,
            error: null,
          };
        }
      } else {
        if (isMissingAttemptTableError(rpcResult.error)) {
          return { attempt: null, unavailable: true, error: null };
        }
        if (!isMissingAttemptRpcError(rpcResult.error)) {
          return {
            attempt: null,
            unavailable: false,
            error: errorMessage(rpcResult.error, 'Failed to create feasibility attempt.'),
            status: statusForDbError(rpcResult.error),
          };
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to create feasibility attempt.';
      if (isMissingAttemptTableError({ message })) {
        return { attempt: null, unavailable: true, error: null };
      }
      if (!isMissingAttemptRpcError({ message })) {
        return { attempt: null, unavailable: false, error: message, status: 500 };
      }
    }
  }

  // Direct-insert fallback for pre-RPC deployments.
  const ownerId = asString(project.owner_id);
  if (!ownerId) {
    return {
      attempt: null,
      unavailable: false,
      error: 'Project owner is required to create a feasibility attempt.',
      status: 400,
    };
  }

  try {
    const existing = await supabase
      .from('feasibility_attempts')
      .select('attempt_number')
      .eq('project_id', projectId)
      .order('attempt_number', { ascending: false })
      .limit(20);
    if (existing.error) {
      if (isMissingAttemptTableError(existing.error)) {
        return { attempt: null, unavailable: true, error: null };
      }
      return {
        attempt: null,
        unavailable: false,
        error: errorMessage(existing.error, 'Failed to resolve the next attempt number.'),
        status: 500,
      };
    }
    const existingRows = Array.isArray(existing.data)
      ? (existing.data as Array<{ attempt_number?: unknown }>)
      : extractRow(existing.data)
        ? [extractRow(existing.data) as { attempt_number?: unknown }]
        : [];
    const nextNumber = nextAttemptNumber(existingRows);
    const row = buildDirectInsertRow(projectId, ownerId, nextNumber, built.inputs);
    const inserted = await supabase
      .from('feasibility_attempts')
      .insert(row)
      .select('*')
      .single();
    if (inserted.error) {
      if (isMissingAttemptTableError(inserted.error)) {
        return { attempt: null, unavailable: true, error: null };
      }
      const status = inserted.error.code === '23505' ? 409 : statusForDbError(inserted.error);
      return {
        attempt: null,
        unavailable: false,
        error:
          status === 409
            ? 'Concurrent attempt creation conflict. Retry creating the attempt.'
            : errorMessage(inserted.error, 'Failed to create feasibility attempt.'),
        status,
      };
    }
    const insertedRow = extractRow(inserted.data);
    if (!insertedRow) {
      return {
        attempt: null,
        unavailable: false,
        error: 'Feasibility attempt insert returned no row.',
        status: 500,
      };
    }
    return { attempt: castAttempt(insertedRow), unavailable: false, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to create feasibility attempt.';
    if (isMissingAttemptTableError({ message })) {
      return { attempt: null, unavailable: true, error: null };
    }
    return { attempt: null, unavailable: false, error: message, status: 500 };
  }
}

export async function transitionAttempt(
  supabase: AttemptSupabase,
  attempt: FeasibilityAttempt,
  nextStatus: AttemptStatus,
  patch: Record<string, unknown> = {}
): Promise<AttemptOperationResult> {
  const sanitizedPatch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (IMMUTABLE_ATTEMPT_KEYS.has(key)) continue;
    if (value === undefined) continue;
    sanitizedPatch[key] = value;
  }

  if (!canTransitionAttemptStatus(attempt.status, nextStatus)) {
    return {
      attempt,
      unavailable: false,
      error: `Invalid feasibility attempt status transition: ${attempt.status} -> ${nextStatus}.`,
      status: 409,
    };
  }

  if (nextStatus === attempt.status && Object.keys(sanitizedPatch).length === 0) {
    return { attempt, unavailable: false, error: null };
  }

  if (attempt.status === 'failed') {
    return {
      attempt,
      unavailable: false,
      error: 'Failed feasibility attempts are immutable; create a new attempt to retry.',
      status: 409,
    };
  }

  if (attempt.status === 'completed') {
    const keys = Object.keys(sanitizedPatch);
    if (nextStatus !== 'completed' || keys.some((key) => !COMPLETED_APPEND_KEYS.has(key))) {
      return {
        attempt,
        unavailable: false,
        error: 'Completed feasibility attempts are immutable; create a new attempt.',
        status: 409,
      };
    }
  }

  for (const key of WRITE_ONCE_ATTEMPT_KEYS) {
    const existing = (attempt as unknown as Record<string, unknown>)[key];
    if (existing !== null && existing !== undefined && key in sanitizedPatch) {
      if (sanitizedPatch[key] !== existing) {
        return {
          attempt,
          unavailable: false,
          error: `${key} is write-once and cannot be overwritten.`,
          status: 409,
        };
      }
      delete sanitizedPatch[key];
    }
  }

  const now = new Date().toISOString();
  const updatePayload: Record<string, unknown> = {
    ...sanitizedPatch,
    status: nextStatus,
    updated_at: now,
  };
  if (nextStatus === 'submitted' && !attempt.submitted_at && updatePayload.submitted_at === undefined) {
    updatePayload.submitted_at = now;
  }
  if (nextStatus === 'completed' && !attempt.completed_at && updatePayload.completed_at === undefined) {
    updatePayload.completed_at = now;
  }
  if (nextStatus === 'failed' && !attempt.failed_at && updatePayload.failed_at === undefined) {
    updatePayload.failed_at = now;
  }
  if (nextStatus === 'failed' && updatePayload.failure_reason === undefined) {
    updatePayload.failure_reason = attempt.failure_reason ?? 'Feasibility attempt failed.';
  }

  if (nextStatus === attempt.status && Object.keys(updatePayload).length <= 2) {
    return { attempt, unavailable: false, error: null };
  }

  try {
    const { data, error } = await supabase
      .from('feasibility_attempts')
      .update(updatePayload)
      .eq('id', attempt.id)
      .eq('status', attempt.status)
      .select('*')
      .single();
    if (error) {
      if (isMissingAttemptTableError(error)) {
        return { attempt, unavailable: true, error: null };
      }
      return {
        attempt,
        unavailable: false,
        error: errorMessage(error, 'Failed to update feasibility attempt.'),
        status: statusForDbError(error),
      };
    }
    const row = extractRow(data);
    if (!row) {
      return {
        attempt,
        unavailable: false,
        error: 'Feasibility attempt update returned no row (status changed concurrently).',
        status: 409,
      };
    }
    return { attempt: castAttempt(row), unavailable: false, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to update feasibility attempt.';
    if (isMissingAttemptTableError({ message })) {
      return { attempt, unavailable: true, error: null };
    }
    return { attempt, unavailable: false, error: message, status: 500 };
  }
}

export interface LinkPreliminaryParams {
  preliminaryAssessmentId: string;
  preliminaryResult?: Record<string, unknown> | null;
  provenance?: Record<string, unknown>;
}

export async function linkAttemptPreliminary(
  supabase: AttemptSupabase,
  attempt: FeasibilityAttempt,
  params: LinkPreliminaryParams
): Promise<AttemptOperationResult> {
  if (attempt.preliminary_assessment_id) {
    if (attempt.preliminary_assessment_id === params.preliminaryAssessmentId) {
      return { attempt, unavailable: false, error: null };
    }
    return {
      attempt,
      unavailable: false,
      error: 'A preliminary assessment is already linked to this attempt and cannot be overwritten.',
      status: 409,
    };
  }
  const baseProvenance = isRecord(attempt.provenance) ? attempt.provenance : {};
  const patch: Record<string, unknown> = {
    preliminary_assessment_id: params.preliminaryAssessmentId,
    preliminary_result: params.preliminaryResult ?? null,
    provenance: {
      ...baseProvenance,
      preliminary: params.provenance ?? {
        source: 'preliminary_assessment',
        assessment_id: params.preliminaryAssessmentId,
      },
    },
  };
  return transitionAttempt(supabase, attempt, 'preliminary_ready', patch);
}

export interface ConfirmAttemptResult extends AttemptOperationResult {
  alreadySubmitted: boolean;
}

export async function confirmAttempt(
  supabase: AttemptSupabase,
  attempt: FeasibilityAttempt,
  confirmedCategory: string
): Promise<ConfirmAttemptResult> {
  const trimmed = typeof confirmedCategory === 'string' ? confirmedCategory.trim() : '';
  if (!trimmed) {
    return {
      attempt,
      unavailable: false,
      error: 'confirmed_category is required to confirm the business category.',
      status: 400,
      alreadySubmitted: false,
    };
  }
  if (attempt.status === 'submitted' || attempt.status === 'analyzing' || attempt.status === 'completed') {
    return { attempt, unavailable: false, error: null, alreadySubmitted: true };
  }
  if (attempt.status === 'failed') {
    return {
      attempt,
      unavailable: false,
      error: 'Failed feasibility attempts cannot be confirmed; create a new attempt.',
      status: 409,
      alreadySubmitted: false,
    };
  }
  if (attempt.status !== 'preliminary_ready') {
    return {
      attempt,
      unavailable: false,
      error: 'A preliminary feasibility assessment must be generated before confirmation.',
      status: 409,
      alreadySubmitted: false,
    };
  }
  if (!attempt.preliminary_assessment_id) {
    return {
      attempt,
      unavailable: false,
      error: 'No preliminary assessment is linked to this attempt.',
      status: 409,
      alreadySubmitted: false,
    };
  }
  if (!isCategoryConfirmationMatch(attempt.category, trimmed)) {
    return {
      attempt,
      unavailable: false,
      error: 'Confirmed business category does not match the attempt category.',
      status: 400,
      alreadySubmitted: false,
    };
  }

  if (typeof supabase.rpc === 'function') {
    try {
      const rpcResult = await supabase.rpc('confirm_feasibility_attempt', {
        p_attempt_id: attempt.id,
        p_confirmed_category: trimmed,
      });
      if (!rpcResult.error) {
        const row = extractRow(rpcResult.data);
        if (row?.id) {
          return {
            attempt: castAttempt(row),
            unavailable: false,
            error: null,
            alreadySubmitted: false,
          };
        }
      } else {
        if (isMissingAttemptTableError(rpcResult.error)) {
          return { attempt, unavailable: true, error: null, alreadySubmitted: false };
        }
        if (!isMissingAttemptRpcError(rpcResult.error)) {
          return {
            attempt,
            unavailable: false,
            error: errorMessage(rpcResult.error, 'Failed to confirm feasibility attempt.'),
            status: statusForDbError(rpcResult.error),
            alreadySubmitted: false,
          };
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to confirm feasibility attempt.';
      if (isMissingAttemptTableError({ message })) {
        return { attempt, unavailable: true, error: null, alreadySubmitted: false };
      }
      if (!isMissingAttemptRpcError({ message })) {
        return { attempt, unavailable: false, error: message, status: 500, alreadySubmitted: false };
      }
    }
  }

  const now = new Date().toISOString();
  const fallback = await transitionAttempt(supabase, attempt, 'submitted', {
    confirmed_category: trimmed,
    confirmed_at: now,
    submitted_at: now,
  });
  return { ...fallback, alreadySubmitted: false };
}

export interface AttemptCollectionSyncInput {
  status: 'submitted' | 'analyzing' | 'failed' | 'completed';
  aggregation_run_id?: string | null;
  aggregation_snapshot_id?: string | null;
  freshness?: Record<string, unknown> | null;
  missing_data?: unknown[] | null;
  provenance?: Record<string, unknown> | null;
  failure_reason?: string | null;
}

export async function syncAttemptAfterCollection(
  supabase: AttemptSupabase,
  attemptId: string,
  outcome: AttemptCollectionSyncInput
): Promise<AttemptOperationResult> {
  const fetched = await getAttemptById(supabase, attemptId);
  if (fetched.unavailable || fetched.error || !fetched.attempt) return fetched;
  const attempt = fetched.attempt;
  if (attempt.status === 'failed') {
    return { attempt, unavailable: false, error: null };
  }
  if (attempt.status === 'completed') {
    return {
      attempt,
      unavailable: false,
      error: 'Completed feasibility attempts are immutable; create a new attempt.',
      status: 409,
    };
  }

  const patch: Record<string, unknown> = {};
  if (outcome.aggregation_run_id) {
    if (!attempt.aggregation_run_id) {
      patch.aggregation_run_id = outcome.aggregation_run_id;
    } else if (attempt.aggregation_run_id !== outcome.aggregation_run_id) {
      return {
        attempt,
        unavailable: false,
        error: 'Attempt is already linked to a different aggregation run.',
        status: 409,
      };
    }
  }
  if (outcome.aggregation_snapshot_id) {
    if (!attempt.aggregation_snapshot_id) {
      patch.aggregation_snapshot_id = outcome.aggregation_snapshot_id;
    } else if (attempt.aggregation_snapshot_id !== outcome.aggregation_snapshot_id) {
      return {
        attempt,
        unavailable: false,
        error: 'Attempt is already linked to a different aggregation snapshot.',
        status: 409,
      };
    }
  }

  const baseFreshness = isRecord(attempt.freshness) ? attempt.freshness : {};
  if (isRecord(outcome.freshness)) {
    patch.freshness = { ...baseFreshness, ...outcome.freshness };
  }
  if (Array.isArray(outcome.missing_data)) {
    patch.missing_data = outcome.missing_data;
  }
  if (isRecord(outcome.provenance)) {
    const baseProvenance = isRecord(attempt.provenance) ? attempt.provenance : {};
    patch.provenance = { ...baseProvenance, ...outcome.provenance };
  }
  if (outcome.failure_reason && !attempt.failure_reason) {
    patch.failure_reason = outcome.failure_reason;
  }

  const targetStatus: AttemptStatus =
    outcome.status === 'failed'
      ? 'failed'
      : attempt.status === 'submitted'
        ? 'analyzing'
        : attempt.status;
  return transitionAttempt(supabase, attempt, targetStatus, patch);
}

export interface AttemptProcessingSyncParams {
  processingRunId: string;
  provenance?: Record<string, unknown> | null;
}

export async function syncAttemptAfterProcessing(
  supabase: AttemptSupabase,
  attemptId: string,
  params: AttemptProcessingSyncParams
): Promise<AttemptOperationResult> {
  const fetched = await getAttemptById(supabase, attemptId);
  if (fetched.unavailable || fetched.error || !fetched.attempt) return fetched;
  const attempt = fetched.attempt;
  if (attempt.status === 'failed') {
    return {
      attempt,
      unavailable: false,
      error: 'Failed feasibility attempts are immutable; create a new attempt.',
      status: 409,
    };
  }
  if (attempt.status === 'completed') {
    return {
      attempt,
      unavailable: false,
      error: 'Completed feasibility attempts are immutable; create a new attempt.',
      status: 409,
    };
  }
  if (attempt.status !== 'submitted' && attempt.status !== 'analyzing') {
    return {
      attempt,
      unavailable: false,
      error: 'Feasibility attempt must be confirmed and submitted before feature processing.',
      status: 409,
    };
  }
  if (attempt.processing_run_id && attempt.processing_run_id !== params.processingRunId) {
    return {
      attempt,
      unavailable: false,
      error: 'Attempt is already linked to a different processing run.',
      status: 409,
    };
  }

  const baseProvenance = isRecord(attempt.provenance) ? attempt.provenance : {};
  const patch: Record<string, unknown> = {
    provenance: {
      ...baseProvenance,
      processing: params.provenance ?? {
        source: 'feature_processing',
        processing_run_id: params.processingRunId,
      },
    },
  };
  if (!attempt.processing_run_id) {
    patch.processing_run_id = params.processingRunId;
  }
  return transitionAttempt(supabase, attempt, 'analyzing', patch);
}

export async function syncAttemptAfterFeasibility(
  supabase: AttemptSupabase,
  attemptId: string,
  report: Record<string, unknown>
): Promise<AttemptOperationResult> {
  const fetched = await getAttemptById(supabase, attemptId);
  if (fetched.unavailable || fetched.error || !fetched.attempt) return fetched;
  const attempt = fetched.attempt;
  if (attempt.status === 'failed') {
    return {
      attempt,
      unavailable: false,
      error: 'Failed feasibility attempts are immutable; create a new attempt.',
      status: 409,
    };
  }

  const reportId = asString(report.id);
  if (!reportId) {
    return {
      attempt,
      unavailable: false,
      error: 'Feasibility report row is missing an id.',
      status: 500,
    };
  }
  if (attempt.feasibility_report_id && attempt.feasibility_report_id !== reportId) {
    return {
      attempt,
      unavailable: false,
      error: 'Attempt is already linked to a different detailed feasibility report.',
      status: 409,
    };
  }
  if (attempt.status === 'completed') {
    if (attempt.feasibility_report_id === reportId) {
      return { attempt, unavailable: false, error: null };
    }
    return {
      attempt,
      unavailable: false,
      error: 'Completed feasibility attempts are immutable; create a new attempt.',
      status: 409,
    };
  }

  const reportProcessingRunId = report.processing_run_id != null ? String(report.processing_run_id) : null;
  if (
    attempt.processing_run_id &&
    reportProcessingRunId &&
    attempt.processing_run_id !== reportProcessingRunId
  ) {
    return {
      attempt,
      unavailable: false,
      error: 'Feasibility report was produced by a different processing run than the attempt.',
      status: 409,
    };
  }

  const meta = isRecord(report.report_metadata) ? report.report_metadata : {};
  const explanations = isRecord(report.explanations) ? report.explanations : {};
  const trainingProvenance = isRecord(report.training_provenance)
    ? report.training_provenance
    : {};
  const aggregationRunId =
    (report.aggregation_run_id != null ? String(report.aggregation_run_id) : null) ??
    attempt.aggregation_run_id ??
    null;
  const aggregationSnapshotId =
    (report.aggregation_snapshot_id != null ? String(report.aggregation_snapshot_id) : null) ??
    attempt.aggregation_snapshot_id ??
    null;
  const reportVersion = asFiniteNumber(report.report_version);
  const missingDrivers = Array.isArray(explanations.missing_drivers)
    ? explanations.missing_drivers
    : [];

  const detailedResult: Record<string, unknown> = {
    feasibility_report_id: reportId,
    id: reportId,
    project_id: report.project_id ?? attempt.project_id,
    processing_run_id: report.processing_run_id ?? attempt.processing_run_id ?? null,
    aggregation_run_id: aggregationRunId,
    aggregation_snapshot_id: aggregationSnapshotId,
    score_value: report.score_value ?? null,
    classification: report.classification ?? null,
    scoring_mode: report.scoring_mode ?? null,
    risk_level: report.risk_level ?? null,
    model_version: report.model_version ?? null,
    threshold_version: report.threshold_version ?? null,
    report_version: reportVersion,
    status: report.status ?? null,
    disclaimer: report.disclaimer ?? null,
    missing_drivers: missingDrivers,
    report_metadata: meta,
    generated_at: asString(meta.generated_at) || new Date().toISOString(),
  };

  const baseRefs = isRecord(attempt.report_version_refs) ? attempt.report_version_refs : {};
  const reportVersionRefs: Record<string, unknown> = {
    ...baseRefs,
    preliminary_assessment_id: attempt.preliminary_assessment_id,
    aggregation_run_id: aggregationRunId,
    aggregation_snapshot_id: aggregationSnapshotId,
    processing_run_id: report.processing_run_id ?? attempt.processing_run_id ?? null,
    feasibility_report_id: reportId,
    report_version: reportVersion ?? attempt.report_version ?? null,
  };

  const baseRisks = isRecord(attempt.risks_and_recommendations)
    ? attempt.risks_and_recommendations
    : {};
  const risksAndRecommendations: Record<string, unknown> = {
    ...baseRisks,
    risk_level: report.risk_level ?? null,
    scoring_mode: report.scoring_mode ?? null,
    missing_drivers: missingDrivers,
    disclaimer: report.disclaimer ?? null,
  };

  const baseProvenance = isRecord(attempt.provenance) ? attempt.provenance : {};
  const provenance: Record<string, unknown> = {
    ...baseProvenance,
    feasibility: {
      scoring_mode: report.scoring_mode ?? null,
      model_version: report.model_version ?? null,
      threshold_version: report.threshold_version ?? null,
      label_approval_status:
        trainingProvenance.label_approval_status ?? explanations.label_approval_status ?? null,
      oi_id: trainingProvenance.oi_id ?? explanations.oi_id ?? null,
      source_feasibility_run_id: reportId,
    },
  };

  const freshness: Record<string, unknown> = {
    ...(isRecord(attempt.freshness) ? attempt.freshness : {}),
  };
  for (const key of [
    'snapshot_scope_key',
    'snapshot_validation_status',
    'snapshot_activated_at',
    'snapshot_expires_at',
  ]) {
    if (meta[key] !== undefined) freshness[key] = meta[key];
  }
  if (isRecord(meta.snapshot_freshness_summary)) {
    freshness.snapshot_freshness_summary = meta.snapshot_freshness_summary;
  }
  if (typeof meta.has_stale_data === 'boolean') {
    freshness.has_stale_data = meta.has_stale_data;
  }

  const patch: Record<string, unknown> = {
    feasibility_report_id: reportId,
    detailed_result: detailedResult,
    report_version_refs: reportVersionRefs,
    risks_and_recommendations: risksAndRecommendations,
    provenance,
    freshness,
  };
  if (reportVersion !== null) patch.report_version = Math.floor(reportVersion);
  if (Array.isArray(meta.snapshot_missing_data)) {
    patch.missing_data = meta.snapshot_missing_data;
  }
  if (!attempt.processing_run_id && report.processing_run_id) {
    patch.processing_run_id = String(report.processing_run_id);
  }
  if (!attempt.aggregation_run_id && aggregationRunId) {
    patch.aggregation_run_id = aggregationRunId;
  }
  if (!attempt.aggregation_snapshot_id && aggregationSnapshotId) {
    patch.aggregation_snapshot_id = aggregationSnapshotId;
  }

  return transitionAttempt(supabase, attempt, 'completed', patch);
}

export interface AttemptAdvisorySyncInput {
  id: string;
  advisory_version?: string | null;
  metadata?: Record<string, unknown> | null;
  insights?: Record<string, unknown> | null;
  location_recommendations?: unknown;
}

export async function syncAttemptAfterAdvisory(
  supabase: AttemptSupabase,
  attemptId: string,
  advisory: AttemptAdvisorySyncInput
): Promise<AttemptOperationResult> {
  const fetched = await getAttemptById(supabase, attemptId);
  if (fetched.unavailable || fetched.error || !fetched.attempt) return fetched;
  const attempt = fetched.attempt;
  const advisoryId = asString(advisory.id);
  if (!advisoryId) {
    return {
      attempt,
      unavailable: false,
      error: 'Advisory report row is missing an id.',
      status: 500,
    };
  }
  if (attempt.status === 'failed') {
    return {
      attempt,
      unavailable: false,
      error: 'Failed feasibility attempts are immutable; create a new attempt.',
      status: 409,
    };
  }
  if (attempt.advisory_report_id) {
    if (attempt.advisory_report_id === advisoryId) {
      return { attempt, unavailable: false, error: null };
    }
    return {
      attempt,
      unavailable: false,
      error: 'Attempt is already linked to a different advisory report.',
      status: 409,
    };
  }
  if (
    attempt.status !== 'completed' &&
    attempt.status !== 'analyzing' &&
    attempt.status !== 'submitted'
  ) {
    return {
      attempt,
      unavailable: false,
      error: 'Advisory can only be attached after detailed feasibility analysis has started.',
      status: 409,
    };
  }

  const baseRefs = isRecord(attempt.report_version_refs) ? attempt.report_version_refs : {};
  const reportVersionRefs: Record<string, unknown> = {
    ...baseRefs,
    advisory_report_id: advisoryId,
    advisory_version: advisory.advisory_version ?? null,
    feasibility_report_id: attempt.feasibility_report_id,
    report_version: attempt.report_version,
  };

  const baseRisks = isRecord(attempt.risks_and_recommendations)
    ? attempt.risks_and_recommendations
    : {};
  const insights = isRecord(advisory.insights) ? advisory.insights : {};
  const metadata = isRecord(advisory.metadata) ? advisory.metadata : {};
  const risksAndRecommendations: Record<string, unknown> = {
    ...baseRisks,
    advisory: {
      risks: Array.isArray(insights.risks) ? insights.risks : [],
      recommendations: Array.isArray(insights.immediate_actions) ? insights.immediate_actions : [],
      strengths: Array.isArray(insights.strengths) ? insights.strengths : [],
      location_recommendations: advisory.location_recommendations ?? null,
      risk_engine: metadata.risk_engine ?? null,
      action_matrix: metadata.action_matrix ?? null,
      advisory_version: advisory.advisory_version ?? null,
    },
  };

  const baseProvenance = isRecord(attempt.provenance) ? attempt.provenance : {};
  const provenance: Record<string, unknown> = {
    ...baseProvenance,
    advisory: {
      advisory_version: advisory.advisory_version ?? null,
      ai_provider: metadata.ai_provider ?? null,
      ai_fallback: metadata.ai_fallback ?? null,
      generated_from_mode: metadata.generated_from_mode ?? null,
      source_feasibility_run_id: metadata.source_feasibility_run_id ?? attempt.feasibility_report_id ?? null,
    },
  };

  const targetStatus: AttemptStatus =
    attempt.status === 'completed' ? 'completed' : 'completed';
  return transitionAttempt(supabase, attempt, targetStatus, {
    advisory_report_id: advisoryId,
    report_version_refs: reportVersionRefs,
    risks_and_recommendations: risksAndRecommendations,
    provenance,
  });
}

export async function markAttemptFailed(
  supabase: AttemptSupabase,
  attemptId: string,
  failureReason: string
): Promise<AttemptOperationResult> {
  const fetched = await getAttemptById(supabase, attemptId);
  if (fetched.unavailable || fetched.error || !fetched.attempt) return fetched;
  const attempt = fetched.attempt;
  if (attempt.status === 'failed') {
    return { attempt, unavailable: false, error: null };
  }
  if (attempt.status === 'completed') {
    return {
      attempt,
      unavailable: false,
      error: 'Completed feasibility attempts are immutable; create a new attempt.',
      status: 409,
    };
  }
  return transitionAttempt(supabase, attempt, 'failed', {
    failure_reason: failureReason.trim() || 'Feasibility attempt failed.',
  });
}

export async function ensureAttemptForProject(
  supabase: AttemptSupabase,
  projectId: string,
  project: Record<string, unknown>,
  preliminary?: { assessmentId: string; result: Record<string, unknown> }
): Promise<AttemptOperationResult & { created: boolean }> {
  const listed = await listAttempts(supabase, projectId);
  if (listed.unavailable) {
    return { attempt: null, unavailable: true, error: null, created: false };
  }
  if (listed.error) {
    return {
      attempt: null,
      unavailable: false,
      error: listed.error,
      status: 500,
      created: false,
    };
  }
  if (listed.attempts.length > 0) {
    const latest = [...listed.attempts].sort(
      (a, b) => Number(b.attempt_number) - Number(a.attempt_number)
    )[0];
    return { attempt: latest, unavailable: false, error: null, created: false };
  }
  const created = await createAttempt(supabase, projectId, project);
  if (!created.attempt) {
    return { ...created, created: false };
  }
  if (preliminary) {
    const linked = await linkAttemptPreliminary(supabase, created.attempt, {
      preliminaryAssessmentId: preliminary.assessmentId,
      preliminaryResult: preliminary.result,
      provenance: { source: 'preliminary_assessment', assessment_id: preliminary.assessmentId },
    });
    return { ...linked, created: true };
  }
  return { ...created, created: true };
}

export async function resolveLatestAttemptForPipeline(
  supabase: AttemptSupabase,
  projectId: string,
  statuses: AttemptStatus[] = ['submitted', 'analyzing']
): Promise<FeasibilityAttempt | null> {
  const listed = await listAttempts(supabase, projectId);
  if (listed.unavailable || listed.error) return null;
  const allowed = new Set<string>(statuses);
  const sorted = [...listed.attempts].sort(
    (a, b) => Number(b.attempt_number) - Number(a.attempt_number)
  );
  return sorted.find((attempt) => allowed.has(attempt.status)) ?? null;
}

export interface AttemptComparisonOutcome {
  comparison: AttemptComparison | null;
  unavailable: boolean;
  error: string | null;
  status?: number;
}

export async function compareAttempts(
  supabase: AttemptSupabase,
  projectId: string,
  attemptIds: string[]
): Promise<AttemptComparisonOutcome> {
  const uniqueIds = Array.from(new Set(attemptIds.map((id) => id.trim()).filter(Boolean)));
  if (uniqueIds.length < 2 || uniqueIds.length > 5) {
    return {
      comparison: null,
      unavailable: false,
      error: 'Select between 2 and 5 attempts to compare.',
      status: 400,
    };
  }
  const listed = await listAttempts(supabase, projectId);
  if (listed.unavailable) {
    return { comparison: null, unavailable: true, error: null };
  }
  if (listed.error) {
    return { comparison: null, unavailable: false, error: listed.error, status: 500 };
  }
  const byId = new Map(listed.attempts.map((attempt) => [String(attempt.id), attempt]));
  const missing = uniqueIds.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    return {
      comparison: null,
      unavailable: false,
      error: 'One or more selected attempts were not found for this project.',
      status: 404,
    };
  }
  const selected = uniqueIds.map((id) => byId.get(id) as FeasibilityAttempt);
  return {
    comparison: buildAttemptComparison(selected),
    unavailable: false,
    error: null,
  };
}

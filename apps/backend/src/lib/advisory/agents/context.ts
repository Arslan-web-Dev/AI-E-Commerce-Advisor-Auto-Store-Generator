/**
 * Builds and validates the single shared context handed to every specialist
 * advisory agent. Nothing here is imputed: a value is either present in the
 * stored record, explicitly marked unavailable by the user (null), or null.
 */
import { FINANCIAL_INPUT_KEYS } from '@/lib/finance/financial-inputs';
import { resolveCategory } from '@/lib/categories/registry';
import type { RiskEvaluation } from '../risk-engine';
import type { ActionItem } from '../action-matrix';
import {
  AGENT_CONTEXT_VERSION,
  type AdvisoryAgentContext,
  type AdvisoryAgentFeaturesContext,
  type AdvisoryAgentProjectContext,
} from './types';

function asString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export interface BuildAdvisoryAgentContextInput {
  project: Record<string, unknown>;
  feasibility: Record<string, unknown>;
  features: Record<string, unknown> | null;
  riskEvaluation: RiskEvaluation | null;
  actionMatrix: ActionItem[];
  budget: {
    total: number | null;
    currency: string;
    allocations: Record<string, number> | null;
  };
  processingRunId?: string | null;
  ownerId?: string | null;
}

const FEATURE_NUMBER_FIELDS = [
  'competitors_count',
  'competitor_density_per_km2',
  'avg_competitor_rating',
  'category_saturation',
  'saturation_index',
  'avg_demand_index',
  'demand_score',
  'trend_slope_score',
  'budget_ratio',
  'rent_to_budget_ratio',
  'rent_per_sqft',
  'estimated_monthly_rent',
  'population',
  'internet_penetration_pct',
  'ecommerce_growth_rate_pct',
  'total_estimated_setup_cost',
  'total_estimated_monthly_cost',
  'total_estimated_annual_cost',
  'user_budget',
] as const;

export function extractFeatureContext(
  raw: Record<string, unknown> | null | undefined,
): AdvisoryAgentFeaturesContext | null {
  if (!raw) return null;
  const features: Record<string, unknown> = {};
  for (const field of FEATURE_NUMBER_FIELDS) {
    features[field] = asFiniteNumber(raw[field]);
  }
  features.trend_slope = asString(raw.trend_slope);
  features.currency = asString(raw.currency);
  features.feature_version = asString(raw.feature_version);
  return features as unknown as AdvisoryAgentFeaturesContext;
}

export function extractProjectFinancialInputs(
  metadata: unknown,
): { values: Record<string, number | null>; provided: string[]; unavailable: string[] } {
  const metadataRecord = asRecord(metadata);
  const raw = metadataRecord ? asRecord(metadataRecord.financial_inputs) : null;
  const values: Record<string, number | null> = {};
  const provided: string[] = [];
  const unavailable: string[] = [];
  if (!raw) return { values, provided, unavailable };
  for (const key of FINANCIAL_INPUT_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
    const entry = raw[key];
    if (entry === null || entry === '') {
      values[key] = null;
      unavailable.push(key);
      continue;
    }
    const numeric = asFiniteNumber(entry);
    if (numeric !== null) {
      values[key] = numeric;
      provided.push(key);
    }
  }
  return { values, provided, unavailable };
}

function buildProjectContext(raw: Record<string, unknown>): AdvisoryAgentProjectContext {
  return {
    id: asString(raw.id) ?? '',
    title: asString(raw.title),
    category: asString(raw.category),
    custom_category: asString(raw.custom_category),
    target_location: asString(raw.target_location),
    city: asString(raw.city),
    district: asString(raw.district),
    region: asString(raw.region),
    budget_amount: asFiniteNumber(raw.budget_amount),
    budget_currency: asString(raw.budget_currency),
    business_model: asString(raw.business_model),
    business_scale: asString(raw.business_scale),
  };
}

export function buildAdvisoryAgentContext(
  input: BuildAdvisoryAgentContextInput,
): AdvisoryAgentContext {
  const project = buildProjectContext(input.project);
  const feasibilityRecord = asRecord(input.feasibility) ?? {};
  const features = extractFeatureContext(input.features);
  const financial = extractProjectFinancialInputs(input.project.metadata);
  const actionMatrix = Array.isArray(input.actionMatrix) ? input.actionMatrix : [];
  const riskEvaluation = input.riskEvaluation ?? null;

  return {
    context_version: AGENT_CONTEXT_VERSION,
    owner_id: asString(input.ownerId),
    project,
    feasibility: {
      run_id: asString(feasibilityRecord.id) ?? asString(feasibilityRecord.run_id) ?? '',
      score_value: asFiniteNumber(feasibilityRecord.score_value),
      classification: asString(feasibilityRecord.classification),
      scoring_mode: asString(feasibilityRecord.scoring_mode),
      risk_level: asString(feasibilityRecord.risk_level),
    },
    processing_run_id: asString(input.processingRunId),
    features,
    financial_inputs: financial.values,
    financial_inputs_provided: financial.provided,
    financial_inputs_unavailable: financial.unavailable,
    risk_evaluation: riskEvaluation,
    action_matrix: actionMatrix,
    budget: {
      total: asFiniteNumber(input.budget.total),
      currency: asString(input.budget.currency) ?? 'PKR',
      allocations: asRecord(input.budget.allocations)
        ? (input.budget.allocations as Record<string, number>)
        : null,
    },
    readiness: {
      has_features: features !== null,
      has_financial_inputs: financial.provided.length > 0,
      has_risk_evaluation: riskEvaluation !== null,
      has_action_matrix: actionMatrix.length > 0,
    },
  };
}

export function validateAdvisoryAgentContext(raw: unknown): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const record = asRecord(raw);
  if (!record) return { valid: false, errors: ['Agent context must be an object.'] };

  if (asString(record.context_version) === null) errors.push('context_version is required.');

  const project = asRecord(record.project);
  if (!project || asString(project.id) === null) {
    errors.push('Validated project identity (project.id) is required.');
  }

  const feasibility = asRecord(record.feasibility);
  if (!feasibility || asString(feasibility.run_id) === null) {
    errors.push('Validated feasibility run reference (feasibility.run_id) is required.');
  }

  if (record.features !== null && !asRecord(record.features)) {
    errors.push('features must be an object or null.');
  }
  if (asRecord(record.financial_inputs) === null) {
    errors.push('financial_inputs must be an object.');
  }
  if (record.risk_evaluation !== null && !asRecord(record.risk_evaluation)) {
    errors.push('risk_evaluation must be an object or null.');
  }
  if (!Array.isArray(record.action_matrix)) {
    errors.push('action_matrix must be an array.');
  }
  if (asRecord(record.readiness) === null) {
    errors.push('readiness flags are required.');
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Resolves a display category id (registry id when known) so the financial
 * analyst reuses the authoritative engine's category input profile.
 */
export function resolveContextCategoryReference(context: AdvisoryAgentContext): string | null {
  const candidates = [context.project.category, context.project.custom_category].filter(
    (value): value is string => typeof value === 'string' && value.trim() !== '',
  );
  for (const candidate of candidates) {
    const resolved = resolveCategory(candidate);
    if (resolved) return resolved.category.category_id;
  }
  return candidates[0] ?? null;
}

/**
 * Preliminary feasibility assessment (Phase B1 / BR-04).
 *
 * Deterministic, evidence-honest first stage that runs BEFORE any market data
 * aggregation. It reuses the authoritative financial engine (no duplicated
 * financial calculations) and explicitly separates:
 *   - verified available information (user-provided and server-validated)
 *   - missing information
 *   - user-provided assumptions
 *   - deterministic financial estimates
 *   - preliminary risks
 *   - limitations
 *   - recommendations
 *
 * No market data, competitor data, demand signals, or ML outputs are invented
 * or implied at this stage.
 */
import { calculateFinancialFeasibility } from '@/lib/finance/engine';
import { FINANCIAL_ENGINE_VERSION } from '@/lib/finance/types';
import type {
  FinanceMetric,
  FinancialCalculationResult,
  FinancialInputContract,
  RiskIndicator,
} from '@/lib/finance/types';
import {
  CATEGORY_REGISTRY_VERSION,
  resolveCategory,
} from '@/lib/categories/registry';
import { PAKISTAN_BOUNDS } from '@/lib/geo/pakistan-geography';

export const PRELIMINARY_ASSESSMENT_VERSION = 'preliminary-v1' as const;
export const PRELIMINARY_SCORE_KIND = 'preliminary_input_readiness' as const;
export const PRELIMINARY_LABEL = 'PRELIMINARY' as const;
export const PRELIMINARY_SCORE_METHOD =
  'preliminary_readiness_v1: 20 category registry resolution + 20 location completeness ' +
  '(target_location, city, Pakistan coordinates, radius 5-15 km) + 20 budget declared within limit ' +
  '+ 40 deterministic financial input availability (share of financial-engine metrics with an ' +
  'available status). This is an INPUT READINESS indicator only, not a market-validated feasibility score.';

export const PRELIMINARY_LIMITATIONS: string[] = [
  'PRELIMINARY ONLY: no Smart Data Aggregation (competitors, rent, demand trends, cost benchmarks) has been performed yet.',
  'No market-validated feasibility score, demand forecast, or ML prediction is produced at this stage.',
  'Deterministic financial metrics rely solely on user-supplied inputs; missing itemized costs, sales, and COGS are never imputed.',
  'The preliminary score measures completeness of validated inputs (input readiness), not business viability or profit potential.',
  'Experimental ML models are not used at any point in the preliminary stage; model governance restrictions remain intact.',
];

const FINANCIAL_INPUT_FIELDS = [
  'security_advance_pkr',
  'fitout_setup_pkr',
  'equipment_setup_pkr',
  'opening_inventory_pkr',
  'licensing_registration_pkr',
  'working_capital_pkr',
  'monthly_rent_pkr',
  'monthly_payroll_pkr',
  'monthly_utilities_pkr',
  'monthly_other_opex_pkr',
  'monthly_sales_pkr',
  'monthly_cogs_pkr',
  'staff_count',
  'business_area_sqft',
] as const;

export interface PreliminaryProjectInput {
  id?: string | null;
  title?: string | null;
  category?: string | null;
  custom_category?: string | null;
  target_location?: string | null;
  city?: string | null;
  district?: string | null;
  region?: string | null;
  country?: string | null;
  lat?: number | string | null;
  lng?: number | string | null;
  radius_km?: number | string | null;
  budget_amount?: number | string | null;
  budget_currency?: string | null;
  budget_pkr?: number | string | null;
  business_scale?: string | null;
  business_model?: string | null;
  storefront_footprint?: string | null;
  product_description?: string | null;
  product_types?: string[] | null;
  metadata?: Record<string, unknown> | null;
}

export interface PreliminaryScoreBreakdown {
  category_resolved: number;
  location_complete: number;
  budget_declared: number;
  financial_input_availability: number;
}

export interface PreliminaryAssessmentResult {
  stage: 'preliminary';
  label: typeof PRELIMINARY_LABEL;
  assessment_version: typeof PRELIMINARY_ASSESSMENT_VERSION;
  engine_version: string;
  category_registry_version: string;
  score: number;
  score_kind: typeof PRELIMINARY_SCORE_KIND;
  score_method: string;
  score_breakdown: PreliminaryScoreBreakdown;
  readiness_band: 'insufficient_inputs' | 'partial_inputs' | 'inputs_ready_for_detailed_analysis';
  category_id: string | null;
  category_name: string | null;
  verified_information: string[];
  missing_information: string[];
  user_assumptions: string[];
  deterministic_estimates: {
    currency: 'PKR';
    engine_version: string;
    calculation_status: FinancialCalculationResult['calculation_status'];
    metrics: Record<string, FinanceMetric>;
    missing_inputs: string[];
    invalid_inputs: string[];
  };
  preliminary_risks: RiskIndicator[];
  limitations: string[];
  recommendations: string[];
  financial_result: FinancialCalculationResult;
  provenance: {
    assessment_version: string;
    engine_version: string;
    category_registry_version: string;
    stage: 'preliminary';
    market_data_used: false;
    ml_used: false;
    input_origin: 'user_declared_project_inputs';
    generated_from: 'projects';
  };
}

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function round2(value: number): number {
  return Math.floor(value * 100 + 0.5) / 100;
}

/**
 * Extract only explicitly supplied, numeric financial inputs from project
 * metadata (if any). Nothing is defaulted or imputed.
 */
export function extractFinancialInputs(
  metadata: Record<string, unknown> | null | undefined
): Partial<FinancialInputContract> {
  const source =
    metadata && typeof metadata.financial_inputs === 'object' && metadata.financial_inputs !== null
      ? (metadata.financial_inputs as Record<string, unknown>)
      : null;
  const extracted: Record<string, number> = {};
  if (!source) return extracted;
  for (const field of FINANCIAL_INPUT_FIELDS) {
    const value = asFiniteNumber(source[field]);
    if (value !== null) extracted[field] = value;
  }
  return extracted;
}

function resolveBudgetPkr(project: PreliminaryProjectInput): number | null {
  const stored = asFiniteNumber(project.budget_pkr);
  if (stored !== null && stored > 0) return stored;
  const amount = asFiniteNumber(project.budget_amount);
  if (amount !== null && amount > 0 && (project.budget_currency ?? 'PKR') === 'PKR') {
    return amount;
  }
  return null;
}

function locationChecks(project: PreliminaryProjectInput): {
  targetLocation: boolean;
  city: boolean;
  coordinates: boolean;
  radius: boolean;
  all: boolean;
} {
  const targetLocation = typeof project.target_location === 'string' && project.target_location.trim() !== '';
  const city = typeof project.city === 'string' && project.city.trim() !== '';
  const lat = asFiniteNumber(project.lat);
  const lng = asFiniteNumber(project.lng);
  const coordinates =
    lat !== null &&
    lng !== null &&
    lat >= PAKISTAN_BOUNDS.minLat &&
    lat <= PAKISTAN_BOUNDS.maxLat &&
    lng >= PAKISTAN_BOUNDS.minLng &&
    lng <= PAKISTAN_BOUNDS.maxLng;
  const radiusValue = asFiniteNumber(project.radius_km);
  const radius = radiusValue !== null && radiusValue >= 5 && radiusValue <= 15;
  return {
    targetLocation,
    city,
    coordinates,
    radius,
    all: targetLocation && city && coordinates && radius,
  };
}

function isAvailableMetric(metric: FinanceMetric): boolean {
  return metric.status === 'calculated' || metric.status === 'not_applicable_positive_or_zero_cashflow';
}

export function buildPreliminaryAssessment(
  project: PreliminaryProjectInput
): PreliminaryAssessmentResult {
  const categoryInput = (project.category ?? '').trim();
  const resolution = categoryInput ? resolveCategory(categoryInput) : null;
  const extras = extractFinancialInputs(project.metadata);
  const financialInput: FinancialInputContract = {
    business_category: categoryInput || null,
    category_id: resolution?.category.category_id ?? null,
    locality: project.target_location ?? null,
    district: project.district ?? null,
    ...extras,
    // Honest provenance: these are user-declared, unverified inputs.
    input_source: 'user_supplied',
    evidence_class: 'user_declared',
    verification_status: 'unverified',
    estimate_status: 'projected',
  };

  const financial = calculateFinancialFeasibility(financialInput);
  const checks = locationChecks(project);
  const budgetPkr = resolveBudgetPkr(project);
  const budgetValid = budgetPkr !== null && budgetPkr >= 10_000 && budgetPkr <= 50_000_000;

  // ---- deterministic input-readiness score (explicit, transparent) ----------
  const categoryComponent = resolution ? 20 : 0;
  const locationComponent =
    (checks.targetLocation ? 5 : 0) +
    (checks.city ? 5 : 0) +
    (checks.coordinates ? 5 : 0) +
    (checks.radius ? 5 : 0);
  const budgetComponent = budgetValid ? 20 : 0;
  const metrics: FinanceMetric[] = [
    financial.initial_investment_pkr,
    financial.monthly_fixed_operating_cost_pkr,
    financial.gross_profit_pkr,
    financial.gross_margin_pct,
    financial.monthly_operating_profit_pkr,
    financial.break_even_revenue_pkr,
    financial.annualized_roi_pct,
    financial.cash_runway_months,
  ];
  const availableCount = metrics.filter(isAvailableMetric).length;
  const financialComponent = round2((availableCount / metrics.length) * 40);
  const score = round2(
    Math.min(100, Math.max(0, categoryComponent + locationComponent + budgetComponent + financialComponent))
  );
  const readinessBand: PreliminaryAssessmentResult['readiness_band'] =
    score >= 80 ? 'inputs_ready_for_detailed_analysis' : score >= 40 ? 'partial_inputs' : 'insufficient_inputs';

  // ---- verified available information --------------------------------------
  const verified: string[] = [];
  if (resolution) {
    verified.push(
      `Business category resolved in the category registry (${CATEGORY_REGISTRY_VERSION}): ` +
        `${resolution.category.display_name} [${resolution.category.category_id}].`
    );
  }
  if (checks.targetLocation) verified.push(`Target locality: ${project.target_location}.`);
  if (checks.city) verified.push(`City: ${project.city}.`);
  if (project.district) verified.push(`District: ${project.district}.`);
  if (project.region) verified.push(`Region: ${project.region}.`);
  if (checks.coordinates) {
    verified.push(`Coordinates inside Pakistan bounds: ${project.lat}, ${project.lng}.`);
  }
  if (checks.radius) verified.push(`Competitor analysis radius: ${project.radius_km} km (within 5-15 km).`);
  if (budgetValid && budgetPkr !== null) {
    verified.push(
      `Declared capital budget: PKR ${Math.round(budgetPkr).toLocaleString('en-PK')} ` +
        `(user-declared, within Rs. 10,000-50,000,000; not externally verified).`
    );
  }
  if (project.business_model) verified.push(`Business model: ${project.business_model}.`);
  if (project.business_scale) verified.push(`Business scale: ${project.business_scale}.`);
  if (typeof project.product_description === 'string' && project.product_description.trim() !== '') {
    verified.push('Business description provided by the entrepreneur.');
  }
  if (Array.isArray(project.product_types) && project.product_types.length > 0) {
    verified.push(`Product types provided: ${project.product_types.length} item(s).`);
  }
  if (verified.length === 0) {
    verified.push('No validated business inputs were available on the project record.');
  }

  // ---- missing / invalid information ---------------------------------------
  const missing: string[] = [];
  if (!resolution) {
    missing.push('Business category has not been resolved against the category registry.');
  }
  if (!checks.targetLocation) missing.push('Target locality / address is missing.');
  if (!checks.city) missing.push('Target city is missing.');
  if (!checks.coordinates) missing.push('Valid Pakistan latitude/longitude coordinates are missing.');
  if (!checks.radius) missing.push('Analysis radius between 5 km and 15 km is missing.');
  if (!budgetValid) {
    missing.push('A valid capital budget between Rs. 10,000 and Rs. 50,000,000 PKR is missing.');
  }
  if (!project.product_description || project.product_description.trim() === '') {
    missing.push('Business description is not provided.');
  }
  for (const field of financial.missing_inputs) {
    missing.push(`Financial input missing: ${field}.`);
  }
  for (const field of financial.invalid_inputs) {
    missing.push(`Financial input invalid: ${field}.`);
  }
  missing.push(
    'Market evidence (competitors, rent, demand trends, cost benchmarks) has not been collected yet; ' +
      'Smart Data Aggregation starts only after explicit confirmation.'
  );

  // ---- user-provided assumptions -------------------------------------------
  const assumptions: string[] = [
    'All project inputs were supplied by the entrepreneur and are treated as user-declared, unverified assumptions.',
    ...financial.assumptions,
  ];
  if ((project.budget_currency ?? 'PKR') === 'USD' && budgetPkr !== null) {
    assumptions.push(
      `Budget was supplied in USD and normalized to PKR ${Math.round(budgetPkr).toLocaleString('en-PK')} using the platform benchmark rate.`
    );
  }

  // ---- preliminary risks (deterministic financial rules + stage disclosure) -
  const preliminaryRisks: RiskIndicator[] = [
    ...financial.risk_indicators,
    {
      id: 'market_evidence_not_collected',
      label: 'Market evidence not collected',
      status: 'unavailable',
      severity: 'info',
      threshold: null,
      threshold_unit: null,
      observed_value: null,
      message:
        'Competitor, rent, demand-trend and cost-benchmark evidence is not collected until the preliminary assessment is explicitly confirmed.',
      provisional: true,
      rule_version: PRELIMINARY_ASSESSMENT_VERSION,
    },
  ];

  // ---- recommendations ------------------------------------------------------
  const recommendations: string[] = [];
  if (!resolution) {
    recommendations.push('Select one of the registered business categories so category-specific analysis can run.');
  }
  if (!checks.all) {
    recommendations.push('Complete the target locality, city, Pakistan coordinates, and a 5-15 km analysis radius.');
  }
  if (!budgetValid) {
    recommendations.push('Provide a planned initial investment budget between Rs. 10,000 and Rs. 50,000,000 PKR.');
  }
  if (financial.missing_inputs.length > 0 || financial.invalid_inputs.length > 0) {
    recommendations.push(
      'Supply the missing or invalid itemized financial inputs (costs, sales, COGS, working capital) before relying on deterministic financial metrics.'
    );
  }
  const triggeredRisks = financial.risk_indicators.filter((risk) => risk.status === 'triggered');
  if (triggeredRisks.length > 0) {
    recommendations.push(
      `Review the triggered preliminary risk indicators before proceeding: ${triggeredRisks
        .map((risk) => risk.label)
        .join(', ')}.`
    );
  }
  recommendations.push(
    'Review this PRELIMINARY assessment, confirm the business category and inputs, and only then start category- and location-specific Smart Data Aggregation.'
  );

  return {
    stage: 'preliminary',
    label: PRELIMINARY_LABEL,
    assessment_version: PRELIMINARY_ASSESSMENT_VERSION,
    engine_version: FINANCIAL_ENGINE_VERSION,
    category_registry_version: CATEGORY_REGISTRY_VERSION,
    score,
    score_kind: PRELIMINARY_SCORE_KIND,
    score_method: PRELIMINARY_SCORE_METHOD,
    score_breakdown: {
      category_resolved: categoryComponent,
      location_complete: locationComponent,
      budget_declared: budgetComponent,
      financial_input_availability: financialComponent,
    },
    readiness_band: readinessBand,
    category_id: resolution?.category.category_id ?? null,
    category_name: resolution?.category.display_name ?? (categoryInput || null),
    verified_information: verified,
    missing_information: missing,
    user_assumptions: assumptions,
    deterministic_estimates: {
      currency: 'PKR',
      engine_version: FINANCIAL_ENGINE_VERSION,
      calculation_status: financial.calculation_status,
      metrics: {
        initial_investment_pkr: financial.initial_investment_pkr,
        monthly_fixed_operating_cost_pkr: financial.monthly_fixed_operating_cost_pkr,
        gross_profit_pkr: financial.gross_profit_pkr,
        gross_margin_pct: financial.gross_margin_pct,
        monthly_operating_profit_pkr: financial.monthly_operating_profit_pkr,
        break_even_revenue_pkr: financial.break_even_revenue_pkr,
        annualized_roi_pct: financial.annualized_roi_pct,
        cash_runway_months: financial.cash_runway_months,
      },
      missing_inputs: financial.missing_inputs,
      invalid_inputs: financial.invalid_inputs,
    },
    preliminary_risks: preliminaryRisks,
    limitations: [...PRELIMINARY_LIMITATIONS],
    recommendations,
    financial_result: financial,
    provenance: {
      assessment_version: PRELIMINARY_ASSESSMENT_VERSION,
      engine_version: FINANCIAL_ENGINE_VERSION,
      category_registry_version: CATEGORY_REGISTRY_VERSION,
      stage: 'preliminary',
      market_data_used: false,
      ml_used: false,
      input_origin: 'user_declared_project_inputs',
      generated_from: 'projects',
    },
  };
}

/** Category confirmation must match the project's category (case-insensitive). */
export function isCategoryConfirmationMatch(
  projectCategory: string | null | undefined,
  confirmedCategory: string | null | undefined
): boolean {
  if (typeof projectCategory !== 'string' || typeof confirmedCategory !== 'string') return false;
  const a = projectCategory.trim().toLowerCase();
  const b = confirmedCategory.trim().toLowerCase();
  return a !== '' && a === b;
}

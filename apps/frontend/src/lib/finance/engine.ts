/**
 * Financial Feasibility Engine v1 (deterministic, PKR).
 *
 * Pure calculation over explicit user-supplied inputs. It never invents market
 * assumptions, category medians, demand, ROI guarantees, or ML labels.
 *
 * This is the authoritative TypeScript implementation. The Python mirror in
 * `ml-service/finance/engine.py` exists for ML-service consumers and is covered
 * by cross-language parity tests.
 */
import {
  FINANCIAL_CURRENCY,
  FINANCIAL_ENGINE_VERSION,
  type CategoryResolutionInfo,
  type FinanceCalculationStatus,
  type FinanceEstimateStatus,
  type FinanceEvidenceClass,
  type FinanceInputSource,
  type FinanceMetric,
  type FinanceProvenance,
  type FinanceVerificationStatus,
  type FinanceValueStatus,
  type FinancialCalculationResult,
  type FinancialInputContract,
  type RiskIndicator,
  type RiskIndicatorStatus,
  type RiskSeverity,
} from './types';
import {
  getCategoryInputProfile,
  resolveCategory,
} from '../categories/registry';
import riskRulesJson from '../../../config/financial-risk-rules-v1.json';

type RiskRules = {
  version: string;
  status: string;
  currency: string;
  thresholds: {
    high_initial_investment_pkr: number;
    high_fixed_cost_share_of_sales_pct: number;
    low_contribution_margin_pct: number;
    insufficient_working_capital_months_of_fixed_costs: number;
  };
};

const RISK_RULES = riskRulesJson as RiskRules;

const INITIAL_INVESTMENT_FIELDS = [
  'security_advance_pkr',
  'fitout_setup_pkr',
  'equipment_setup_pkr',
  'opening_inventory_pkr',
  'licensing_registration_pkr',
  'working_capital_pkr',
] as const;

const FIXED_OPEX_FIELDS = [
  'monthly_rent_pkr',
  'monthly_payroll_pkr',
  'monthly_utilities_pkr',
  'monthly_other_opex_pkr',
] as const;

const PKR_FIELDS = [
  ...INITIAL_INVESTMENT_FIELDS,
  ...FIXED_OPEX_FIELDS,
  'monthly_sales_pkr',
  'monthly_cogs_pkr',
] as const;

type PkrField = (typeof PKR_FIELDS)[number];
type FinanceField = PkrField | 'staff_count' | 'business_area_sqft';

const ALL_FINANCE_FIELDS: readonly FinanceField[] = [
  ...PKR_FIELDS,
  'staff_count',
  'business_area_sqft',
];

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function round2(value: number): number {
  return Math.floor(value * 100 + 0.5) / 100;
}

function metric<T extends number | null>(
  label: string,
  unit: FinanceMetric['unit'],
  formula: string,
  value: T,
  status: FinanceValueStatus,
  notes: string[] = [],
): FinanceMetric<T> {
  return { value, status, unit, label, formula, notes };
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

interface CategoryContext {
  info: CategoryResolutionInfo;
  ref: string | null;
}

function resolveCategoryContext(input: FinancialInputContract): CategoryContext {
  const candidates = [input.category_id, input.business_category].filter(
    (candidate): candidate is string => typeof candidate === 'string' && candidate.trim() !== '',
  );
  for (const candidate of candidates) {
    const resolved = resolveCategory(candidate);
    if (resolved) {
      return {
        info: {
          category_id: resolved.category.category_id,
          display_name: resolved.category.display_name,
          input_profile_id: resolved.category.input_profile_id,
          resolved_from: resolved.matched_by,
        },
        ref: resolved.category.category_id,
      };
    }
  }
  return {
    info: {
      category_id: typeof input.category_id === 'string' ? input.category_id : null,
      display_name: typeof input.business_category === 'string' ? input.business_category : null,
      input_profile_id: null,
      resolved_from: null,
    },
    ref: candidates[0] ?? null,
  };
}

function normalizeProvenance(input: FinancialInputContract): FinanceProvenance {
  const notes: string[] = [];
  const source = (input.input_source ?? 'unknown') as FinanceInputSource;
  const evidence = (input.evidence_class ?? 'unknown') as FinanceEvidenceClass;
  const verification = (input.verification_status ?? 'unknown') as FinanceVerificationStatus;
  const estimate = (input.estimate_status ?? 'unknown') as FinanceEstimateStatus;
  if (!input.input_source) notes.push('input_source missing; treated as unknown.');
  if (!input.evidence_class) notes.push('evidence_class missing; treated as unknown.');
  if (!input.verification_status) notes.push('verification_status missing; treated as unknown.');
  if (!input.estimate_status) notes.push('estimate_status missing; treated as unknown.');
  return {
    input_source: source,
    evidence_class: evidence,
    verification_status: verification,
    estimate_status: estimate,
    notes,
  };
}

function indicator(
  id: string,
  label: string,
  status: RiskIndicatorStatus,
  severity: RiskSeverity,
  threshold: number | null,
  thresholdUnit: RiskIndicator['threshold_unit'],
  observed: number | null,
  message: string,
): RiskIndicator {
  return {
    id,
    label,
    status,
    severity,
    threshold,
    threshold_unit: thresholdUnit,
    observed_value: observed,
    message,
    provisional: RISK_RULES.status !== 'approved',
    rule_version: RISK_RULES.version,
  };
}

interface NumberReadResult {
  value: number | null;
  present: boolean;
  invalid: boolean;
}

function readNumber(
  field: FinanceField,
  raw: unknown,
  required: boolean,
  missing: string[],
  invalid: string[],
): NumberReadResult {
  if (raw === null || raw === undefined || raw === '') {
    if (required) missing.push(field);
    return { value: null, present: false, invalid: false };
  }
  if (!isFiniteNumber(raw)) {
    invalid.push(field);
    return { value: null, present: true, invalid: true };
  }
  if (field === 'staff_count') {
    if (!Number.isInteger(raw) || raw < 0) {
      invalid.push(field);
      return { value: null, present: true, invalid: true };
    }
    return { value: raw, present: true, invalid: false };
  }
  if (field === 'business_area_sqft') {
    if (raw <= 0) {
      invalid.push(field);
      return { value: null, present: true, invalid: true };
    }
    return { value: raw, present: true, invalid: false };
  }
  if (raw < 0) {
    invalid.push(field);
    return { value: null, present: true, invalid: true };
  }
  return { value: raw, present: true, invalid: false };
}

function sumFields(
  fields: readonly PkrField[],
  values: Partial<Record<PkrField, NumberReadResult>>,
): number {
  return fields.reduce((sum, field) => sum + ((values[field]?.value as number | null) ?? 0), 0);
}

export function calculateFinancialFeasibility(input: FinancialInputContract): FinancialCalculationResult {
  const missing: string[] = [];
  const invalid: string[] = [];
  const assumptions: string[] = [
    `Deterministic calculation only; ${FINANCIAL_ENGINE_VERSION} uses explicit inputs and no market assumptions.`,
    'No category rent/sales/margin/demand/ROI defaults are invented.',
    'monthly_operating_profit_pkr is operating profit before tax, financing, and depreciation (not net profit).',
    'annualized_roi_pct is annualized operating ROI from current monthly operating profit; it is not a guaranteed return or payback promise.',
    'cash_runway_months uses working_capital_pkr and monthly cash burn = max(monthly_fixed_operating_cost_pkr + monthly_cogs_pkr - monthly_sales_pkr, 0); profit is not confused with cash flow.',
    'gross_margin_pct is used as the contribution-margin proxy for break-even and low-contribution-margin checks because no separate variable-cost breakdown is supplied.',
    `Risk thresholds are ${RISK_RULES.status} (${RISK_RULES.version}) and do not produce a production-approved feasibility label.`,
  ];

  const categoryContext = resolveCategoryContext(input);
  const category = categoryContext.info;
  const provenance = normalizeProvenance(input);

  // Resolve the registry input profile so optional category inputs (for example
  // premises for an online store) are not reported as missing required inputs.
  const categoryRef = categoryContext.ref;
  const profile = categoryRef ? getCategoryInputProfile(categoryRef) : null;
  if (categoryRef && !profile) {
    invalid.push('business_category/category_id');
    assumptions.push(
      'Category could not be resolved to the Punjab category registry; all financial fields were treated as required.',
    );
  } else if (!categoryRef) {
    assumptions.push(
      'No category was supplied; all financial fields were treated as required and category-specific checks were skipped.',
    );
  }

  const requiredFields = new Set<string>(profile?.required_financial_inputs ?? ALL_FINANCE_FIELDS);
  const optionalFields = new Set<string>(profile?.optional_financial_inputs ?? []);
  const values: Partial<Record<PkrField, NumberReadResult>> = {};
  for (const field of PKR_FIELDS) {
    values[field] = readNumber(field, input[field], requiredFields.has(field), missing, invalid);
  }
  readNumber('staff_count', input.staff_count, requiredFields.has('staff_count'), missing, invalid);
  readNumber('business_area_sqft', input.business_area_sqft, requiredFields.has('business_area_sqft'), missing, invalid);

  const initialFieldsRequired = INITIAL_INVESTMENT_FIELDS.filter((field) => requiredFields.has(field));
  const initialFieldsOptional = INITIAL_INVESTMENT_FIELDS.filter(
    (field) => optionalFields.has(field) && values[field]?.present,
  );
  const initialFieldsOmitted = INITIAL_INVESTMENT_FIELDS.filter(
    (field) => optionalFields.has(field) && !values[field]?.present,
  );

  let initialInvestment: FinanceMetric<number | null>;
  if (initialFieldsRequired.some((field) => values[field]?.invalid) || initialFieldsOptional.some((field) => values[field]?.invalid)) {
    initialInvestment = metric(
      'Initial investment',
      'PKR',
      'sum of required initial-investment components plus any supplied category-optional components',
      null,
      'unavailable_invalid_input',
      ['One or more initial investment inputs are invalid.'],
    );
  } else if (initialFieldsRequired.some((field) => !values[field]?.present)) {
    initialInvestment = metric(
      'Initial investment',
      'PKR',
      'sum of required initial-investment components plus any supplied category-optional components',
      null,
      'unavailable_missing_input',
      ['All required initial investment components must be supplied.'],
    );
  } else {
    const total = sumFields([...initialFieldsRequired, ...initialFieldsOptional], values);
    const notes = initialFieldsOmitted.length
      ? [`Category-optional initial-investment components omitted (not imputed): ${initialFieldsOmitted.join(', ')}.`]
      : [];
    initialInvestment = metric(
      'Initial investment',
      'PKR',
      'sum of required initial-investment components plus any supplied category-optional components',
      round2(total),
      'calculated',
      notes,
    );
  }

  const fixedFieldsRequired = FIXED_OPEX_FIELDS.filter((field) => requiredFields.has(field));
  const fixedFieldsOptional = FIXED_OPEX_FIELDS.filter(
    (field) => optionalFields.has(field) && values[field]?.present,
  );
  const fixedFieldsOmitted = FIXED_OPEX_FIELDS.filter(
    (field) => optionalFields.has(field) && !values[field]?.present,
  );

  let fixedOperatingCost: FinanceMetric<number | null>;
  if (fixedFieldsRequired.some((field) => values[field]?.invalid) || fixedFieldsOptional.some((field) => values[field]?.invalid)) {
    fixedOperatingCost = metric(
      'Monthly fixed operating cost',
      'PKR',
      'sum of required fixed-operating-cost components plus any supplied category-optional components',
      null,
      'unavailable_invalid_input',
      ['One or more fixed operating cost inputs are invalid.'],
    );
  } else if (fixedFieldsRequired.some((field) => !values[field]?.present)) {
    fixedOperatingCost = metric(
      'Monthly fixed operating cost',
      'PKR',
      'sum of required fixed-operating-cost components plus any supplied category-optional components',
      null,
      'unavailable_missing_input',
      ['All required fixed operating cost components must be supplied.'],
    );
  } else {
    const total = sumFields([...fixedFieldsRequired, ...fixedFieldsOptional], values);
    const notes = fixedFieldsOmitted.length
      ? [`Category-optional operating-cost components omitted (not imputed): ${fixedFieldsOmitted.join(', ')}.`]
      : [];
    fixedOperatingCost = metric(
      'Monthly fixed operating cost',
      'PKR',
      'sum of required fixed-operating-cost components plus any supplied category-optional components',
      round2(total),
      'calculated',
      notes,
    );
  }

  // Surface omitted category-optional components in the top-level assumptions
  // as well as the metric notes, so consumers never have to infer that an
  // optional input was excluded from a total.
  if (initialFieldsOmitted.length > 0) {
    assumptions.push(
      `Category-optional initial-investment components omitted (not imputed): ${initialFieldsOmitted.join(', ')}.`,
    );
  }
  if (fixedFieldsOmitted.length > 0) {
    assumptions.push(
      `Category-optional operating-cost components omitted (not imputed): ${fixedFieldsOmitted.join(', ')}.`,
    );
  }

  const sales = values.monthly_sales_pkr;
  const cogs = values.monthly_cogs_pkr;
  let grossProfit: FinanceMetric<number | null>;
  let grossMargin: FinanceMetric<number | null>;
  let operatingProfit: FinanceMetric<number | null>;

  if (sales?.invalid || cogs?.invalid) {
    grossProfit = metric('Gross profit', 'PKR', 'monthly_sales_pkr - monthly_cogs_pkr', null, 'unavailable_invalid_input', ['Sales or COGS input is invalid.']);
    grossMargin = metric('Gross margin', 'percent', '((monthly_sales_pkr - monthly_cogs_pkr) / monthly_sales_pkr) * 100', null, 'unavailable_invalid_input', ['Sales or COGS input is invalid.']);
  } else if (!sales?.present || !cogs?.present) {
    grossProfit = metric('Gross profit', 'PKR', 'monthly_sales_pkr - monthly_cogs_pkr', null, 'unavailable_missing_input', ['Monthly sales and monthly COGS are required.']);
    grossMargin = metric('Gross margin', 'percent', '((monthly_sales_pkr - monthly_cogs_pkr) / monthly_sales_pkr) * 100', null, 'unavailable_missing_input', ['Monthly sales and monthly COGS are required.']);
  } else {
    const gp = (sales.value as number) - (cogs.value as number);
    grossProfit = metric('Gross profit', 'PKR', 'monthly_sales_pkr - monthly_cogs_pkr', round2(gp), 'calculated');
    if ((sales.value as number) === 0) {
      grossMargin = metric('Gross margin', 'percent', '((monthly_sales_pkr - monthly_cogs_pkr) / monthly_sales_pkr) * 100', null, 'unavailable_division_by_zero', ['Gross margin is unavailable when monthly sales are zero.']);
    } else {
      grossMargin = metric('Gross margin', 'percent', '((monthly_sales_pkr - monthly_cogs_pkr) / monthly_sales_pkr) * 100', round2((gp / (sales.value as number)) * 100), 'calculated');
    }
  }

  if (grossProfit.status !== 'calculated' || fixedOperatingCost.status !== 'calculated') {
    const status: FinanceValueStatus =
      grossProfit.status === 'unavailable_invalid_input' || fixedOperatingCost.status === 'unavailable_invalid_input'
        ? 'unavailable_invalid_input'
        : 'unavailable_missing_input';
    operatingProfit = metric('Monthly operating profit (before tax, financing, depreciation)', 'PKR', 'gross_profit_pkr - monthly_fixed_operating_cost_pkr', null, status, ['Requires gross profit and monthly fixed operating cost.']);
  } else {
    operatingProfit = metric('Monthly operating profit (before tax, financing, depreciation)', 'PKR', 'gross_profit_pkr - monthly_fixed_operating_cost_pkr', round2((grossProfit.value as number) - (fixedOperatingCost.value as number)), 'calculated');
  }

  let breakEven: FinanceMetric<number | null>;
  if (fixedOperatingCost.status !== 'calculated' || grossMargin.status !== 'calculated') {
    const status: FinanceValueStatus =
      fixedOperatingCost.status === 'unavailable_invalid_input' || grossMargin.status === 'unavailable_invalid_input'
        ? 'unavailable_invalid_input'
        : grossMargin.status === 'unavailable_division_by_zero'
          ? 'unavailable_division_by_zero'
          : 'unavailable_missing_input';
    const note =
      grossMargin.status === 'unavailable_division_by_zero'
        ? 'Break-even revenue is unavailable when sales are zero because contribution margin cannot be derived.'
        : 'Requires monthly fixed operating cost and a valid gross margin ratio.';
    breakEven = metric('Break-even monthly revenue', 'PKR', 'monthly_fixed_operating_cost_pkr / (gross_margin_pct / 100)', null, status, [note]);
  } else {
    const marginRatio = (grossMargin.value as number) / 100;
    if (marginRatio <= 0) {
      breakEven = metric('Break-even monthly revenue', 'PKR', 'monthly_fixed_operating_cost_pkr / (gross_margin_pct / 100)', null, 'unavailable_negative_contribution_margin', ['Break-even revenue is unavailable when contribution margin is zero or negative.']);
    } else {
      breakEven = metric('Break-even monthly revenue', 'PKR', 'monthly_fixed_operating_cost_pkr / (gross_margin_pct / 100)', round2((fixedOperatingCost.value as number) / marginRatio), 'calculated');
    }
  }

  let annualizedRoi: FinanceMetric<number | null>;
  if (operatingProfit.status !== 'calculated' || initialInvestment.status !== 'calculated') {
    const status: FinanceValueStatus =
      operatingProfit.status === 'unavailable_invalid_input' || initialInvestment.status === 'unavailable_invalid_input'
        ? 'unavailable_invalid_input'
        : 'unavailable_missing_input';
    annualizedRoi = metric('Annualized operating ROI (not guaranteed)', 'percent', '(monthly_operating_profit_pkr * 12 / initial_investment_pkr) * 100', null, status, ['Requires monthly operating profit and initial investment.']);
  } else if ((initialInvestment.value as number) <= 0) {
    annualizedRoi = metric('Annualized operating ROI (not guaranteed)', 'percent', '(monthly_operating_profit_pkr * 12 / initial_investment_pkr) * 100', null, 'unavailable_non_positive_denominator', ['Annualized operating ROI is unavailable when initial investment is zero.']);
  } else {
    annualizedRoi = metric('Annualized operating ROI (not guaranteed)', 'percent', '(monthly_operating_profit_pkr * 12 / initial_investment_pkr) * 100', round2(((operatingProfit.value as number) * 12 / (initialInvestment.value as number)) * 100), 'calculated', ['Annualized operating ROI based on current monthly operating profit; not a guaranteed return or payback promise.']);
  }

  let cashRunway: FinanceMetric<number | null>;
  const workingCapital = values.working_capital_pkr;
  if (workingCapital?.invalid || fixedOperatingCost.status === 'unavailable_invalid_input' || sales?.invalid || cogs?.invalid) {
    cashRunway = metric('Cash runway', 'months', 'working_capital_pkr / max(monthly_fixed_operating_cost_pkr + monthly_cogs_pkr - monthly_sales_pkr, 0)', null, 'unavailable_invalid_input', ['One or more cash runway inputs are invalid.']);
  } else if (!workingCapital?.present || fixedOperatingCost.status !== 'calculated' || !sales?.present || !cogs?.present) {
    cashRunway = metric('Cash runway', 'months', 'working_capital_pkr / max(monthly_fixed_operating_cost_pkr + monthly_cogs_pkr - monthly_sales_pkr, 0)', null, 'unavailable_missing_input', ['Requires working capital, fixed operating cost, sales, and COGS.']);
  } else {
    const monthlyCashBurn = (fixedOperatingCost.value as number) + (cogs.value as number) - (sales.value as number);
    if (monthlyCashBurn <= 0) {
      cashRunway = metric('Cash runway', 'months', 'working_capital_pkr / max(monthly_fixed_operating_cost_pkr + monthly_cogs_pkr - monthly_sales_pkr, 0)', null, 'not_applicable_positive_or_zero_cashflow', ['Calculated monthly cash flow is positive or zero; runway is not represented as a deficit.']);
    } else {
      cashRunway = metric('Cash runway', 'months', 'working_capital_pkr / max(monthly_fixed_operating_cost_pkr + monthly_cogs_pkr - monthly_sales_pkr, 0)', round2((workingCapital.value as number) / monthlyCashBurn), 'calculated', [`monthly_cash_burn_pkr=${round2(monthlyCashBurn)}`]);
    }
  }

  const riskIndicators: RiskIndicator[] = [];
  const highInvestmentThreshold = RISK_RULES.thresholds.high_initial_investment_pkr;
  if (initialInvestment.status === 'calculated') {
    const triggered = (initialInvestment.value as number) > highInvestmentThreshold;
    riskIndicators.push(indicator('high_initial_investment', 'High initial investment', triggered ? 'triggered' : 'not_triggered', 'warning', highInvestmentThreshold, 'PKR', initialInvestment.value, triggered ? `Initial investment exceeds provisional threshold of PKR ${highInvestmentThreshold}.` : 'Initial investment is at or below the provisional threshold.'));
  } else {
    riskIndicators.push(indicator('high_initial_investment', 'High initial investment', 'unavailable', 'info', highInvestmentThreshold, 'PKR', null, 'Initial investment is unavailable because required inputs are missing or invalid.'));
  }

  if (grossProfit.status === 'calculated') {
    const triggered = (grossProfit.value as number) < 0;
    riskIndicators.push(indicator('negative_gross_profit', 'Negative gross profit', triggered ? 'triggered' : 'not_triggered', 'high', 0, 'PKR', grossProfit.value, triggered ? 'Gross profit is negative (sales below COGS).' : 'Gross profit is not negative.'));
  } else {
    riskIndicators.push(indicator('negative_gross_profit', 'Negative gross profit', 'unavailable', 'info', 0, 'PKR', null, 'Gross profit is unavailable because sales/COGS inputs are missing or invalid.'));
  }

  if (operatingProfit.status === 'calculated') {
    const triggered = (operatingProfit.value as number) < 0;
    riskIndicators.push(indicator('negative_operating_profit', 'Negative operating profit', triggered ? 'triggered' : 'not_triggered', 'high', 0, 'PKR', operatingProfit.value, triggered ? 'Monthly operating profit is negative before tax, financing, and depreciation.' : 'Monthly operating profit is not negative.'));
  } else {
    riskIndicators.push(indicator('negative_operating_profit', 'Negative operating profit', 'unavailable', 'info', 0, 'PKR', null, 'Operating profit is unavailable because required inputs are missing or invalid.'));
  }

  const fixedShareThreshold = RISK_RULES.thresholds.high_fixed_cost_share_of_sales_pct;
  if (fixedOperatingCost.status === 'calculated' && sales?.present && !sales.invalid) {
    if ((sales.value as number) === 0) {
      riskIndicators.push(indicator('high_fixed_operating_costs', 'High fixed operating costs', 'unavailable', 'info', fixedShareThreshold, 'percent', null, 'Fixed-cost share of sales is unavailable when sales are zero.'));
    } else {
      const share = ((fixedOperatingCost.value as number) / (sales.value as number)) * 100;
      const triggered = share > fixedShareThreshold;
      riskIndicators.push(indicator('high_fixed_operating_costs', 'High fixed operating costs', triggered ? 'triggered' : 'not_triggered', 'warning', fixedShareThreshold, 'percent', round2(share), triggered ? `Fixed operating costs are ${round2(share)}% of sales, above provisional threshold ${fixedShareThreshold}%.` : 'Fixed operating costs are at or below the provisional share threshold.'));
    }
  } else {
    riskIndicators.push(indicator('high_fixed_operating_costs', 'High fixed operating costs', 'unavailable', 'info', fixedShareThreshold, 'percent', null, 'Fixed-cost share is unavailable because fixed costs or sales are missing/invalid.'));
  }

  if (breakEven.status === 'calculated' && sales?.present && !sales.invalid) {
    const triggered = (sales.value as number) < (breakEven.value as number);
    riskIndicators.push(indicator('revenue_below_break_even', 'Revenue below break-even', triggered ? 'triggered' : 'not_triggered', 'high', breakEven.value, 'PKR', sales.value, triggered ? 'Monthly sales are below break-even revenue.' : 'Monthly sales meet or exceed break-even revenue.'));
  } else {
    const msg = breakEven.status === 'unavailable_negative_contribution_margin'
      ? 'Break-even comparison unavailable because contribution margin is zero or negative.'
      : 'Break-even comparison unavailable because break-even revenue or sales are missing/invalid.';
    riskIndicators.push(indicator('revenue_below_break_even', 'Revenue below break-even', 'unavailable', 'info', null, 'PKR', sales?.value ?? null, msg));
  }

  const marginThreshold = RISK_RULES.thresholds.low_contribution_margin_pct;
  if (grossMargin.status === 'calculated') {
    const triggered = (grossMargin.value as number) < marginThreshold;
    riskIndicators.push(indicator('low_contribution_margin', 'Low contribution margin', triggered ? 'triggered' : 'not_triggered', 'warning', marginThreshold, 'percent', grossMargin.value, triggered ? `Gross margin is below provisional threshold ${marginThreshold}%.` : 'Gross margin is at or above the provisional threshold.'));
  } else {
    riskIndicators.push(indicator('low_contribution_margin', 'Low contribution margin', 'unavailable', 'info', marginThreshold, 'percent', null, 'Contribution margin is unavailable because gross margin cannot be calculated.'));
  }

  const runwayThreshold = RISK_RULES.thresholds.insufficient_working_capital_months_of_fixed_costs;
  if (workingCapital?.present && fixedOperatingCost.status === 'calculated') {
    if ((fixedOperatingCost.value as number) <= 0) {
      riskIndicators.push(indicator('insufficient_working_capital', 'Insufficient working capital', 'not_triggered', 'info', runwayThreshold, 'months', null, 'Fixed operating cost is zero; working-capital coverage against fixed costs is not a constraint by this rule.'));
    } else {
      const months = (workingCapital.value as number) / (fixedOperatingCost.value as number);
      const triggered = months < runwayThreshold;
      riskIndicators.push(indicator('insufficient_working_capital', 'Insufficient working capital', triggered ? 'triggered' : 'not_triggered', 'warning', runwayThreshold, 'months', round2(months), triggered ? `Working capital covers ${round2(months)} months of fixed operating costs, below provisional threshold ${runwayThreshold}.` : 'Working capital coverage meets the provisional threshold.'));
    }
  } else {
    riskIndicators.push(indicator('insufficient_working_capital', 'Insufficient working capital', 'unavailable', 'info', runwayThreshold, 'months', null, 'Working-capital coverage is unavailable because working capital or fixed operating costs are missing/invalid.'));
  }

  const missingInputs = unique(missing);
  const invalidInputs = unique(invalid);
  riskIndicators.push(indicator('missing_financial_inputs', 'Missing financial inputs', missingInputs.length > 0 ? 'triggered' : 'not_triggered', missingInputs.length > 0 ? 'warning' : 'info', null, null, missingInputs.length, missingInputs.length > 0 ? `Missing inputs: ${missingInputs.join(', ')}.` : 'No required financial inputs are missing.'));
  const verified = provenance.verification_status === 'verified' && provenance.evidence_class === 'verified';
  riskIndicators.push(indicator('unverified_assumptions', 'Unverified assumptions / provenance', verified ? 'not_triggered' : 'triggered', 'info', null, null, null, verified ? 'Inputs are marked verified.' : `Inputs are not verified evidence (evidence_class=${provenance.evidence_class}, verification_status=${provenance.verification_status}, input_source=${provenance.input_source}, estimate_status=${provenance.estimate_status}).`));

  const calculation_status: FinanceCalculationStatus =
    invalidInputs.length === 0 && missingInputs.length === 0 ? 'complete' : 'incomplete';

  return {
    calculation_version: FINANCIAL_ENGINE_VERSION,
    currency: FINANCIAL_CURRENCY,
    category,
    initial_investment_pkr: initialInvestment,
    monthly_fixed_operating_cost_pkr: fixedOperatingCost,
    gross_profit_pkr: grossProfit,
    gross_margin_pct: grossMargin,
    monthly_operating_profit_pkr: operatingProfit,
    break_even_revenue_pkr: breakEven,
    annualized_roi_pct: annualizedRoi,
    cash_runway_months: cashRunway,
    risk_indicators: riskIndicators,
    missing_inputs: missingInputs,
    invalid_inputs: invalidInputs,
    assumptions,
    provenance,
    calculation_status,
  };
}

export type { FinancialInputContract, FinancialCalculationResult };

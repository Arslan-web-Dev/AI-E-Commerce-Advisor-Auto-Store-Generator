/**
 * Financial Feasibility Engine v1 - types.
 *
 * Deterministic, reusable calculations over explicit user-supplied inputs.
 * No market assumptions, no synthetic medians, no ML labels.
 */

export const FINANCIAL_ENGINE_VERSION = 'financial-engine-v1' as const;
export const FINANCIAL_CURRENCY = 'PKR' as const;

export type FinanceValueStatus =
  | 'calculated'
  | 'unavailable_missing_input'
  | 'unavailable_invalid_input'
  | 'unavailable_division_by_zero'
  | 'unavailable_non_positive_denominator'
  | 'unavailable_negative_contribution_margin'
  | 'not_applicable_positive_or_zero_cashflow';

export type FinanceCalculationStatus = 'complete' | 'incomplete';

export type FinanceInputSource = 'user_supplied' | 'imported' | 'system_derived' | 'unknown';

export type FinanceEvidenceClass =
  | 'user_declared'
  | 'synthetic'
  | 'observed'
  | 'verified'
  | 'unknown';

export type FinanceVerificationStatus =
  | 'unverified'
  | 'synthetic_not_verified'
  | 'verified'
  | 'pending_verification'
  | 'rejected'
  | 'unknown';

export type FinanceEstimateStatus = 'estimate' | 'actual' | 'projected' | 'unknown';

export interface FinanceProvenance {
  input_source: FinanceInputSource;
  evidence_class: FinanceEvidenceClass;
  verification_status: FinanceVerificationStatus;
  estimate_status: FinanceEstimateStatus;
  notes: string[];
}

export interface FinancialInputContract {
  // A. Business information
  business_category?: string | null;
  category_id?: string | null;
  locality?: string | null;
  district?: string | null;
  business_area_sqft?: number | null;

  // B. Initial investment
  security_advance_pkr?: number | null;
  fitout_setup_pkr?: number | null;
  equipment_setup_pkr?: number | null;
  opening_inventory_pkr?: number | null;
  licensing_registration_pkr?: number | null;
  working_capital_pkr?: number | null;

  // C. Monthly operating costs
  monthly_rent_pkr?: number | null;
  staff_count?: number | null;
  monthly_payroll_pkr?: number | null;
  monthly_utilities_pkr?: number | null;
  monthly_other_opex_pkr?: number | null;

  // D. Revenue
  monthly_sales_pkr?: number | null;
  monthly_cogs_pkr?: number | null;

  // E. Provenance
  input_source?: FinanceInputSource | null;
  evidence_class?: FinanceEvidenceClass | null;
  verification_status?: FinanceVerificationStatus | null;
  estimate_status?: FinanceEstimateStatus | null;
}

export interface FinanceMetric<T = number | null> {
  value: T;
  status: FinanceValueStatus;
  unit: 'PKR' | 'percent' | 'months' | 'ratio';
  label: string;
  formula: string;
  notes: string[];
}

export type RiskSeverity = 'info' | 'warning' | 'high';
export type RiskIndicatorStatus = 'triggered' | 'not_triggered' | 'unavailable';

export interface RiskIndicator {
  id: string;
  label: string;
  status: RiskIndicatorStatus;
  severity: RiskSeverity;
  threshold: number | null;
  threshold_unit: 'PKR' | 'percent' | 'months' | 'ratio' | null;
  observed_value: number | null;
  message: string;
  provisional: boolean;
  rule_version: string;
}

export interface CategoryResolutionInfo {
  category_id: string | null;
  display_name: string | null;
  input_profile_id: string | null;
  resolved_from: string | null;
}

export interface FinancialCalculationResult {
  calculation_version: typeof FINANCIAL_ENGINE_VERSION;
  currency: typeof FINANCIAL_CURRENCY;
  category: CategoryResolutionInfo;
  initial_investment_pkr: FinanceMetric<number | null>;
  monthly_fixed_operating_cost_pkr: FinanceMetric<number | null>;
  gross_profit_pkr: FinanceMetric<number | null>;
  gross_margin_pct: FinanceMetric<number | null>;
  monthly_operating_profit_pkr: FinanceMetric<number | null>;
  break_even_revenue_pkr: FinanceMetric<number | null>;
  annualized_roi_pct: FinanceMetric<number | null>;
  cash_runway_months: FinanceMetric<number | null>;
  risk_indicators: RiskIndicator[];
  missing_inputs: string[];
  invalid_inputs: string[];
  assumptions: string[];
  provenance: FinanceProvenance;
  calculation_status: FinanceCalculationStatus;
}

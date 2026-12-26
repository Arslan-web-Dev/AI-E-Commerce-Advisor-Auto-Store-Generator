/**
 * Itemized financial and operational input contract (14 fields).
 *
 * This module is the single field specification shared by the wizard UI and the
 * API validation layer. It is mirrored verbatim at
 * `apps/backend/src/lib/finance/financial-inputs.ts` so client and server apply
 * exactly the same rules (the monorepo keeps per-app copies for standalone CI).
 *
 * Data policy:
 * - Supplied values are kept as entered and validated against the Punjab
 *   scenario contract bounds (`ml-service/datasets/contract.py`).
 * - Missing or unavailable values are represented explicitly (null) or omitted;
 *   they are NEVER coerced to zero and no category defaults are invented.
 * - Derived metrics (gross margin, break-even, ROI, cash runway, ...) are not
 *   inputs and are intentionally absent from this contract.
 */

export const FINANCIAL_INPUT_KEYS = [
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

export type FinancialInputKey = (typeof FINANCIAL_INPUT_KEYS)[number];

/**
 * A supplied estimate is a finite number; `null` is an explicit "unavailable"
 * declaration; an omitted key is untouched / not provided.
 */
export type FinancialInputs = Partial<Record<FinancialInputKey, number | null>>;

export type FinancialInputGroupId =
  | 'initial_investment'
  | 'monthly_operating'
  | 'revenue_operations';

export type FinancialInputUnit = 'PKR' | 'staff' | 'sqft';

export interface FinancialInputDefinition {
  key: FinancialInputKey;
  label: string;
  group: FinancialInputGroupId;
  unit: FinancialInputUnit;
  description: string;
  placeholder: string;
  min: number;
  max: number;
  allow_zero: boolean;
  integer: boolean;
}

export interface FinancialInputGroup {
  id: FinancialInputGroupId;
  title: string;
  description: string;
}

export const FINANCIAL_INPUT_GROUPS: readonly FinancialInputGroup[] = [
  {
    id: 'initial_investment',
    title: 'Initial Investment (One-Time Setup)',
    description: 'One-time capital costs paid before the business opens.',
  },
  {
    id: 'monthly_operating',
    title: 'Monthly Operating Costs & Capacity',
    description: 'Recurring monthly costs, staffing and premises size.',
  },
  {
    id: 'revenue_operations',
    title: 'Monthly Sales & Cost of Goods',
    description: 'Expected monthly revenue and the direct cost of the goods sold.',
  },
];

export const FINANCIAL_INPUT_DEFINITIONS: readonly FinancialInputDefinition[] = [
  // ---- Initial investment (one-time) --------------------------------------
  {
    key: 'security_advance_pkr',
    label: 'Security Advance / Deposit',
    group: 'initial_investment',
    unit: 'PKR',
    description:
      'Refundable security deposit or advance paid to the landlord for rented premises. Enter 0 only if no deposit is required.',
    placeholder: 'e.g. 600000',
    min: 0,
    max: 1e12,
    allow_zero: true,
    integer: true,
  },
  {
    key: 'fitout_setup_pkr',
    label: 'Fit-out & Renovation',
    group: 'initial_investment',
    unit: 'PKR',
    description:
      'Interior fit-out, paint, shelving, signage and shop setup costs.',
    placeholder: 'e.g. 500000',
    min: 0,
    max: 1e12,
    allow_zero: true,
    integer: true,
  },
  {
    key: 'equipment_setup_pkr',
    label: 'Equipment & Fixtures',
    group: 'initial_investment',
    unit: 'PKR',
    description:
      'Furniture, POS, refrigeration, machinery and other durable equipment.',
    placeholder: 'e.g. 400000',
    min: 0,
    max: 1e12,
    allow_zero: true,
    integer: true,
  },
  {
    key: 'opening_inventory_pkr',
    label: 'Opening Inventory',
    group: 'initial_investment',
    unit: 'PKR',
    description:
      'First stock purchase of goods available for sale at launch.',
    placeholder: 'e.g. 800000',
    min: 0,
    max: 1e12,
    allow_zero: true,
    integer: true,
  },
  {
    key: 'licensing_registration_pkr',
    label: 'Licensing & Registration',
    group: 'initial_investment',
    unit: 'PKR',
    description:
      'Business registration, trade licence, permits and legal fees.',
    placeholder: 'e.g. 50000',
    min: 0,
    max: 1e10,
    allow_zero: true,
    integer: true,
  },
  {
    key: 'working_capital_pkr',
    label: 'Working Capital Buffer',
    group: 'initial_investment',
    unit: 'PKR',
    description:
      'Cash kept to cover early monthly costs before sales stabilise.',
    placeholder: 'e.g. 300000',
    min: 0,
    max: 1e12,
    allow_zero: true,
    integer: true,
  },
  // ---- Monthly operating costs & capacity ---------------------------------
  {
    key: 'monthly_rent_pkr',
    label: 'Monthly Rent',
    group: 'monthly_operating',
    unit: 'PKR',
    description:
      'Premises rent per month. Enter 0 only if you genuinely pay no rent.',
    placeholder: 'e.g. 120000',
    min: 0,
    max: 1e11,
    allow_zero: true,
    integer: true,
  },
  {
    key: 'monthly_payroll_pkr',
    label: 'Monthly Payroll',
    group: 'monthly_operating',
    unit: 'PKR',
    description:
      'Total salaries and wages paid to staff each month. Enter 0 if you have no paid staff.',
    placeholder: 'e.g. 150000',
    min: 0,
    max: 1e11,
    allow_zero: true,
    integer: true,
  },
  {
    key: 'monthly_utilities_pkr',
    label: 'Monthly Utilities',
    group: 'monthly_operating',
    unit: 'PKR',
    description:
      'Electricity, gas, water, internet and phone bills per month.',
    placeholder: 'e.g. 35000',
    min: 0,
    max: 1e10,
    allow_zero: true,
    integer: true,
  },
  {
    key: 'monthly_other_opex_pkr',
    label: 'Other Monthly Operating Expenses',
    group: 'monthly_operating',
    unit: 'PKR',
    description:
      'Marketing, transport, maintenance, packaging and other recurring costs not listed above.',
    placeholder: 'e.g. 25000',
    min: 0,
    max: 1e11,
    allow_zero: true,
    integer: true,
  },
  {
    key: 'staff_count',
    label: 'Staff Count',
    group: 'monthly_operating',
    unit: 'staff',
    description:
      'Number of people working in the business. Whole number; enter 0 if owner-operated with no paid staff.',
    placeholder: 'e.g. 2',
    min: 0,
    max: 100000,
    allow_zero: true,
    integer: true,
  },
  {
    key: 'business_area_sqft',
    label: 'Business Area (sq ft)',
    group: 'monthly_operating',
    unit: 'sqft',
    description:
      'Total floor area of the shop or workspace in square feet. Must be greater than 0 when provided.',
    placeholder: 'e.g. 400',
    min: 1,
    max: 1e6,
    allow_zero: false,
    integer: true,
  },
  // ---- Monthly sales & COGS -----------------------------------------------
  {
    key: 'monthly_sales_pkr',
    label: 'Expected Monthly Sales',
    group: 'revenue_operations',
    unit: 'PKR',
    description:
      'Estimated sales revenue in an average month.',
    placeholder: 'e.g. 900000',
    min: 0,
    max: 1e12,
    allow_zero: true,
    integer: true,
  },
  {
    key: 'monthly_cogs_pkr',
    label: 'Monthly Cost of Goods Sold',
    group: 'revenue_operations',
    unit: 'PKR',
    description:
      'Direct purchase or production cost of the goods sold each month.',
    placeholder: 'e.g. 600000',
    min: 0,
    max: 1e12,
    allow_zero: true,
    integer: true,
  },
];

export const FINANCIAL_INPUT_DEFINITION_MAP: Record<
  FinancialInputKey,
  FinancialInputDefinition
> = FINANCIAL_INPUT_DEFINITIONS.reduce((acc, def) => {
  acc[def.key] = def;
  return acc;
}, {} as Record<FinancialInputKey, FinancialInputDefinition>);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatBound(value: number): string {
  return Number.isInteger(value) ? value.toLocaleString('en-US') : String(value);
}

export interface FinancialInputsValidationResult {
  valid: boolean;
  errors: Record<string, string>;
  /**
   * Normalized values: finite number = supplied, null = explicitly unavailable.
   * Invalid entries are omitted; absent keys stay absent.
   */
  value: FinancialInputs;
}

/**
 * Validate an itemized financial inputs object.
 *
 * - `undefined` / `null` / `{}` are valid (nothing supplied).
 * - Blank strings and explicit `null` mean "unavailable" and are preserved as
 *   `null` — never converted to zero.
 * - Supplied values must be finite integers within the contract bounds; the
 *   PKR fields and staff_count allow 0, business_area_sqft must be > 0.
 */
export function validateFinancialInputs(raw: unknown): FinancialInputsValidationResult {
  const errors: Record<string, string> = {};
  const value: FinancialInputs = {};

  if (raw === undefined || raw === null) {
    return { valid: true, errors, value };
  }
  if (!isPlainRecord(raw)) {
    errors.financial_inputs =
      'Financial inputs must be an object keyed by financial input field name.';
    return { valid: false, errors, value };
  }

  for (const def of FINANCIAL_INPUT_DEFINITIONS) {
    if (!Object.prototype.hasOwnProperty.call(raw, def.key)) continue;
    const entry = raw[def.key];
    if (entry === undefined) continue;

    if (entry === null || (typeof entry === 'string' && entry.trim() === '')) {
      value[def.key] = null;
      continue;
    }

    let parsed: number;
    if (typeof entry === 'number') {
      parsed = entry;
    } else if (typeof entry === 'string') {
      parsed = Number(entry.trim());
    } else {
      errors[`financial_inputs.${def.key}`] =
        `${def.label} must be a number or explicitly marked unavailable.`;
      continue;
    }

    if (!Number.isFinite(parsed)) {
      errors[`financial_inputs.${def.key}`] =
        `${def.label} must be a valid number, or left blank if unavailable.`;
      continue;
    }
    if (def.integer && !Number.isInteger(parsed)) {
      errors[`financial_inputs.${def.key}`] = `${def.label} must be a whole number.`;
      continue;
    }
    if (!def.allow_zero && parsed <= 0) {
      errors[`financial_inputs.${def.key}`] = `${def.label} must be greater than 0.`;
      continue;
    }
    if (parsed < def.min) {
      errors[`financial_inputs.${def.key}`] = def.allow_zero
        ? `${def.label} cannot be negative.`
        : `${def.label} must be greater than 0.`;
      continue;
    }
    if (parsed > def.max) {
      errors[`financial_inputs.${def.key}`] =
        `${def.label} exceeds the maximum supported value of ${formatBound(def.max)}.`;
      continue;
    }

    value[def.key] = parsed;
  }

  return { valid: Object.keys(errors).length === 0, errors, value };
}

/**
 * Restore persisted itemized inputs (from `projects.metadata.financial_inputs`,
 * a local draft backup, or an API response) without inventing, imputing or
 * clamping values. Invalid entries are dropped rather than guessed.
 */
export function normalizeFinancialInputsFromUnknown(raw: unknown): FinancialInputs {
  if (!isPlainRecord(raw)) return {};
  const out: FinancialInputs = {};
  for (const def of FINANCIAL_INPUT_DEFINITIONS) {
    if (!Object.prototype.hasOwnProperty.call(raw, def.key)) continue;
    const entry = raw[def.key];
    if (entry === null) {
      out[def.key] = null;
    } else if (typeof entry === 'number' && Number.isFinite(entry)) {
      out[def.key] = entry;
    } else if (typeof entry === 'string' && entry.trim() !== '') {
      const parsed = Number(entry.trim());
      if (Number.isFinite(parsed)) out[def.key] = parsed;
    }
  }
  return out;
}

/** Number of fields with a supplied user value (explicit nulls are not counted). */
export function countProvidedFinancialInputs(
  inputs: FinancialInputs | Record<string, unknown> | null | undefined
): number {
  if (!inputs) return 0;
  const record = inputs as Record<string, unknown>;
  let count = 0;
  for (const key of FINANCIAL_INPUT_KEYS) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) count += 1;
  }
  return count;
}

/** Whether any field has a supplied user value (explicit nulls are not values). */
export function hasAnyFinancialInput(
  inputs: FinancialInputs | Record<string, unknown> | null | undefined
): boolean {
  if (!inputs) return false;
  const record = inputs as Record<string, unknown>;
  for (const key of FINANCIAL_INPUT_KEYS) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return true;
    if (
      typeof value === 'string' &&
      value.trim() !== '' &&
      Number.isFinite(Number(value))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Stable fingerprint segment for the 14 inputs. Distinguishes an explicit
 * "unavailable" declaration from a never-touched field so clearing/declaring a
 * field always marks the draft dirty and persists through autosave.
 */
export function financialInputsFingerprint(
  inputs: FinancialInputs | Record<string, unknown> | null | undefined
): Array<number | 'unavailable' | null> {
  const record = (
    inputs && typeof inputs === 'object' ? inputs : {}
  ) as Record<string, unknown>;
  return FINANCIAL_INPUT_KEYS.map((key) => {
    if (!Object.prototype.hasOwnProperty.call(record, key)) return null;
    const value = record[key];
    if (value === null) return 'unavailable';
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (
      typeof value === 'string' &&
      value.trim() !== '' &&
      Number.isFinite(Number(value))
    ) {
      return Number(value);
    }
    return null;
  });
}

/**
 * Specialist 2 — Financial Feasibility Analyst (deterministic baseline) and
 * Financial Feasibility AI Agent (optional model-backed mode).
 *
 * Reuses the authoritative deterministic financial engine (financial-engine-v1)
 * with the same user-declared provenance as the preliminary assessment. It
 * never invents costs, margins, or market assumptions and exposes an explicit
 * constant-month cash-flow illustration only when every required input exists.
 * When model execution is enabled the deterministic baseline becomes the
 * evidence catalog for an independent financial model inference.
 */
import { calculateFinancialFeasibility } from '@/lib/finance/engine';
import { FINANCIAL_ENGINE_VERSION } from '@/lib/finance/types';
import type {
  FinancialCalculationResult,
  FinancialInputContract,
} from '@/lib/finance/types';
import { CATEGORY_REGISTRY_VERSION, resolveCategory } from '@/lib/categories/registry';
import type {
  AdvisoryAgentContext,
  AgentDescriptor,
  AgentFinding,
  SpecialistAgent,
  SpecialistAgentResult,
} from './types';
import {
  buildAgentResult,
  engineRef,
  localized,
  makeFinding,
  round2,
} from './helpers';
import {
  buildSpecialistInputSchema,
  buildSpecialistModelPayload,
  buildSpecialistOutputSchema,
  executeSpecialistModel,
  SPECIALIST_OUTPUT_CONTRACT,
  type SpecialistModelSpec,
} from './model-execution';

const DESCRIPTOR: AgentDescriptor = {
  id: 'financial_feasibility',
  name: 'Financial Feasibility Analyst',
  role: 'Interprets the deterministic financial-engine result, risk indicators, and a constant-month cash-flow illustration built from user-supplied inputs.',
  version: 'v1.0',
};

const BASE_LIMITATIONS = [
  'Financial figures come from user-declared, unverified inputs; they are not audited statements or market benchmarks.',
  'Missing or explicitly unavailable inputs are never imputed to zero.',
  'Annualized operating ROI is based on current monthly operating profit before tax, financing, and depreciation; it is not a guaranteed return.',
];

export interface CashFlowProjectionRow {
  month: number;
  opening_cash_pkr: number;
  net_cash_flow_pkr: number;
  closing_cash_pkr: number;
}

export interface CashFlowProjection {
  status: 'illustrative' | 'unavailable';
  currency: 'PKR';
  projected_months: number;
  monthly_net_cash_flow_pkr: number | null;
  opening_cash_pkr: number | null;
  months_to_cash_depletion: number | null;
  rows: CashFlowProjectionRow[];
  missing_inputs: string[];
  formula: string;
  assumptions: string[];
}

export function buildMonthlyCashFlowProjection(args: {
  financial: FinancialCalculationResult;
  workingCapitalPkr: number | null;
  months?: number;
}): CashFlowProjection {
  const months = typeof args.months === 'number' && Number.isFinite(args.months)
    ? Math.max(1, Math.min(24, Math.floor(args.months)))
    : 12;
  const { financial } = args;
  const missing: string[] = [];
  if (financial.monthly_fixed_operating_cost_pkr.status !== 'calculated') {
    missing.push('monthly_fixed_operating_cost_pkr');
  }
  if (financial.gross_profit_pkr.status !== 'calculated') {
    missing.push('monthly_sales_pkr', 'monthly_cogs_pkr');
  }
  const workingCapital =
    typeof args.workingCapitalPkr === 'number' && Number.isFinite(args.workingCapitalPkr) && args.workingCapitalPkr >= 0
      ? args.workingCapitalPkr
      : null;
  if (workingCapital === null) missing.push('working_capital_pkr');

  const formula =
    'closing_cash_pkr[m] = working_capital_pkr + m * (monthly_sales_pkr - monthly_cogs_pkr - monthly_fixed_operating_cost_pkr)';

  if (missing.length > 0) {
    return {
      status: 'unavailable',
      currency: 'PKR',
      projected_months: months,
      monthly_net_cash_flow_pkr: null,
      opening_cash_pkr: workingCapital,
      months_to_cash_depletion: null,
      rows: [],
      missing_inputs: [...new Set(missing)],
      formula,
      assumptions: [
        'Illustrative constant-month projection with no growth, seasonality, tax, financing, or depreciation.',
        'Derived only from user-supplied inputs; unavailable inputs are not imputed.',
      ],
    };
  }

  // Recompute from the engine's own calculated components so the projection can
  // never diverge from the reported financial metrics.
  const fixedOperatingCost = financial.monthly_fixed_operating_cost_pkr.value as number;
  const grossProfit = financial.gross_profit_pkr.value as number;
  const monthlyNet = round2(grossProfit - fixedOperatingCost);
  const openingCash = workingCapital as number;
  const rows: CashFlowProjectionRow[] = [];
  for (let month = 1; month <= months; month += 1) {
    const opening = round2(openingCash + (month - 1) * monthlyNet);
    rows.push({
      month,
      opening_cash_pkr: opening,
      net_cash_flow_pkr: monthlyNet,
      closing_cash_pkr: round2(opening + monthlyNet),
    });
  }
  const monthsToDepletion =
    monthlyNet < 0 ? Math.ceil(openingCash / Math.abs(monthlyNet)) : null;

  return {
    status: 'illustrative',
    currency: 'PKR',
    projected_months: months,
    monthly_net_cash_flow_pkr: monthlyNet,
    opening_cash_pkr: openingCash,
    months_to_cash_depletion: monthsToDepletion,
    rows,
    missing_inputs: [],
    formula,
    assumptions: [
      'Illustrative constant-month projection with no growth, seasonality, tax, financing, or depreciation.',
      'One-time setup costs are excluded because they are already committed at opening; opening cash equals working_capital_pkr.',
      'The entire monthly net cash flow equals operating profit before tax, financing, and depreciation.',
    ],
  };
}

function isTriggered(value: string): boolean {
  return value === 'triggered';
}

function runDeterministic(context: AdvisoryAgentContext): SpecialistAgentResult {
  const categoryInput = (context.project.category ?? '').trim();
  const resolution = categoryInput ? resolveCategory(categoryInput) : null;
  const numericInputs: Record<string, number> = {};
  for (const [key, value] of Object.entries(context.financial_inputs)) {
    if (typeof value === 'number' && Number.isFinite(value)) numericInputs[key] = value;
  }

  const contract: FinancialInputContract = {
    business_category: categoryInput || null,
    category_id: resolution?.category.category_id ?? null,
    locality: context.project.target_location,
    district: context.project.district,
    ...(numericInputs as Partial<FinancialInputContract>),
    // Honest provenance, identical to the preliminary assessment.
    input_source: 'user_supplied',
    evidence_class: 'user_declared',
    verification_status: 'unverified',
    estimate_status: 'projected',
  };
  const financial = calculateFinancialFeasibility(contract);
  const workingCapitalPkr =
    typeof context.financial_inputs.working_capital_pkr === 'number'
      ? (context.financial_inputs.working_capital_pkr as number)
      : null;
  const projection = buildMonthlyCashFlowProjection({ financial, workingCapitalPkr });

  const findings: AgentFinding[] = [];
  const fmt = (value: number): string => value.toLocaleString('en-PK');

  const initial = financial.initial_investment_pkr;
  findings.push(
    initial.status === 'calculated'
      ? makeFinding({
          id: 'financial_feasibility:initial_investment',
          claim_key: 'financial:initial_investment',
          category: 'investment',
          direction: 'neutral',
          title: localized('Initial investment from supplied inputs', 'Supplied inputs se initial investment'),
          description: localized(
            `Total initial investment is PKR ${fmt(initial.value as number)} (${initial.formula}).`,
            `Total initial investment PKR ${fmt(initial.value as number)} hai (${initial.formula}).`,
          ),
          evidence: [engineRef('initial_investment_pkr', initial.value)],
        })
      : makeFinding({
          id: 'financial_feasibility:initial_investment',
          claim_key: 'financial:initial_investment',
          category: 'investment',
          direction: 'unavailable',
          title: localized('Initial investment unavailable', 'Initial investment available nahi'),
          description: localized(
            `Initial investment is ${initial.status}; ${initial.notes.join(' ')}`.trim(),
            `Initial investment ${initial.status} hai; missing inputs ko impute nahi kiya gaya.`,
          ),
          evidence: [engineRef('initial_investment_pkr', null)],
        }),
  );

  const fixed = financial.monthly_fixed_operating_cost_pkr;
  findings.push(
    fixed.status === 'calculated'
      ? makeFinding({
          id: 'financial_feasibility:fixed_cost',
          claim_key: 'financial:fixed_operating_cost',
          category: 'financial',
          direction: 'neutral',
          title: localized('Monthly fixed operating cost', 'Monthly fixed operating cost'),
          description: localized(
            `Fixed monthly operating cost is PKR ${fmt(fixed.value as number)} (${fixed.formula}).`,
            `Fixed monthly operating cost PKR ${fmt(fixed.value as number)} hai (${fixed.formula}).`,
          ),
          evidence: [engineRef('monthly_fixed_operating_cost_pkr', fixed.value)],
        })
      : makeFinding({
          id: 'financial_feasibility:fixed_cost',
          claim_key: 'financial:fixed_operating_cost',
          category: 'financial',
          direction: 'unavailable',
          title: localized('Fixed operating cost unavailable', 'Fixed operating cost available nahi'),
          description: localized(
            'Monthly fixed operating cost is unavailable because required cost inputs are missing or invalid.',
            'Zaroori cost inputs missing ya invalid hone ki wajah se fixed operating cost available nahi.',
          ),
          evidence: [engineRef('monthly_fixed_operating_cost_pkr', null)],
        }),
  );

  const grossProfit = financial.gross_profit_pkr;
  const grossMargin = financial.gross_margin_pct;
  if (grossProfit.status === 'calculated' && grossMargin.status === 'calculated') {
    const negative = (grossProfit.value as number) < 0;
    findings.push(
      makeFinding({
        id: 'financial_feasibility:gross_margin',
        claim_key: 'financial:gross_margin',
        category: 'financial',
        direction: negative ? 'negative' : 'positive',
        title: localized(
          negative ? 'Negative gross profit' : 'Positive gross profit',
          negative ? 'Gross profit negative hai' : 'Gross profit positive hai',
        ),
        description: localized(
          `Gross profit is PKR ${fmt(grossProfit.value as number)} with a gross margin of ${grossMargin.value}%.`,
          `Gross profit PKR ${fmt(grossProfit.value as number)} aur gross margin ${grossMargin.value}% hai.`,
        ),
        evidence: [
          engineRef('gross_profit_pkr', grossProfit.value),
          engineRef('gross_margin_pct', grossMargin.value),
        ],
      }),
    );
  } else {
    findings.push(
      makeFinding({
        id: 'financial_feasibility:gross_margin',
        claim_key: 'financial:gross_margin',
        category: 'financial',
        direction: 'unavailable',
        title: localized('Gross margin unavailable', 'Gross margin available nahi'),
        description: localized(
          `Gross margin is ${grossMargin.status}; monthly sales and monthly COGS are required.`,
          `Gross margin ${grossMargin.status} hai; monthly sales aur monthly COGS zaroori hain.`,
        ),
        evidence: [engineRef('gross_margin_pct', null)],
      }),
    );
  }

  const operating = financial.monthly_operating_profit_pkr;
  if (operating.status === 'calculated') {
    const value = operating.value as number;
    findings.push(
      makeFinding({
        id: 'financial_feasibility:operating_profit',
        claim_key: 'financial:operating_profit',
        category: 'financial',
        direction: value < 0 ? 'negative' : 'positive',
        title: localized(
          value < 0 ? 'Negative monthly operating profit' : 'Positive monthly operating profit',
          value < 0 ? 'Monthly operating profit negative hai' : 'Monthly operating profit positive hai',
        ),
        description: localized(
          `Monthly operating profit before tax, financing, and depreciation is PKR ${fmt(value)}.`,
          `Monthly operating profit (tax, financing aur depreciation se pehle) PKR ${fmt(value)} hai.`,
        ),
        evidence: [engineRef('monthly_operating_profit_pkr', value)],
      }),
    );
  } else {
    findings.push(
      makeFinding({
        id: 'financial_feasibility:operating_profit',
        claim_key: 'financial:operating_profit',
        category: 'financial',
        direction: 'unavailable',
        title: localized('Operating profit unavailable', 'Operating profit available nahi'),
        description: localized(
          `Monthly operating profit is ${operating.status}; it requires gross profit and monthly fixed operating cost.`,
          `Monthly operating profit ${operating.status} hai; is ke liye gross profit aur fixed operating cost zaroori hain.`,
        ),
        evidence: [engineRef('monthly_operating_profit_pkr', null)],
      }),
    );
  }

  const breakEven = financial.break_even_revenue_pkr;
  if (breakEven.status === 'calculated') {
    const monthlySales =
      grossProfit.status === 'calculated' && grossMargin.status === 'calculated' && grossMargin.value
        ? (grossProfit.value as number) / ((grossMargin.value as number) / 100)
        : null;
    const salesValue =
      typeof numericInputs.monthly_sales_pkr === 'number' ? numericInputs.monthly_sales_pkr : monthlySales;
    const below = salesValue !== null && salesValue < (breakEven.value as number);
    findings.push(
      makeFinding({
        id: 'financial_feasibility:break_even',
        claim_key: 'financial:break_even',
        category: 'financial',
        direction: salesValue === null ? 'neutral' : below ? 'negative' : 'positive',
        title: localized('Break-even monthly revenue', 'Break-even monthly revenue'),
        description: localized(
          `Break-even monthly revenue is PKR ${fmt(breakEven.value as number)}` +
            (salesValue !== null
              ? `; supplied monthly sales of PKR ${fmt(salesValue)} are ${below ? 'below' : 'at or above'} break-even.`
              : '.'),
          `Break-even monthly revenue PKR ${fmt(breakEven.value as number)} hai` +
            (salesValue !== null
              ? `; supplied monthly sales PKR ${fmt(salesValue)} break-even se ${below ? 'neeche' : 'barabar ya upar'} hain.`
              : '.'),
        ),
        evidence: [
          engineRef('break_even_revenue_pkr', breakEven.value),
          engineRef('monthly_sales_pkr', salesValue),
        ],
      }),
    );
  } else {
    findings.push(
      makeFinding({
        id: 'financial_feasibility:break_even',
        claim_key: 'financial:break_even',
        category: 'financial',
        direction: 'unavailable',
        title: localized('Break-even unavailable', 'Break-even available nahi'),
        description: localized(
          `Break-even revenue is ${breakEven.status}; a positive contribution margin and fixed cost are required.`,
          `Break-even revenue ${breakEven.status} hai; positive contribution margin aur fixed cost zaroori hain.`,
        ),
        evidence: [engineRef('break_even_revenue_pkr', null)],
      }),
    );
  }

  const roi = financial.annualized_roi_pct;
  if (roi.status === 'calculated') {
    const value = roi.value as number;
    findings.push(
      makeFinding({
        id: 'financial_feasibility:roi',
        claim_key: 'financial:annualized_roi',
        category: 'investment',
        direction: value > 0 ? 'positive' : value < 0 ? 'negative' : 'neutral',
        title: localized('Annualized operating ROI', 'Annualized operating ROI'),
        description: localized(
          `Annualized operating ROI is ${value}% based on current monthly operating profit; it is not a guaranteed return or payback promise.`,
          `Annualized operating ROI ${value}% hai (current monthly operating profit par base); yeh guaranteed return ya payback promise nahi.`,
        ),
        evidence: [engineRef('annualized_roi_pct', value)],
      }),
    );
  } else {
    findings.push(
      makeFinding({
        id: 'financial_feasibility:roi',
        claim_key: 'financial:annualized_roi',
        category: 'investment',
        direction: 'unavailable',
        title: localized('Annualized ROI unavailable', 'Annualized ROI available nahi'),
        description: localized(
          `Annualized operating ROI is ${roi.status}.`,
          `Annualized operating ROI ${roi.status} hai.`,
        ),
        evidence: [engineRef('annualized_roi_pct', null)],
      }),
    );
  }

  const runway = financial.cash_runway_months;
  if (runway.status === 'calculated') {
    const value = runway.value as number;
    findings.push(
      makeFinding({
        id: 'financial_feasibility:cash_runway',
        claim_key: 'financial:cash_runway',
        category: 'financial',
        direction: 'negative',
        title: localized('Monthly cash burn requires runway', 'Monthly cash burn runway maangta hai'),
        description: localized(
          `Working capital covers ${value} months of the calculated monthly cash burn.`,
          `Working capital calculated monthly cash burn ke ${value} mahine cover karta hai.`,
        ),
        evidence: [engineRef('cash_runway_months', value)],
      }),
    );
  } else if (runway.status === 'not_applicable_positive_or_zero_cashflow') {
    findings.push(
      makeFinding({
        id: 'financial_feasibility:cash_runway',
        claim_key: 'financial:cash_runway',
        category: 'financial',
        direction: 'positive',
        title: localized('Monthly cash flow is positive or zero', 'Monthly cash flow positive ya zero hai'),
        description: localized(
          'Supplied monthly sales cover monthly fixed operating cost and COGS, so no cash-burn runway deficit is calculated.',
          'Supplied monthly sales monthly fixed operating cost aur COGS cover karti hain, is liye cash-burn runway deficit calculate nahi hua.',
        ),
        evidence: [engineRef('cash_runway_months', null)],
      }),
    );
  } else {
    findings.push(
      makeFinding({
        id: 'financial_feasibility:cash_runway',
        claim_key: 'financial:cash_runway',
        category: 'financial',
        direction: 'unavailable',
        title: localized('Cash runway unavailable', 'Cash runway available nahi'),
        description: localized(
          `Cash runway is ${runway.status}; working capital, fixed cost, sales, and COGS are required.`,
          `Cash runway ${runway.status} hai; working capital, fixed cost, sales aur COGS zaroori hain.`,
        ),
        evidence: [engineRef('cash_runway_months', null)],
      }),
    );
  }

  if (projection.status === 'illustrative') {
    const net = projection.monthly_net_cash_flow_pkr as number;
    findings.push(
      makeFinding({
        id: 'financial_feasibility:cash_flow_projection',
        claim_key: 'financial:cash_flow_projection',
        category: 'investment',
        direction: net < 0 ? 'negative' : net > 0 ? 'positive' : 'neutral',
        title: localized('Constant-month cash-flow illustration', 'Constant-month cash-flow illustration'),
        description: localized(
          `Illustrative monthly net cash flow is PKR ${fmt(net)} over ${projection.projected_months} months` +
            (projection.months_to_cash_depletion !== null
              ? `; opening working capital is depleted in month ${projection.months_to_cash_depletion} under constant-month assumptions.`
              : '; opening working capital is not depleted under constant-month assumptions.'),
          `Illustrative monthly net cash flow ${projection.projected_months} mahinon me PKR ${fmt(net)} hai` +
            (projection.months_to_cash_depletion !== null
              ? `; constant-month assumptions par opening working capital month ${projection.months_to_cash_depletion} me khatam ho jata hai.`
              : '; constant-month assumptions par opening working capital khatam nahi hota.'),
        ),
        evidence: [engineRef('monthly_net_cash_flow_pkr', net)],
      }),
    );
  } else {
    findings.push(
      makeFinding({
        id: 'financial_feasibility:cash_flow_projection',
        claim_key: 'financial:cash_flow_projection',
        category: 'investment',
        direction: 'unavailable',
        title: localized('Cash-flow illustration unavailable', 'Cash-flow illustration available nahi'),
        description: localized(
          `The monthly cash-flow illustration is unavailable; missing inputs: ${projection.missing_inputs.join(', ')}.`,
          `Monthly cash-flow illustration available nahi; missing inputs: ${projection.missing_inputs.join(', ')}.`,
        ),
        evidence: [engineRef('monthly_net_cash_flow_pkr', null)],
      }),
    );
  }

  if (financial.missing_inputs.length > 0) {
    const explicitUnavailable = context.financial_inputs_unavailable.length
      ? ` Explicitly marked unavailable: ${context.financial_inputs_unavailable.join(', ')}.`
      : '';
    findings.push(
      makeFinding({
        id: 'financial_feasibility:missing_inputs',
        claim_key: 'financial:missing_inputs',
        category: 'financial',
        direction: 'unavailable',
        title: localized('Required financial inputs are missing', 'Zaroori financial inputs missing hain'),
        description: localized(
          `Missing required inputs: ${financial.missing_inputs.join(', ')}. These values were not imputed.${explicitUnavailable}`,
          `Missing required inputs: ${financial.missing_inputs.join(', ')}. In values ko impute nahi kiya gaya.${explicitUnavailable}`,
        ),
        evidence: [engineRef('missing_inputs', financial.missing_inputs.join(','))],
      }),
    );
  }

  if (financial.invalid_inputs.length > 0) {
    findings.push(
      makeFinding({
        id: 'financial_feasibility:invalid_inputs',
        claim_key: 'financial:invalid_inputs',
        category: 'financial',
        direction: 'negative',
        title: localized('Invalid financial inputs rejected', 'Invalid financial inputs reject hue'),
        description: localized(
          `Invalid inputs were rejected instead of being used: ${financial.invalid_inputs.join(', ')}.`,
          `Invalid inputs use karne ke bajaye reject kiye gaye: ${financial.invalid_inputs.join(', ')}.`,
        ),
        evidence: [engineRef('invalid_inputs', financial.invalid_inputs.join(','))],
      }),
    );
  }

  for (const indicator of financial.risk_indicators) {
    if (!isTriggered(indicator.status)) continue;
    if (indicator.id === 'missing_financial_inputs' || indicator.id === 'unverified_assumptions') continue;
    findings.push(
      makeFinding({
        id: `financial_feasibility:risk:${indicator.id}`,
        claim_key: `financial:risk:${indicator.id}`,
        category: 'risk',
        direction: 'negative',
        title: localized(indicator.label, indicator.label),
        description: localized(indicator.message, indicator.message),
        evidence: [engineRef(`risk_indicators.${indicator.id}`, indicator.observed_value)],
      }),
    );
  }

  const status =
    financial.calculation_status === 'complete'
      ? 'completed'
      : context.financial_inputs_provided.length > 0
        ? 'partial'
        : 'unavailable';

  const summary =
    status === 'completed'
      ? localized(
          `Financial engine (${FINANCIAL_ENGINE_VERSION}) result from user-declared inputs: initial investment PKR ${fmt(financial.initial_investment_pkr.value as number)}, gross margin ${financial.gross_margin_pct.value}%, monthly operating profit PKR ${fmt(financial.monthly_operating_profit_pkr.value as number)}, break-even revenue PKR ${fmt(financial.break_even_revenue_pkr.value as number)}, annualized operating ROI ${financial.annualized_roi_pct.value}%.`,
          `Financial engine (${FINANCIAL_ENGINE_VERSION}) ka nateeja user-declared inputs se: initial investment PKR ${fmt(financial.initial_investment_pkr.value as number)}, gross margin ${financial.gross_margin_pct.value}%, monthly operating profit PKR ${fmt(financial.monthly_operating_profit_pkr.value as number)}, break-even revenue PKR ${fmt(financial.break_even_revenue_pkr.value as number)}, annualized operating ROI ${financial.annualized_roi_pct.value}%.`,
        )
      : status === 'partial'
        ? localized(
            `Itemized financial inputs are incomplete (${context.financial_inputs_provided.length} supplied, missing: ${financial.missing_inputs.join(', ') || 'none'}). Only metrics with complete inputs are reported; nothing is imputed.`,
            `Itemized financial inputs adhooray hain (${context.financial_inputs_provided.length} supplied, missing: ${financial.missing_inputs.join(', ') || 'none'}). Sirf mukammal inputs wale metrics report hue hain; kuch bhi impute nahi kiya gaya.`,
          )
        : localized(
            'No itemized financial inputs are stored for this project. Financial metrics remain unavailable until the entrepreneur supplies them or explicitly marks them unavailable.',
            'Is project ke liye koi itemized financial input store nahi hua. Jab tak entrepreneur inhe supply na kare ya explicitly unavailable mark na kare, financial metrics available nahi rahenge.',
          );

  const engineVersions = [
    FINANCIAL_ENGINE_VERSION,
    `category-registry:${CATEGORY_REGISTRY_VERSION}`,
  ];

  return buildAgentResult({
    descriptor: DESCRIPTOR,
    context,
    status,
    summary,
    findings,
    metrics: {
      initial_investment_pkr: financial.initial_investment_pkr.value,
      monthly_fixed_operating_cost_pkr: financial.monthly_fixed_operating_cost_pkr.value,
      gross_profit_pkr: financial.gross_profit_pkr.value,
      gross_margin_pct: financial.gross_margin_pct.value,
      monthly_operating_profit_pkr: financial.monthly_operating_profit_pkr.value,
      break_even_revenue_pkr: financial.break_even_revenue_pkr.value,
      annualized_roi_pct: financial.annualized_roi_pct.value,
      cash_runway_months: financial.cash_runway_months.value,
      monthly_net_cash_flow_pkr: projection.monthly_net_cash_flow_pkr,
      months_to_cash_depletion: projection.months_to_cash_depletion,
      calculation_status: financial.calculation_status,
      currency: financial.currency,
      provided_input_count: context.financial_inputs_provided.length,
      unavailable_input_count: context.financial_inputs_unavailable.length,
    },
    sections: {
      financial_result: financial,
      cash_flow_projection: projection,
      category: financial.category,
      provided_inputs: context.financial_inputs_provided,
      unavailable_inputs: context.financial_inputs_unavailable,
    },
    limitations: [
      ...BASE_LIMITATIONS,
      ...(financial.missing_inputs.length > 0
        ? [`Missing required inputs were not imputed: ${financial.missing_inputs.join(', ')}.`]
        : []),
      ...(projection.status === 'illustrative'
        ? ['The monthly cash-flow projection is a constant-month illustration with no growth, seasonality, tax, financing, or depreciation.']
        : []),
    ],
    confidence: status === 'unavailable' ? 'unknown' : 'unverified',
    inputRefs: [
      `projects:${context.project.id}:metadata.financial_inputs`,
      `financial_engine:${FINANCIAL_ENGINE_VERSION}`,
      `feasibility_run:${context.feasibility.run_id}`,
      ...(resolution ? [`category_registry:${resolution.category.category_id}`] : []),
    ],
    engineVersions,
  });
}

export const FINANCIAL_FEASIBILITY_MODEL_SPEC: SpecialistModelSpec = {
  task: 'advisory_financial_feasibility',
  systemPrompt:
    'You are the Financial Feasibility AI Agent (financial_feasibility) in a Pakistan-focused SME feasibility advisor. ' +
    'You interpret ONLY the deterministic financial-engine baseline and user-declared inputs in the payload: initial investment, ' +
    'monthly fixed operating cost, gross profit and gross margin, monthly operating profit, break-even revenue, annualized ' +
    'operating ROI, cash runway, and the constant-month cash-flow illustration. Explain which supplied figures are strongest, ' +
    'which are weak or missing, and what the break-even, runway and cash-flow evidence implies. Always state that inputs are ' +
    'user-declared and unverified, missing inputs were not imputed to zero, and annualized ROI is not a guaranteed return. ' +
    'Never invent costs, prices, taxes, financing terms or market benchmarks. ' +
    'Allowed finding categories are financial, investment, risk. ' +
    SPECIALIST_OUTPUT_CONTRACT,
  inputSchema: buildSpecialistInputSchema('financial_feasibility'),
  outputSchema: buildSpecialistOutputSchema(['financial', 'investment', 'risk']),
  allowedCategories: ['financial', 'investment', 'risk'],
  buildPayload: buildSpecialistModelPayload,
};

async function run(context: AdvisoryAgentContext): Promise<SpecialistAgentResult> {
  return executeSpecialistModel({
    descriptor: DESCRIPTOR,
    spec: FINANCIAL_FEASIBILITY_MODEL_SPEC,
    context,
    baseline: runDeterministic(context),
  });
}

export const financialFeasibilityAgent: SpecialistAgent = {
  descriptor: DESCRIPTOR,
  run,
};

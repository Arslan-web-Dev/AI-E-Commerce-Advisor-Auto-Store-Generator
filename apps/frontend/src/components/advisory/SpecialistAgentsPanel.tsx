'use client';

/**
 * Module 6 — Specialist Agent Analysis panel.
 *
 * Renders the persisted `metadata.specialist_agents` block produced by the
 * server-side specialist orchestrator (Market Research, Financial Feasibility,
 * Business Strategy & Advisory analysts). Every finding is evidence-linked and
 * unavailable data stays explicitly unavailable. Older reports without the
 * block show an honest note instead of fabricated content.
 */

export type Language = 'en' | 'ur_roman';

export interface LocalizedTextLike {
  en?: string;
  ur?: string;
  ur_roman?: string;
}

export interface AgentEvidenceRefLike {
  type: string;
  ref: string;
  value: number | string | null;
}

export interface AgentFindingLike {
  id: string;
  claim_key: string;
  category: string;
  direction: string;
  title: LocalizedTextLike;
  description: LocalizedTextLike;
  evidence?: AgentEvidenceRefLike[];
  evidence_based?: boolean;
}

export interface CashFlowProjectionRowLike {
  month: number;
  opening_cash_pkr: number;
  net_cash_flow_pkr: number;
  closing_cash_pkr: number;
}

export interface CashFlowProjectionLike {
  status?: string;
  currency?: string;
  projected_months?: number;
  monthly_net_cash_flow_pkr?: number | null;
  opening_cash_pkr?: number | null;
  months_to_cash_depletion?: number | null;
  rows?: CashFlowProjectionRowLike[];
  missing_inputs?: string[];
  formula?: string;
  assumptions?: string[];
}

export interface SpecialistAgentResultLike {
  agent: { id: string; name: string; role: string; version: string };
  status: string;
  summary: LocalizedTextLike;
  findings: AgentFindingLike[];
  metrics: Record<string, number | string | null>;
  sections: Record<string, unknown>;
  limitations: string[];
  confidence: string;
  error?: { code: string; message: string; attempts: number } | null;
}

export interface SpecialistAgentSectionsLike {
  business_summary?: { text?: LocalizedTextLike; evidence_based?: boolean };
  market_opportunity?: AgentFindingLike[];
  competitor_insights?: AgentFindingLike[];
  demand_insights?: AgentFindingLike[];
  financial_interpretation?: {
    text?: LocalizedTextLike;
    metrics?: Record<string, number | string | null>;
    findings?: AgentFindingLike[];
  };
  location_assessment?: AgentFindingLike | null;
  risks?: AgentFindingLike[];
  strengths_weaknesses?: { strengths?: AgentFindingLike[]; weaknesses?: AgentFindingLike[] };
  recommended_actions?: AgentFindingLike[];
  investment_considerations?: AgentFindingLike[];
  confidence_limitations?: { confidence?: string; limitations?: string[] };
}

export interface SpecialistAgentsMetadataLike {
  orchestration_version?: string;
  status?: string;
  execution?: {
    mode?: string;
    agent_order?: string[];
    attempted?: number;
    completed?: number;
    partial?: number;
    unavailable?: number;
    failed?: number;
    duration_ms?: number;
  };
  agents?: SpecialistAgentResultLike[];
  combined?: {
    findings?: AgentFindingLike[];
    strengths?: AgentFindingLike[];
    risks?: AgentFindingLike[];
    recommended_actions?: AgentFindingLike[];
    metrics?: Record<string, number | string | null>;
    confidence?: string;
    limitations?: string[];
  };
  sections?: SpecialistAgentSectionsLike;
  provenance?: {
    deterministic?: boolean;
    provider?: string;
    orchestration_version?: string;
    context_version?: string;
    input_refs?: string[];
    engine_versions?: string[];
    agent_versions?: Record<string, string>;
    executed_agents?: string[];
    failed_agents?: string[];
    unavailable_agents?: string[];
  };
  errors?: Array<{ agent_id: string; code: string; message: string; attempts: number }>;
  duplicate_claims_removed?: number;
}

const COPY = {
  en: {
    heading: 'Specialist Agent Analysis',
    subheading: 'Three deterministic, evidence-linked specialist analysts run in parallel over the stored project context. They never invent data and never call an external model.',
    missing: 'Specialist agent analysis is not stored for this report. Regenerate the advisory report to include specialist findings.',
    businessSummary: 'Business Summary',
    evidenceBased: 'Evidence-based',
    notEvidenceBased: 'Not evidence-based',
    agents: 'Specialist Agents',
    marketOpportunity: 'Market Opportunity',
    competitorInsights: 'Competitor Insights',
    demandInsights: 'Demand Insights',
    financialInterpretation: 'Financial Interpretation',
    locationAssessment: 'Location Assessment',
    risks: 'Specialist Risks',
    strengthsWeaknesses: 'Strengths & Weaknesses',
    strengths: 'Strengths',
    weaknesses: 'Weaknesses',
    recommendedActions: 'Recommended Actions',
    investment: 'Investment Considerations',
    confidenceLimitations: 'Confidence & Limitations',
    provenance: 'Provenance',
    cashFlow: 'Monthly Cash Flow Illustration',
    cashFlowUnavailable: 'Monthly cash-flow illustration unavailable.',
    missingInputs: 'Missing inputs (not imputed)',
    formula: 'Formula',
    assumptions: 'Assumptions',
    month: 'Month',
    opening: 'Opening cash',
    net: 'Net cash flow',
    closing: 'Closing cash',
    monthlyNet: 'Monthly net cash flow',
    depletion: 'Months to cash depletion',
    none: 'No findings were produced for this section.',
    noLimitations: 'No limitations disclosed.',
    noStrengths: 'No evidence-backed strengths found.',
    noWeaknesses: 'No evidence-backed weaknesses found.',
    noActions: 'No recommended actions available.',
    noLocation: 'No location assessment available.',
    noSummary: 'No summary available.',
    orchestrationStatus: 'Orchestration',
    confidence: 'Confidence',
    mode: 'Execution',
    order: 'Agent order',
    version: 'Version',
    provider: 'Provider',
    contextVersion: 'Context version',
    engineVersions: 'Engine versions',
    duplicateClaims: 'Duplicate claims removed',
    errors: 'Agent errors',
    evidence: 'Evidence',
    unavailable: 'Unavailable',
    nonNumeric: 'Unavailable',
    duration: 'Duration',
  },
  ur_roman: {
    heading: 'Specialist Agent Analysis',
    subheading: 'Teen deterministic, evidence se juri specialist analyses stored project context par parallel chalti hain. Yeh data khud nahi banati aur koi external model call nahi karti.',
    missing: 'Is report ke liye specialist agent analysis store nahi hui. Specialist findings ke liye advisory report dobara generate karein.',
    businessSummary: 'Business Khulasa',
    evidenceBased: 'Evidence par mabni',
    notEvidenceBased: 'Evidence par mabni nahi',
    agents: 'Specialist Agents',
    marketOpportunity: 'Market Mauqa',
    competitorInsights: 'Competitors Ki Maloomat',
    demandInsights: 'Demand Ki Maloomat',
    financialInterpretation: 'Financial Tashreeh',
    locationAssessment: 'Jagah Ka Jaiza',
    risks: 'Specialist Khatre',
    strengthsWeaknesses: 'Khoobiyan aur Kamzoriyan',
    strengths: 'Khoobiyan',
    weaknesses: 'Kamzoriyan',
    recommendedActions: 'Tajweez Kardah Actions',
    investment: 'Sarmaya Kari Ke Pehlu',
    confidenceLimitations: 'Confidence aur Hudood',
    provenance: 'Provenance',
    cashFlow: 'Mahana Cash Flow Andaza',
    cashFlowUnavailable: 'Mahana cash-flow andaza available nahi.',
    missingInputs: 'Missing inputs (impute nahi kiye gaye)',
    formula: 'Formula',
    assumptions: 'Farziyat',
    month: 'Mahina',
    opening: 'Opening cash',
    net: 'Net cash flow',
    closing: 'Closing cash',
    monthlyNet: 'Mahana net cash flow',
    depletion: 'Cash khatam hone ke mahine',
    none: 'Is hisse ke liye koi finding nahi bani.',
    noLimitations: 'Koi hudood disclose nahi hui.',
    noStrengths: 'Koi evidence wali khoobi nahi mili.',
    noWeaknesses: 'Koi evidence wali kamzori nahi mili.',
    noActions: 'Koi tajweez kardah action available nahi.',
    noLocation: 'Jagah ka koi jaiza available nahi.',
    noSummary: 'Koi khulasa available nahi.',
    orchestrationStatus: 'Orchestration',
    confidence: 'Confidence',
    mode: 'Execution',
    order: 'Agent order',
    version: 'Version',
    provider: 'Provider',
    contextVersion: 'Context version',
    engineVersions: 'Engine versions',
    duplicateClaims: 'Duplicate claims remove',
    errors: 'Agent errors',
    evidence: 'Evidence',
    unavailable: 'Available nahi',
    nonNumeric: 'Available nahi',
    duration: 'Duration',
  },
} as const;

const FINANCIAL_METRIC_LABELS: Record<string, { en: string; ur_roman: string }> = {
  initial_investment_pkr: { en: 'Initial investment (PKR)', ur_roman: 'Ibtidai sarmaya kari (PKR)' },
  monthly_fixed_operating_cost_pkr: { en: 'Monthly fixed operating cost (PKR)', ur_roman: 'Mahana fixed operating cost (PKR)' },
  gross_profit_pkr: { en: 'Monthly gross profit (PKR)', ur_roman: 'Mahana gross profit (PKR)' },
  gross_margin_pct: { en: 'Gross margin (%)', ur_roman: 'Gross margin (%)' },
  monthly_operating_profit_pkr: { en: 'Monthly operating profit (PKR)', ur_roman: 'Mahana operating profit (PKR)' },
  break_even_revenue_pkr: { en: 'Break-even revenue (PKR)', ur_roman: 'Break-even revenue (PKR)' },
  annualized_roi_pct: { en: 'Annualized ROI (%)', ur_roman: 'Annualized ROI (%)' },
  cash_runway_months: { en: 'Cash runway (months)', ur_roman: 'Cash runway (mahine)' },
  monthly_net_cash_flow_pkr: { en: 'Monthly net cash flow (PKR)', ur_roman: 'Mahana net cash flow (PKR)' },
  months_to_cash_depletion: { en: 'Months to cash depletion', ur_roman: 'Cash khatam hone ke mahine' },
  provided_input_count: { en: 'Provided inputs', ur_roman: 'Supplied inputs' },
  unavailable_input_count: { en: 'Marked unavailable', ur_roman: 'Unavailable mark kiye gaye' },
};

function localized(value: unknown, language: Language): string {
  if (!value || typeof value !== 'object') return '';
  const record = value as LocalizedTextLike;
  if (language === 'ur_roman') return record.ur_roman ?? record.ur ?? record.en ?? '';
  return record.en ?? '';
}

function metricLabel(key: string, language: Language): string {
  const known = FINANCIAL_METRIC_LABELS[key];
  if (known) return known[language];
  return key.replace(/_/g, ' ');
}

function formatMetricValue(key: string, value: number | string | null, language: Language): string {
  if (value === null || value === undefined) return COPY[language].nonNumeric;
  if (typeof value === 'number') {
    const formatted = Number.isInteger(value) ? value.toLocaleString('en-PK') : value.toLocaleString('en-PK', { maximumFractionDigits: 2 });
    return formatted;
  }
  return String(value);
}

function formatAmount(value: number | null | undefined, language: Language): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return COPY[language].unavailable;
  return value.toLocaleString('en-PK', { maximumFractionDigits: 2 });
}

function directionTone(direction: string): string {
  switch (direction) {
    case 'positive':
      return 'border-success/30 bg-success/10 text-success';
    case 'negative':
      return 'border-destructive/40 bg-destructive/10 text-destructive';
    case 'unavailable':
      return 'border-border bg-muted/50 text-muted-foreground';
    default:
      return 'border-info/30 bg-info/10 text-info';
  }
}

function statusTone(status: string): string {
  switch (status) {
    case 'completed':
      return 'bg-success/15 text-success';
    case 'partial':
      return 'bg-warning/15 text-warning';
    case 'failed':
      return 'bg-destructive/15 text-destructive';
    default:
      return 'bg-muted text-muted-foreground';
  }
}

function directionLabel(direction: string, language: Language): string {
  const map: Record<string, { en: string; ur_roman: string }> = {
    positive: { en: 'Positive', ur_roman: 'Musbat' },
    negative: { en: 'Risk', ur_roman: 'Khatra' },
    neutral: { en: 'Neutral', ur_roman: 'Neutral' },
    unavailable: { en: 'Unavailable', ur_roman: 'Available nahi' },
  };
  return map[direction]?.[language] ?? direction;
}

function FindingCard({ finding, language }: { finding: AgentFindingLike; language: Language }) {
  const copy = COPY[language];
  const evidence = Array.isArray(finding.evidence) ? finding.evidence : [];
  return (
    <li className={`rounded-lg border p-4 ${directionTone(finding.direction)}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{localized(finding.title, language)}</span>
        <span className="rounded-full bg-card/60 px-2 py-0.5 text-xs font-medium uppercase tracking-wide">
          {directionLabel(finding.direction, language)}
        </span>
      </div>
      <p className="mt-2 text-sm">{localized(finding.description, language)}</p>
      {evidence.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {evidence.map((ref, index) => (
            <span
              key={`${finding.id}-evidence-${index}`}
              className="rounded-md bg-card/60 px-2 py-1 text-xs text-muted-foreground"
              title={`${copy.evidence}: ${ref.type}`}
            >
              {ref.ref}
              {ref.value !== null && ref.value !== undefined ? ` = ${ref.value}` : ''}
            </span>
          ))}
        </div>
      )}
    </li>
  );
}

function FindingList({
  heading,
  findings,
  language,
  emptyText,
}: {
  heading: string;
  findings: AgentFindingLike[];
  language: Language;
  emptyText?: string;
}) {
  const copy = COPY[language];
  return (
    <article className="rounded-xl border border-border bg-card p-6 shadow-sm">
      <h3 className="mb-4 text-sm font-bold uppercase tracking-wider text-muted-foreground">{heading}</h3>
      {findings.length > 0 ? (
        <ul className="space-y-3">
          {findings.map((finding) => (
            <FindingCard key={finding.id} finding={finding} language={language} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{emptyText ?? copy.none}</p>
      )}
    </article>
  );
}

function CashFlowTable({ projection, language }: { projection: CashFlowProjectionLike; language: Language }) {
  const copy = COPY[language];
  if (projection.status !== 'illustrative' || !Array.isArray(projection.rows) || projection.rows.length === 0) {
    const missing = projection.missing_inputs ?? [];
    return (
      <div className="rounded-lg border border-border bg-background p-4 text-sm text-muted-foreground">
        <p>{copy.cashFlowUnavailable}</p>
        {missing.length > 0 && (
          <p className="mt-2 text-xs">
            {copy.missingInputs}: {missing.join(', ')}
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-border bg-background p-4">
      <div className="mb-3 flex flex-wrap gap-3 text-sm">
        <span className="rounded-md bg-muted px-2.5 py-1">
          {copy.monthlyNet}: <strong>{formatAmount(projection.monthly_net_cash_flow_pkr, language)} {projection.currency ?? 'PKR'}</strong>
        </span>
        <span className="rounded-md bg-muted px-2.5 py-1">
          {copy.depletion}: <strong>{projection.months_to_cash_depletion === null || projection.months_to_cash_depletion === undefined ? copy.unavailable : projection.months_to_cash_depletion}</strong>
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-left text-sm">
          <thead>
            <tr className="border-b border-border text-xs uppercase tracking-wider text-muted-foreground">
              <th className="py-2 pr-3">{copy.month}</th>
              <th className="py-2 pr-3">{copy.opening}</th>
              <th className="py-2 pr-3">{copy.net}</th>
              <th className="py-2">{copy.closing}</th>
            </tr>
          </thead>
          <tbody>
            {projection.rows.map((row) => (
              <tr key={row.month} className="border-b border-border/60 last:border-0">
                <td className="py-2 pr-3 font-medium text-foreground">{row.month}</td>
                <td className="py-2 pr-3 text-muted-foreground">{formatAmount(row.opening_cash_pkr, language)}</td>
                <td className={`py-2 pr-3 ${row.net_cash_flow_pkr < 0 ? 'text-destructive' : 'text-foreground'}`}>
                  {formatAmount(row.net_cash_flow_pkr, language)}
                </td>
                <td className="py-2 text-muted-foreground">{formatAmount(row.closing_cash_pkr, language)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {projection.formula && (
        <p className="mt-3 text-xs text-muted-foreground">{copy.formula}: {projection.formula}</p>
      )}
      {Array.isArray(projection.assumptions) && projection.assumptions.length > 0 && (
        <div className="mt-2 text-xs text-muted-foreground">
          <span className="font-semibold">{copy.assumptions}:</span>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {projection.assumptions.map((line, index) => (
              <li key={`assumption-${index}`}>{line}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function readCashFlow(agent: SpecialistAgentResultLike | undefined): CashFlowProjectionLike | null {
  if (!agent || !agent.sections) return null;
  const value = agent.sections.cash_flow_projection;
  if (!value || typeof value !== 'object') return null;
  return value as CashFlowProjectionLike;
}

export default function SpecialistAgentsPanel({
  specialistAgents,
  language,
}: {
  specialistAgents?: SpecialistAgentsMetadataLike | null;
  language: Language;
}) {
  const copy = COPY[language];
  const data = specialistAgents ?? null;
  const agents = Array.isArray(data?.agents) ? data?.agents ?? [] : [];
  const sections = data?.sections ?? {};
  const combined = data?.combined ?? {};
  const provenance = data?.provenance;

  return (
    <section className="space-y-4" aria-labelledby="specialist-agents-heading">
      <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 id="specialist-agents-heading" className="text-lg font-bold text-foreground">{copy.heading}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{copy.subheading}</p>
          </div>
          {data && (
            <div className="flex flex-wrap gap-2 text-xs">
              <span className={`rounded-full px-2.5 py-1 font-medium ${statusTone(data.status ?? 'unavailable')}`}>
                {copy.orchestrationStatus}: {data.status ?? 'unavailable'}
              </span>
              <span className="rounded-full bg-muted px-2.5 py-1 font-medium text-muted-foreground">
                {copy.confidence}: {sections.confidence_limitations?.confidence ?? combined.confidence ?? 'unknown'}
              </span>
            </div>
          )}
        </div>

        {!data ? (
          <p className="mt-4 rounded-lg bg-background p-4 text-sm text-muted-foreground">{copy.missing}</p>
        ) : (
          <p className="mt-4 whitespace-pre-wrap rounded-lg bg-background p-4 text-sm leading-6 text-foreground">
            {localized(sections.business_summary?.text, language) || copy.noSummary}
          </p>
        )}
      </div>

      {data && (
        <>
          {sections.business_summary && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className={`rounded-full px-2.5 py-1 font-medium ${sections.business_summary.evidence_based ? 'bg-success/15 text-success' : 'bg-muted text-muted-foreground'}`}>
                {sections.business_summary.evidence_based ? copy.evidenceBased : copy.notEvidenceBased}
              </span>
            </div>
          )}

          {agents.length > 0 && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {agents.map((result) => (
                <article key={result.agent.id} className="rounded-xl border border-border bg-card p-5 shadow-sm">
                  <div className="mb-2 flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-foreground">{result.agent.name}</h3>
                      <p className="text-xs text-muted-foreground">{result.agent.version} · {result.agent.id}</p>
                    </div>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusTone(result.status)}`}>
                      {result.status}
                    </span>
                  </div>
                  <p className="mb-3 text-xs text-muted-foreground">{result.agent.role}</p>
                  <p className="text-sm text-foreground">{localized(result.summary, language)}</p>
                  <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">
                    <span className="rounded-md bg-muted px-2 py-0.5">
                      {copy.confidence}: {result.confidence}
                    </span>
                    <span className="rounded-md bg-muted px-2 py-0.5">
                      {result.findings.length} {language === 'en' ? 'finding(s)' : 'finding(s)'}
                    </span>
                  </div>
                  {result.status === 'failed' && result.error && (
                    <div className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive" role="alert">
                      {result.error.code} ({result.error.attempts} {language === 'en' ? 'attempt(s)' : 'attempt(s)'}): {result.error.message}
                    </div>
                  )}
                  {result.limitations.length > 0 && (
                    <ul className="mt-3 list-disc space-y-1 pl-4 text-xs text-muted-foreground">
                      {result.limitations.map((line, index) => (
                        <li key={`${result.agent.id}-limitation-${index}`}>{line}</li>
                      ))}
                    </ul>
                  )}
                </article>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <FindingList
              heading={copy.demandInsights}
              findings={sections.demand_insights ?? []}
              language={language}
            />
            <FindingList
              heading={copy.competitorInsights}
              findings={sections.competitor_insights ?? []}
              language={language}
            />
            <FindingList
              heading={copy.marketOpportunity}
              findings={sections.market_opportunity ?? []}
              language={language}
            />
            <article className="rounded-xl border border-border bg-card p-6 shadow-sm">
              <h3 className="mb-4 text-sm font-bold uppercase tracking-wider text-muted-foreground">{copy.locationAssessment}</h3>
              {sections.location_assessment ? (
                <ul className="space-y-3">
                  <FindingCard finding={sections.location_assessment} language={language} />
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{copy.noLocation}</p>
              )}
            </article>
          </div>

          <article className="rounded-xl border border-border bg-card p-6 shadow-sm">
            <h3 className="mb-4 text-sm font-bold uppercase tracking-wider text-muted-foreground">{copy.financialInterpretation}</h3>
            <p className="mb-4 whitespace-pre-wrap text-sm leading-6 text-foreground">
              {localized(sections.financial_interpretation?.text, language) || copy.noSummary}
            </p>
            {sections.financial_interpretation?.metrics && Object.keys(sections.financial_interpretation.metrics).length > 0 && (
              <dl className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {Object.entries(sections.financial_interpretation.metrics).map(([key, value]) => (
                  <div key={key} className="rounded-lg border border-border bg-background p-3">
                    <dt className="text-xs text-muted-foreground">{metricLabel(key, language)}</dt>
                    <dd className="mt-1 font-semibold text-foreground">{formatMetricValue(key, value, language)}</dd>
                  </div>
                ))}
              </dl>
            )}
            {(() => {
              const financialAgent = agents.find((result) => result.agent.id === 'financial_feasibility');
              const projection = readCashFlow(financialAgent);
              if (!projection) return null;
              return (
                <div className="mb-4">
                  <h4 className="mb-2 text-sm font-semibold text-foreground">{copy.cashFlow}</h4>
                  <CashFlowTable projection={projection} language={language} />
                </div>
              );
            })()}
            {sections.financial_interpretation?.findings?.length ? (
              <ul className="space-y-3">
                {sections.financial_interpretation.findings.map((finding) => (
                  <FindingCard key={finding.id} finding={finding} language={language} />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{copy.none}</p>
            )}
          </article>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <FindingList
              heading={copy.investment}
              findings={sections.investment_considerations ?? []}
              language={language}
            />
            <FindingList
              heading={copy.risks}
              findings={sections.risks ?? combined.risks ?? []}
              language={language}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <article className="rounded-xl border border-border bg-card p-6 shadow-sm">
              <h3 className="mb-4 text-sm font-bold uppercase tracking-wider text-muted-foreground">{copy.strengthsWeaknesses}</h3>
              <div className="space-y-4">
                <div>
                  <h4 className="mb-2 text-sm font-semibold text-success">{copy.strengths}</h4>
                  {(sections.strengths_weaknesses?.strengths ?? []).length ? (
                    <ul className="space-y-3">
                      {(sections.strengths_weaknesses?.strengths ?? []).map((finding) => (
                        <FindingCard key={finding.id} finding={finding} language={language} />
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">{copy.noStrengths}</p>
                  )}
                </div>
                <div>
                  <h4 className="mb-2 text-sm font-semibold text-destructive">{copy.weaknesses}</h4>
                  {(sections.strengths_weaknesses?.weaknesses ?? []).length ? (
                    <ul className="space-y-3">
                      {(sections.strengths_weaknesses?.weaknesses ?? []).map((finding) => (
                        <FindingCard key={finding.id} finding={finding} language={language} />
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">{copy.noWeaknesses}</p>
                  )}
                </div>
              </div>
            </article>
            <FindingList
              heading={copy.recommendedActions}
              findings={sections.recommended_actions ?? combined.recommended_actions ?? []}
              language={language}
              emptyText={copy.noActions}
            />
          </div>

          <article className="rounded-xl border border-border bg-card p-6 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">{copy.confidenceLimitations}</h3>
              <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
                {copy.confidence}: {sections.confidence_limitations?.confidence ?? combined.confidence ?? 'unknown'}
              </span>
            </div>
            {(() => {
              const limitations = sections.confidence_limitations?.limitations ?? combined.limitations ?? [];
              return limitations.length > 0 ? (
                <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                  {limitations.map((line, index) => (
                    <li key={`combined-limitation-${index}`}>{line}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{copy.noLimitations}</p>
              );
            })()}
          </article>

          <article className="rounded-xl border border-border bg-card p-6 text-xs text-muted-foreground shadow-sm">
            <h3 className="mb-3 text-sm font-bold uppercase tracking-wider text-muted-foreground">{copy.provenance}</h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <span>{copy.version}: <strong className="text-foreground">{data.orchestration_version ?? provenance?.orchestration_version ?? 'unknown'}</strong></span>
              <span>{copy.contextVersion}: <strong className="text-foreground">{provenance?.context_version ?? 'unknown'}</strong></span>
              <span>{copy.provider}: <strong className="text-foreground">{provenance?.provider ?? 'deterministic_rules'}</strong></span>
              <span>{copy.mode}: <strong className="text-foreground">{data.execution?.mode ?? 'parallel'}</strong></span>
              <span>{copy.order}: <strong className="text-foreground">{(data.execution?.agent_order ?? []).join(' → ') || '-'}</strong></span>
              <span>{copy.duration}: <strong className="text-foreground">{data.execution?.duration_ms ?? 0} ms</strong></span>
              <span>{copy.duplicateClaims}: <strong className="text-foreground">{data.duplicate_claims_removed ?? 0}</strong></span>
            </div>
            {provenance?.engine_versions?.length ? (
              <p className="mt-2">{copy.engineVersions}: {provenance.engine_versions.join(', ')}</p>
            ) : null}
            {provenance?.agent_versions && Object.keys(provenance.agent_versions).length > 0 && (
              <p className="mt-1">
                {Object.entries(provenance.agent_versions).map(([id, version]) => `${id} ${version}`).join(' · ')}
              </p>
            )}
            {data.errors && data.errors.length > 0 && (
              <div className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-destructive">
                <p className="font-semibold">{copy.errors}</p>
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  {data.errors.map((entry, index) => (
                    <li key={`agent-error-${index}`}>
                      {entry.agent_id}: {entry.code} ({entry.attempts} {language === 'en' ? 'attempt(s)' : 'attempt(s)'}) — {entry.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </article>
        </>
      )}
    </section>
  );
}

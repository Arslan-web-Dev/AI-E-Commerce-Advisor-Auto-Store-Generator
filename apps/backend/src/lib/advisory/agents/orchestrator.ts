/**
 * Module 6 — specialist agent orchestrator.
 *
 * Responsibilities (all deterministic, no provider call in this module):
 *   - refuse to invoke agents when the validated context is incomplete
 *   - dispatch the independent specialists in parallel and keep a stable order
 *   - validate every agent result against the shared contract
 *   - retry retryable agent errors with a bounded attempt count
 *   - isolate failures so one failing agent never removes the other findings
 *   - merge findings, remove duplicate claims, and preserve provenance
 *   - build the structured advisory sections consumed by persistence and UI
 *
 * Specialists may optionally run model inference internally (see
 * model-execution.ts); this orchestrator only validates and aggregates their
 * declared provenance and never turns deterministic fallback into model success.
 */
import {
  AGENT_ORCHESTRATION_VERSION,
  type AdvisoryAgentCombinedResult,
  type AdvisoryAgentContext,
  type AdvisoryAgentOrchestrationProvenance,
  type AdvisoryAgentOrchestrationResult,
  type AdvisoryAgentSections,
  type AgentConfidence,
  type AgentDescriptor,
  type AgentFinding,
  type AgentId,
  type SpecialistAgent,
  type SpecialistAgentResult,
} from './types';
import { validateAdvisoryAgentContext } from './context';
import { CONFIDENCE_RANK, weakestConfidence } from './helpers';
import { marketResearchAgent } from './market-research';
import { financialFeasibilityAgent } from './financial-feasibility';
import { businessStrategyAgent } from './business-strategy';

export const DEFAULT_AGENT_ORDER: readonly AgentId[] = [
  'market_research',
  'financial_feasibility',
  'business_strategy',
];

export const DEFAULT_SPECIALIST_AGENTS: readonly SpecialistAgent[] = [
  marketResearchAgent,
  financialFeasibilityAgent,
  businessStrategyAgent,
];

const VALID_STATUS = new Set(['completed', 'partial', 'unavailable', 'failed']);
const VALID_CATEGORIES = new Set([
  'market',
  'demand',
  'competition',
  'location',
  'financial',
  'investment',
  'risk',
  'strategy',
]);
const VALID_DIRECTIONS = new Set(['positive', 'negative', 'neutral', 'unavailable']);
const VALID_CONFIDENCE = new Set(['high', 'medium', 'low', 'unverified', 'unknown']);
const VALID_EVIDENCE_TYPES = new Set([
  'stored_feature',
  'financial_engine',
  'risk_engine',
  'action_matrix',
  'project_input',
  'feasibility_run',
]);

/** Error a specialist can throw; only retryable errors are attempted again. */
export class AgentExecutionError extends Error {
  code: string;
  retryable: boolean;

  constructor(message: string, options: { code?: string; retryable?: boolean } = {}) {
    super(message);
    this.name = 'AgentExecutionError';
    this.code = options.code ?? 'agent_error';
    this.retryable = options.retryable === true;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isLocalized(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    typeof value.en === 'string' &&
    value.en.trim().length > 0 &&
    typeof value.ur_roman === 'string' &&
    value.ur_roman.trim().length > 0
  );
}

export function validateSpecialistAgentResult(
  agentId: AgentId,
  raw: unknown,
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!isRecord(raw)) return { valid: false, errors: ['Agent result must be an object.'] };

  const agent = raw.agent;
  if (!isRecord(agent)) {
    errors.push('agent descriptor is required.');
  } else {
    if (agent.id !== agentId) errors.push('agent.id does not match the dispatched specialist.');
    for (const field of ['name', 'role', 'version'] as const) {
      if (typeof agent[field] !== 'string' || (agent[field] as string).trim() === '') {
        errors.push(`agent.${field} is required.`);
      }
    }
  }

  if (typeof raw.status !== 'string' || !VALID_STATUS.has(raw.status)) {
    errors.push('status is invalid.');
  }
  if (!isLocalized(raw.summary)) errors.push('summary must contain non-empty en and ur_roman text.');

  if (!Array.isArray(raw.findings)) {
    errors.push('findings must be an array.');
  } else {
    raw.findings.forEach((finding, index) => {
      if (!isRecord(finding)) {
        errors.push(`findings[${index}] must be an object.`);
        return;
      }
      for (const field of ['id', 'claim_key'] as const) {
        if (typeof finding[field] !== 'string' || (finding[field] as string).trim() === '') {
          errors.push(`findings[${index}].${field} is required.`);
        }
      }
      if (typeof finding.category !== 'string' || !VALID_CATEGORIES.has(finding.category)) {
        errors.push(`findings[${index}].category is invalid.`);
      }
      if (typeof finding.direction !== 'string' || !VALID_DIRECTIONS.has(finding.direction)) {
        errors.push(`findings[${index}].direction is invalid.`);
      }
      if (!isLocalized(finding.title) || !isLocalized(finding.description)) {
        errors.push(`findings[${index}] must contain en and ur_roman title/description.`);
      }
      if (!Array.isArray(finding.evidence)) {
        errors.push(`findings[${index}].evidence must be an array.`);
      } else {
        finding.evidence.forEach((ref, refIndex) => {
          if (!isRecord(ref) || typeof ref.type !== 'string' || !VALID_EVIDENCE_TYPES.has(ref.type)) {
            errors.push(`findings[${index}].evidence[${refIndex}].type is invalid.`);
          } else if (typeof ref.ref !== 'string' || ref.ref.trim() === '') {
            errors.push(`findings[${index}].evidence[${refIndex}].ref is required.`);
          }
        });
      }
    });
  }

  if (!isRecord(raw.metrics)) errors.push('metrics must be an object.');
  if (!isRecord(raw.sections)) errors.push('sections must be an object.');
  if (!Array.isArray(raw.limitations) || raw.limitations.some((line) => typeof line !== 'string')) {
    errors.push('limitations must be an array of strings.');
  }
  if (typeof raw.confidence !== 'string' || !VALID_CONFIDENCE.has(raw.confidence)) {
    errors.push('confidence is invalid.');
  }
  if (!isRecord(raw.provenance)) {
    errors.push('provenance is required.');
  } else {
    const provenance = raw.provenance;
    if (typeof provenance.deterministic !== 'boolean') {
      errors.push('provenance.deterministic must be a boolean.');
    }
    if (typeof provenance.provider !== 'string' || provenance.provider.trim() === '') {
      errors.push('provenance.provider is required.');
    }
    if (provenance.deterministic === false) {
      const provider = typeof provenance.provider === 'string' ? provenance.provider : '';
      const model = typeof provenance.model === 'string' ? provenance.model.trim() : '';
      if (provider === 'deterministic_rules' || provider === 'rule_fallback') {
        errors.push('non-deterministic provenance requires a real AI provider.');
      }
      if (!model || model === 'deterministic') {
        errors.push('non-deterministic provenance requires the executed model name.');
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

function failedAgentResult(
  descriptor: AgentDescriptor,
  code: string,
  attempts: number,
  context: AdvisoryAgentContext,
): SpecialistAgentResult {
  return {
    agent: descriptor,
    status: 'failed',
    summary: {
      en: 'This specialist agent failed and produced no findings.',
      ur_roman: 'Yeh specialist agent fail ho gaya aur koi finding nahi bani.',
    },
    findings: [],
    metrics: {},
    sections: {},
    limitations: ['Agent execution failed; no conclusion was produced by this specialist.'],
    confidence: 'unknown',
    provenance: {
      deterministic: true,
      provider: 'deterministic_rules',
      context_version: context.context_version,
      input_refs: [],
      engine_versions: [],
    },
    error: {
      code,
      message: `Specialist agent failed after ${attempts} attempt(s) (${code}).`,
      attempts,
    },
  };
}

function errorCodeOf(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && /^[a-z0-9_]{1,64}$/.test(code)) return code;
  }
  return 'agent_error';
}

function isRetryableError(error: unknown): boolean {
  return Boolean(
    error && typeof error === 'object' && 'retryable' in error && (error as { retryable?: unknown }).retryable === true,
  );
}

function delay(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function executeAgent(
  agent: SpecialistAgent,
  context: AdvisoryAgentContext,
  maxAttempts: number,
  retryDelayMs: number,
): Promise<SpecialistAgentResult> {
  let attempts = 0;
  let lastCode = 'agent_error';
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    attempts = attempt;
    try {
      const raw = await agent.run(context);
      const validation = validateSpecialistAgentResult(agent.descriptor.id, raw);
      if (!validation.valid) {
        lastCode = 'invalid_agent_output';
        return failedAgentResult(agent.descriptor, lastCode, attempt, context);
      }
      return raw as SpecialistAgentResult;
    } catch (error) {
      lastCode = errorCodeOf(error);
      if (!isRetryableError(error) || attempt >= maxAttempts) break;
      await delay(retryDelayMs);
    }
  }
  return failedAgentResult(agent.descriptor, lastCode, attempts, context);
}

function sanitizeRetryDelay(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 25;
  return Math.min(250, Math.max(0, Math.floor(value)));
}

function sanitizeMaxAttempts(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 2;
  return Math.min(3, Math.max(1, Math.floor(value)));
}

export interface OrchestrateAdvisoryAgentsOptions {
  /** Override the specialist set (tests inject failing or duplicate-claiming agents). */
  agents?: readonly SpecialistAgent[];
  /** Maximum attempts per specialist for retryable errors (1-3, default 2). */
  maxAttempts?: number;
  /** Delay between retryable attempts in milliseconds (0-250, default 25). */
  retryDelayMs?: number;
  /** Clock injection for deterministic execution durations. */
  now?: () => number;
  /** Observability hook; failures inside it are ignored. */
  onAgentSettled?: (result: SpecialistAgentResult) => void;
}

function emptyCombined(): AdvisoryAgentCombinedResult {
  return {
    findings: [],
    strengths: [],
    risks: [],
    recommended_actions: [],
    metrics: {},
    confidence: 'unknown',
    limitations: [],
  };
}

function buildSections(
  context: AdvisoryAgentContext,
  agents: SpecialistAgentResult[],
  combined: AdvisoryAgentCombinedResult,
): AdvisoryAgentSections {
  const score = context.feasibility.score_value;
  const classification = context.feasibility.classification;
  const scoringMode = context.feasibility.scoring_mode;
  const combinedRisk = context.risk_evaluation?.combinedRiskLevel ?? 'unavailable';
  const evidenceBased = score !== null;

  const businessSummary = evidenceBased
    ? {
        text: {
          en: `Stored feasibility run reports score ${score} (${classification ?? 'unclassified'}) using ${scoringMode ?? 'unknown'} scoring with combined risk ${combinedRisk}. This summary uses stored analysis only and is not a guarantee of success.`,
          ur_roman: `Stored feasibility run score ${score} (${classification ?? 'unclassified'}) ${scoringMode ?? 'unknown'} scoring ke saath report karta hai, combined risk ${combinedRisk}. Yeh khulasa sirf stored analysis par mabni hai aur kamyabi ki guarantee nahi.`,
        },
        evidence_based: true,
      }
    : {
        text: {
          en: 'No usable feasibility score is stored yet. Specialist findings remain unavailable until collection, feature processing, and feasibility analysis complete.',
          ur_roman: 'Abhi koi usable feasibility score store nahi hua. Jab tak collection, feature processing aur feasibility analysis mukammal na ho, specialist findings available nahi rahengi.',
        },
        evidence_based: false,
      };

  const financialAgent = agents.find((result) => result.agent.id === 'financial_feasibility');
  const financialUsable = financialAgent && financialAgent.status !== 'failed';
  const financialFindings = financialUsable
    ? financialAgent.findings.filter(
        (finding) => finding.category === 'financial' || finding.category === 'investment',
      )
    : [];

  const locationFinding =
    combined.findings.find((finding) => finding.claim_key === 'location:spatial_recommendation') ?? null;

  return {
    business_summary: businessSummary,
    market_opportunity: combined.findings.filter(
      (finding) => finding.category === 'market' || finding.category === 'demand',
    ),
    competitor_insights: combined.findings.filter((finding) => finding.category === 'competition'),
    demand_insights: combined.findings.filter((finding) => finding.category === 'demand'),
    financial_interpretation: {
      text: financialUsable
        ? financialAgent.summary
        : {
            en: 'Financial interpretation is unavailable because the financial specialist did not complete.',
            ur_roman: 'Financial interpretation available nahi kyunki financial specialist mukammal nahi hua.',
          },
      metrics: financialUsable ? financialAgent.metrics : {},
      findings: financialFindings,
    },
    location_assessment: locationFinding,
    risks: combined.risks,
    strengths_weaknesses: {
      strengths: combined.strengths,
      weaknesses: combined.risks,
    },
    recommended_actions: combined.recommended_actions,
    investment_considerations: combined.findings.filter((finding) => finding.category === 'investment'),
    confidence_limitations: {
      confidence: combined.confidence,
      limitations: combined.limitations,
    },
  };
}

function invalidContextResult(
  agentIds: AgentId[],
  errors: string[],
  contextVersion: string,
  durationMs: number,
): AdvisoryAgentOrchestrationResult {
  const failedAgents = [...agentIds];
  return {
    orchestration_version: AGENT_ORCHESTRATION_VERSION,
    status: 'failed',
    execution: {
      mode: 'parallel',
      agent_order: failedAgents,
      attempted: 0,
      completed: 0,
      partial: 0,
      unavailable: 0,
      failed: failedAgents.length,
      duration_ms: durationMs,
    },
    agents: [],
    combined: emptyCombined(),
    sections: {
      business_summary: {
        text: {
          en: 'Specialist analysis was not started because the validated advisory context is incomplete.',
          ur_roman: 'Validated advisory context adhoora hone ki wajah se specialist analysis shuru nahi hua.',
        },
        evidence_based: false,
      },
      market_opportunity: [],
      competitor_insights: [],
      demand_insights: [],
      financial_interpretation: {
        text: {
          en: 'Financial interpretation is unavailable because specialist analysis was not started.',
          ur_roman: 'Specialist analysis shuru na hone ki wajah se financial interpretation available nahi.',
        },
        metrics: {},
        findings: [],
      },
      location_assessment: null,
      risks: [],
      strengths_weaknesses: { strengths: [], weaknesses: [] },
      recommended_actions: [],
      investment_considerations: [],
      confidence_limitations: { confidence: 'unknown', limitations: ['Validated advisory context is incomplete.'] },
    },
    provenance: {
      deterministic: true,
      provider: 'deterministic_rules',
      orchestration_version: AGENT_ORCHESTRATION_VERSION,
      context_version: contextVersion,
      input_refs: [],
      engine_versions: [],
      agent_versions: {},
      executed_agents: [],
      failed_agents: failedAgents,
      unavailable_agents: [],
    },
    errors: failedAgents.map((agentId) => ({
      agent_id: agentId,
      code: 'invalid_context',
      message: errors.join(' '),
      attempts: 0,
    })),
    duplicate_claims_removed: 0,
  };
}

export async function orchestrateAdvisoryAgents(
  context: AdvisoryAgentContext,
  options: OrchestrateAdvisoryAgentsOptions = {},
): Promise<AdvisoryAgentOrchestrationResult> {
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const startedAt = now();
  const agentsToRun = options.agents ?? DEFAULT_SPECIALIST_AGENTS;
  const plannedOrder = agentsToRun.map((agent) => agent.descriptor.id);

  const contextValidation = validateAdvisoryAgentContext(context);
  if (!contextValidation.valid) {
    return invalidContextResult(
      plannedOrder,
      contextValidation.errors,
      context?.context_version ?? 'invalid',
      Math.max(0, now() - startedAt),
    );
  }

  const maxAttempts = sanitizeMaxAttempts(options.maxAttempts);
  const retryDelayMs = sanitizeRetryDelay(options.retryDelayMs);

  // Independent specialists run in parallel (Promise.all preserves the declared
  // agent order in the result array regardless of completion timing).
  const agents = await Promise.all(
    agentsToRun.map(async (agent) => {
      const result = await executeAgent(agent, context, maxAttempts, retryDelayMs);
      try {
        options.onAgentSettled?.(result);
      } catch {
        // Observability hooks never break orchestration.
      }
      return result;
    }),
  );

  const seenClaims = new Map<string, AgentFinding>();
  const mergedFindings: AgentFinding[] = [];
  let duplicateClaimsRemoved = 0;
  for (const result of agents) {
    if (result.status === 'failed') continue;
    for (const finding of result.findings) {
      if (seenClaims.has(finding.claim_key)) {
        duplicateClaimsRemoved += 1;
        continue;
      }
      seenClaims.set(finding.claim_key, finding);
      mergedFindings.push(finding);
    }
  }

  const metrics: Record<string, number | string | null> = {};
  for (const result of agents) {
    if (result.status === 'failed') continue;
    Object.assign(metrics, result.metrics);
  }

  const limitations = [
    ...new Set(
      agents
        .filter((result) => result.status !== 'failed')
        .flatMap((result) => result.limitations),
    ),
  ];

  const failedAgents = agents.filter((result) => result.status === 'failed').map((result) => result.agent.id);
  const unavailableAgents = agents
    .filter((result) => result.status === 'unavailable')
    .map((result) => result.agent.id);
  const partialAgents = agents.filter((result) => result.status === 'partial').map((result) => result.agent.id);

  const usableAgents = agents.filter((result) => result.status !== 'failed');
  let confidence: AgentConfidence = weakestConfidence(usableAgents.map((result) => result.confidence));
  if (failedAgents.length > 0 && CONFIDENCE_RANK[confidence] > CONFIDENCE_RANK.low) {
    confidence = 'low';
  }

  const combined: AdvisoryAgentCombinedResult = {
    findings: mergedFindings,
    strengths: mergedFindings.filter((finding) => finding.direction === 'positive'),
    risks: mergedFindings.filter((finding) => finding.direction === 'negative'),
    recommended_actions: mergedFindings.filter(
      (finding) =>
        finding.claim_key.startsWith('strategy:action:') || finding.claim_key === 'strategy:priority_focus',
    ),
    metrics,
    confidence,
    limitations,
  };

  const sections = buildSections(context, agents, combined);

  const status: AdvisoryAgentOrchestrationResult['status'] =
    agents.length > 0 && failedAgents.length === agents.length
      ? 'failed'
      : failedAgents.length > 0 || unavailableAgents.length > 0 || partialAgents.length > 0
        ? 'partial'
        : 'completed';

  const modelBackedAgents = agents.filter((result) => result.provenance.deterministic === false);
  const fallbackAgents = agents.filter(
    (result) => result.provenance.execution_mode === 'deterministic_fallback',
  );
  const modelModeAgents = agents.filter((result) => result.provenance.execution_mode !== undefined);
  const deterministicOnlyAgents = agents.filter(
    (result) => result.provenance.execution_mode === undefined,
  );
  const providersUsed = [
    ...new Set(
      modelBackedAgents
        .map((result) => result.provenance.provider)
        .filter((provider): provider is string => typeof provider === 'string' && provider.trim() !== ''),
    ),
  ];
  const modelsUsed = [
    ...new Set(
      modelBackedAgents
        .map((result) => result.provenance.model)
        .filter((model): model is string => typeof model === 'string' && model.trim() !== ''),
    ),
  ];
  const modelLatencyMs = modelModeAgents.reduce(
    (total, result) =>
      total +
      (typeof result.provenance.latency_ms === 'number' && Number.isFinite(result.provenance.latency_ms)
        ? Math.max(0, result.provenance.latency_ms)
        : 0),
    0,
  );

  const provenance: AdvisoryAgentOrchestrationProvenance = {
    deterministic: modelBackedAgents.length === 0,
    provider:
      modelBackedAgents.length === 0
        ? 'deterministic_rules'
        : providersUsed.length > 0
          ? providersUsed.join('+')
          : 'model_backed',
    ...(modelModeAgents.length > 0
      ? {
          model_execution: {
            enabled: true as const,
            agents_executed_with_model: modelBackedAgents.map((result) => result.agent.id),
            agents_fallback: fallbackAgents.map((result) => result.agent.id),
            agents_deterministic_only: deterministicOnlyAgents.map((result) => result.agent.id),
            providers_used: providersUsed,
            models_used: modelsUsed,
            total_model_latency_ms: modelLatencyMs,
          },
        }
      : {}),
    orchestration_version: AGENT_ORCHESTRATION_VERSION,
    context_version: context.context_version,
    input_refs: [
      ...new Set([
        `projects:${context.project.id}`,
        `feasibility_run:${context.feasibility.run_id}`,
        `project_features:${context.processing_run_id ?? 'unavailable'}`,
        ...agents.flatMap((result) => result.provenance.input_refs),
      ]),
    ],
    engine_versions: [...new Set(agents.flatMap((result) => result.provenance.engine_versions))],
    agent_versions: Object.fromEntries(agents.map((result) => [result.agent.id, result.agent.version])),
    executed_agents: agents.map((result) => result.agent.id),
    failed_agents: failedAgents,
    unavailable_agents: unavailableAgents,
  };

  return {
    orchestration_version: AGENT_ORCHESTRATION_VERSION,
    status,
    execution: {
      mode: 'parallel',
      agent_order: plannedOrder,
      attempted: agents.length,
      completed: agents.filter((result) => result.status === 'completed').length,
      partial: partialAgents.length,
      unavailable: unavailableAgents.length,
      failed: failedAgents.length,
      duration_ms: Math.max(0, now() - startedAt),
    },
    agents,
    combined,
    sections,
    provenance,
    errors: agents
      .filter((result) => result.status === 'failed' && result.error)
      .map((result) => ({
        agent_id: result.agent.id,
        code: result.error?.code ?? 'agent_error',
        message: result.error?.message ?? 'Specialist agent failed.',
        attempts: result.error?.attempts ?? 0,
      })),
    duplicate_claims_removed: duplicateClaimsRemoved,
  };
}

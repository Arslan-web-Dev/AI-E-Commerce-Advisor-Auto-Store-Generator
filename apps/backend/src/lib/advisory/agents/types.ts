/**
 * Module 6 — specialist advisory agent contract.
 *
 * The advisory pipeline runs three independent specialist analysts over the
 * SAME validated server-side context (feasibility run, engineered features,
 * financial-engine result, risk evaluation and action matrix):
 *
 *   1. Market Research Analyst
 *   2. Financial Feasibility Analyst
 *   3. Business Strategy & Advisory Analyst
 *
 * Every specialist is evidence-bound: it can only report values present in the
 * validated context and never infers unavailable data. In the default
 * deterministic mode it never calls an external provider. When model-backed
 * execution is explicitly enabled (AI_ADVISORY_AGENTS_MODE=model) each
 * specialist independently calls the AI gateway with its own task policy,
 * system prompt, and input/output schema, validates the model output against
 * the stored evidence, and honestly degrades to the deterministic analyst when
 * a provider call fails.
 */
import type { RiskEvaluation } from '../risk-engine';
import type { ActionItem } from '../action-matrix';

export const AGENT_ORCHESTRATION_VERSION = 'advisory-agents-v1' as const;
export const AGENT_CONTEXT_VERSION = 'advisory-agent-context-v1' as const;

export type AgentId = 'market_research' | 'financial_feasibility' | 'business_strategy';

export type AgentStatus = 'completed' | 'partial' | 'unavailable' | 'failed';

export type AgentConfidence = 'high' | 'medium' | 'low' | 'unverified' | 'unknown';

export type FindingCategory =
  | 'market'
  | 'demand'
  | 'competition'
  | 'location'
  | 'financial'
  | 'investment'
  | 'risk'
  | 'strategy';

export type FindingDirection = 'positive' | 'negative' | 'neutral' | 'unavailable';

export type EvidenceType =
  | 'stored_feature'
  | 'financial_engine'
  | 'risk_engine'
  | 'action_matrix'
  | 'project_input'
  | 'feasibility_run';

export interface AgentLocalizedText {
  en: string;
  ur_roman: string;
}

export interface AgentEvidenceRef {
  type: EvidenceType;
  ref: string;
  value: number | string | null;
}

export interface AgentFinding {
  id: string;
  /** Stable semantic key used to remove duplicate claims across agents. */
  claim_key: string;
  category: FindingCategory;
  direction: FindingDirection;
  title: AgentLocalizedText;
  description: AgentLocalizedText;
  evidence: AgentEvidenceRef[];
  evidence_based: boolean;
}

export interface AgentDescriptor {
  id: AgentId;
  name: string;
  role: string;
  version: string;
}

export interface AgentErrorInfo {
  code: string;
  message: string;
  attempts: number;
}

export type AgentExecutionMode = 'deterministic' | 'model' | 'deterministic_fallback';

export interface AgentProvenance {
  deterministic: boolean;
  provider: string;
  /** Present for model-backed runs and explicit deterministic fallbacks. */
  execution_mode?: AgentExecutionMode;
  model?: string | null;
  latency_ms?: number | null;
  attempts?: number;
  fallback_reason?: string | null;
  providers_tried?: string[];
  context_version: string;
  input_refs: string[];
  engine_versions: string[];
}

export interface SpecialistAgentResult {
  agent: AgentDescriptor;
  status: AgentStatus;
  summary: AgentLocalizedText;
  findings: AgentFinding[];
  metrics: Record<string, number | string | null>;
  sections: Record<string, unknown>;
  limitations: string[];
  confidence: AgentConfidence;
  provenance: AgentProvenance;
  error: AgentErrorInfo | null;
}

export interface SpecialistAgent {
  descriptor: AgentDescriptor;
  run(context: AdvisoryAgentContext): SpecialistAgentResult | Promise<SpecialistAgentResult>;
}

export interface AdvisoryAgentProjectContext {
  id: string;
  title: string | null;
  category: string | null;
  custom_category: string | null;
  target_location: string | null;
  city: string | null;
  district: string | null;
  region: string | null;
  budget_amount: number | null;
  budget_currency: string | null;
  business_model: string | null;
  business_scale: string | null;
}

/** Engineered Module 4 features copied verbatim; null means unavailable. */
export interface AdvisoryAgentFeaturesContext {
  competitors_count: number | null;
  competitor_density_per_km2: number | null;
  avg_competitor_rating: number | null;
  category_saturation: number | null;
  saturation_index: number | null;
  avg_demand_index: number | null;
  demand_score: number | null;
  trend_slope: string | null;
  trend_slope_score: number | null;
  budget_ratio: number | null;
  rent_to_budget_ratio: number | null;
  rent_per_sqft: number | null;
  estimated_monthly_rent: number | null;
  population: number | null;
  internet_penetration_pct: number | null;
  ecommerce_growth_rate_pct: number | null;
  total_estimated_setup_cost: number | null;
  total_estimated_monthly_cost: number | null;
  total_estimated_annual_cost: number | null;
  user_budget: number | null;
  currency: string | null;
  feature_version: string | null;
}

export interface AdvisoryAgentContext {
  context_version: string;
  /** Authenticated owner id used only for AI gateway telemetry/quota; never required. */
  owner_id?: string | null;
  project: AdvisoryAgentProjectContext;
  feasibility: {
    run_id: string;
    score_value: number | null;
    classification: string | null;
    scoring_mode: string | null;
    risk_level: string | null;
  };
  processing_run_id: string | null;
  features: AdvisoryAgentFeaturesContext | null;
  /** Explicit user-supplied numbers plus keys explicitly marked unavailable (null). */
  financial_inputs: Record<string, number | null>;
  financial_inputs_provided: string[];
  financial_inputs_unavailable: string[];
  risk_evaluation: RiskEvaluation | null;
  action_matrix: ActionItem[];
  budget: {
    total: number | null;
    currency: string;
    allocations: Record<string, number> | null;
  };
  readiness: {
    has_features: boolean;
    has_financial_inputs: boolean;
    has_risk_evaluation: boolean;
    has_action_matrix: boolean;
  };
}

export interface AdvisoryAgentExecutionSummary {
  mode: 'parallel';
  agent_order: AgentId[];
  attempted: number;
  completed: number;
  partial: number;
  unavailable: number;
  failed: number;
  duration_ms: number;
}

export interface AdvisoryAgentSections {
  business_summary: { text: AgentLocalizedText; evidence_based: boolean };
  market_opportunity: AgentFinding[];
  competitor_insights: AgentFinding[];
  demand_insights: AgentFinding[];
  financial_interpretation: {
    text: AgentLocalizedText;
    metrics: Record<string, number | string | null>;
    findings: AgentFinding[];
  };
  location_assessment: AgentFinding | null;
  risks: AgentFinding[];
  strengths_weaknesses: { strengths: AgentFinding[]; weaknesses: AgentFinding[] };
  recommended_actions: AgentFinding[];
  investment_considerations: AgentFinding[];
  confidence_limitations: {
    confidence: AgentConfidence;
    limitations: string[];
  };
}

export interface AdvisoryAgentCombinedResult {
  findings: AgentFinding[];
  strengths: AgentFinding[];
  risks: AgentFinding[];
  recommended_actions: AgentFinding[];
  metrics: Record<string, number | string | null>;
  confidence: AgentConfidence;
  limitations: string[];
}

export interface AdvisoryAgentModelExecutionSummary {
  enabled: true;
  agents_executed_with_model: AgentId[];
  agents_fallback: AgentId[];
  agents_deterministic_only: AgentId[];
  providers_used: string[];
  models_used: string[];
  total_model_latency_ms: number;
}

export interface AdvisoryAgentOrchestrationProvenance {
  deterministic: boolean;
  provider: string;
  /** Present when model-backed specialist execution was enabled for this run. */
  model_execution?: AdvisoryAgentModelExecutionSummary;
  orchestration_version: string;
  context_version: string;
  input_refs: string[];
  engine_versions: string[];
  agent_versions: Record<string, string>;
  executed_agents: AgentId[];
  failed_agents: AgentId[];
  unavailable_agents: AgentId[];
}

export interface AdvisoryAgentOrchestrationResult {
  orchestration_version: string;
  status: 'completed' | 'partial' | 'failed';
  execution: AdvisoryAgentExecutionSummary;
  agents: SpecialistAgentResult[];
  combined: AdvisoryAgentCombinedResult;
  sections: AdvisoryAgentSections;
  provenance: AdvisoryAgentOrchestrationProvenance;
  errors: Array<{ agent_id: AgentId; code: string; message: string; attempts: number }>;
  duplicate_claims_removed: number;
}

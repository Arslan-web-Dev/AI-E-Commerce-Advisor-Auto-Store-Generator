import type {
  AdvisoryAgentContext,
  AgentConfidence,
  AgentDescriptor,
  AgentEvidenceRef,
  AgentFinding,
  AgentLocalizedText,
  AgentStatus,
  FindingCategory,
  FindingDirection,
  SpecialistAgentResult,
} from './types';

export function round2(value: number): number {
  return Math.floor(value * 100 + 0.5) / 100;
}

export function localized(en: string, ur_roman: string): AgentLocalizedText {
  return { en, ur_roman };
}

export function makeFinding(args: {
  id: string;
  claim_key: string;
  category: FindingCategory;
  direction: FindingDirection;
  title: AgentLocalizedText;
  description: AgentLocalizedText;
  evidence: AgentEvidenceRef[];
  evidence_based?: boolean;
}): AgentFinding {
  return {
    id: args.id,
    claim_key: args.claim_key,
    category: args.category,
    direction: args.direction,
    title: args.title,
    description: args.description,
    evidence: args.evidence,
    evidence_based: args.evidence_based ?? args.direction !== 'unavailable',
  };
}

export function featureRef(ref: string, value: number | string | null): AgentEvidenceRef {
  return { type: 'stored_feature', ref, value };
}

export function engineRef(ref: string, value: number | string | null): AgentEvidenceRef {
  return { type: 'financial_engine', ref, value };
}

export function riskRef(ref: string, value: number | string | null): AgentEvidenceRef {
  return { type: 'risk_engine', ref, value };
}

export function actionRef(ref: string, value: number | string | null): AgentEvidenceRef {
  return { type: 'action_matrix', ref, value };
}

export function inputRef(ref: string, value: number | string | null): AgentEvidenceRef {
  return { type: 'project_input', ref, value };
}

export function runRef(ref: string, value: number | string | null): AgentEvidenceRef {
  return { type: 'feasibility_run', ref, value };
}

export function buildAgentResult(args: {
  descriptor: AgentDescriptor;
  context: AdvisoryAgentContext;
  status: AgentStatus;
  summary: AgentLocalizedText;
  findings: AgentFinding[];
  metrics: Record<string, number | string | null>;
  sections?: Record<string, unknown>;
  limitations: string[];
  confidence: AgentConfidence;
  inputRefs: string[];
  engineVersions: string[];
}): SpecialistAgentResult {
  return {
    agent: args.descriptor,
    status: args.status,
    summary: args.summary,
    findings: args.findings,
    metrics: args.metrics,
    sections: args.sections ?? {},
    limitations: args.limitations,
    confidence: args.confidence,
    provenance: {
      deterministic: true,
      provider: 'deterministic_rules',
      context_version: args.context.context_version,
      input_refs: args.inputRefs,
      engine_versions: args.engineVersions,
    },
    error: null,
  };
}

export const CONFIDENCE_RANK: Record<AgentConfidence, number> = {
  high: 4,
  medium: 3,
  low: 2,
  unverified: 1,
  unknown: 0,
};

export function weakestConfidence(values: AgentConfidence[]): AgentConfidence {
  if (values.length === 0) return 'unknown';
  return values.reduce((weakest, current) =>
    CONFIDENCE_RANK[current] < CONFIDENCE_RANK[weakest] ? current : weakest,
  );
}

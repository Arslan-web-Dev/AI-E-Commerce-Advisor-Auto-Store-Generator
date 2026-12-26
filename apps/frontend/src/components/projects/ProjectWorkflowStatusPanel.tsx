'use client';

/**
 * Project Overview — workflow status and next-action panel.
 *
 * Reads only ownership-protected project APIs (preliminary, features,
 * feasibility, advisory, attempts) and summarises the real stored pipeline
 * state. Unavailable stages stay explicitly unavailable; nothing is inferred
 * from missing responses and preliminary input readiness is never presented
 * as market-validated feasibility.
 */
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { apiFetch } from '@/lib/api/client';
import type { Project } from '@/types/project';
import {
  FINANCIAL_INPUT_KEYS,
  FINANCIAL_INPUT_DEFINITION_MAP,
  countProvidedFinancialInputs,
  normalizeFinancialInputsFromUnknown,
} from '@/lib/finance/financial-inputs';

interface PreliminaryLike {
  label?: string;
  score?: number | string;
  score_kind?: string;
  score_method?: string;
  missing_information?: string[];
  created_at?: string;
}

interface FeasibilityRunLike {
  id?: string;
  score_value?: number | null;
  classification?: string;
  scoring_mode?: string;
  risk_level?: string | null;
  report_version?: number | null;
  created_at?: string;
}

interface FeaturesPayload {
  features?: Record<string, unknown> | null;
  latest_run?: { id?: string; status?: string } | null;
  collection_run?: { id?: string; status?: string; completed_at?: string | null } | null;
  aggregation_snapshot?: { id?: string; validation_status?: string | null } | null;
}

interface SpecialistAgentsLike {
  status?: string;
  agents?: Array<{ agent?: { id?: string }; status?: string }>;
}

interface AdvisoryLike {
  id?: string;
  status?: string;
  advisory_version?: string;
  created_at?: string;
  metadata?: {
    ai_provider?: { en?: string; ur_roman?: string };
    ai_fallback?: { en?: boolean; ur_roman?: boolean };
    specialist_agents?: SpecialistAgentsLike;
  };
}

interface AttemptLike {
  id: string;
  status?: string;
  attempt_number?: number;
  report_version?: number | null;
  created_at?: string;
  completed_at?: string | null;
}

interface StatusData {
  preliminary: PreliminaryLike | null;
  feasibilityRun: FeasibilityRunLike | null;
  features: FeaturesPayload | null;
  advisory: AdvisoryLike | null;
  attempts: AttemptLike[];
  unavailable: string[];
}

const EMPTY_DATA: StatusData = {
  preliminary: null,
  feasibilityRun: null,
  features: null,
  advisory: null,
  attempts: [],
  unavailable: [],
};

function modeLabel(mode: string | undefined): string {
  if (mode === 'provisional_mcda') return 'Provisional MCDA (planning index)';
  if (mode === 'supervised_model') return 'Supervised ML (legacy, not served under OI-6)';
  if (mode === 'unavailable') return 'Unavailable';
  return 'Not scored';
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return '—';
  return new Date(parsed).toLocaleString();
}

function statusBadge(label: string, tone: 'ready' | 'pending' | 'unavailable' | 'progress'): string {
  switch (tone) {
    case 'ready':
      return `rounded-full px-2.5 py-1 text-xs font-medium bg-success/15 text-success`;
    case 'progress':
      return `rounded-full px-2.5 py-1 text-xs font-medium bg-info/15 text-info`;
    case 'pending':
      return `rounded-full px-2.5 py-1 text-xs font-medium bg-warning/15 text-warning`;
    default:
      return `rounded-full px-2.5 py-1 text-xs font-medium bg-muted text-muted-foreground`;
  }
}

export default function ProjectWorkflowStatusPanel({ project }: { project: Project }) {
  const [data, setData] = useState<StatusData>(EMPTY_DATA);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!project?.id) return;
    let active = true;

    async function load() {
      const unavailable: string[] = [];
      const [preliminary, feasibilityRun, features, advisory, attempts] = await Promise.all([
        apiFetch(`/api/projects/${project.id}/preliminary`)
          .then(async (res) => (res.ok ? ((await res.json()).preliminary ?? null) as PreliminaryLike | null : null))
          .catch(() => null),
        apiFetch(`/api/projects/${project.id}/feasibility`)
          .then(async (res) => (res.ok ? ((await res.json()).data ?? null) as FeasibilityRunLike | null : null))
          .catch(() => null),
        apiFetch(`/api/projects/${project.id}/features`)
          .then(async (res) => (res.ok ? (await res.json()) as FeaturesPayload : null))
          .catch(() => null),
        apiFetch(`/api/projects/${project.id}/advisory`)
          .then(async (res) => (res.ok ? ((await res.json()).data ?? null) as AdvisoryLike | null : null))
          .catch(() => null),
        apiFetch(`/api/projects/${project.id}/attempts`)
          .then(async (res) =>
            res.ok ? (((await res.json()).attempts ?? []) as AttemptLike[]) : [],
          )
          .catch(() => []),
      ]);

      if (preliminary === null) unavailable.push('preliminary');
      if (feasibilityRun === null) unavailable.push('feasibility');
      if (features === null) unavailable.push('features');
      if (advisory === null) unavailable.push('advisory');
      if (attempts.length === 0) unavailable.push('attempts');

      if (active) {
        setData({
          preliminary,
          feasibilityRun,
          features,
          advisory,
          attempts: Array.isArray(attempts) ? attempts : [],
          unavailable,
        });
        setLoading(false);
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [project?.id]);

  const financialInputs = useMemo(
    () => normalizeFinancialInputsFromUnknown(project.metadata?.financial_inputs),
    [project.metadata],
  );
  const providedCount = countProvidedFinancialInputs(financialInputs);
  const explicitUnavailableKeys = FINANCIAL_INPUT_KEYS.filter((key) => financialInputs[key] === null);
  const notSuppliedKeys = FINANCIAL_INPUT_KEYS.filter(
    (key) => !Object.prototype.hasOwnProperty.call(financialInputs, key),
  );

  const isPreliminaryReady = project.status === 'preliminary_ready';
  const isSubmitted = project.status !== 'draft' && !isPreliminaryReady;

  const preliminaryConfirmed = Boolean(project.preliminary_confirmed_at);
  const preliminaryScore =
    data.preliminary?.score !== undefined && data.preliminary?.score !== null
      ? String(data.preliminary.score)
      : null;
  const missingInfoCount = data.preliminary?.missing_information?.length ?? 0;

  const hasFeatures = Boolean(data.features?.features);
  const processingStatus = data.features?.latest_run?.status ?? null;
  const collectionStatus = data.features?.collection_run?.status ?? null;
  const collectionCompletedAt = data.features?.collection_run?.completed_at ?? null;
  const snapshotStatus = data.features?.aggregation_snapshot?.validation_status ?? null;

  const hasFeasibilityRun = Boolean(data.feasibilityRun?.id || data.feasibilityRun?.score_value != null);
  const feasibilityScore = data.feasibilityRun?.score_value ?? null;
  const feasibilityMode = data.feasibilityRun?.scoring_mode;
  const feasibilityVersion = Number(data.feasibilityRun?.report_version);

  const advisory = data.advisory;
  const specialistStatus = advisory?.metadata?.specialist_agents?.status ?? null;

  const recentAttempts = Array.isArray(data.attempts) ? data.attempts.slice(0, 3) : [];

  interface NextAction {
    title: string;
    description: string;
    href: string;
    cta: string;
  }

  let nextAction: NextAction;
  if (project.status === 'draft') {
    nextAction = {
      title: 'Complete the business idea wizard',
      description: 'Finish the wizard and submit to generate the preliminary assessment.',
      href: `/wizard/${project.id}`,
      cta: 'Resume Wizard',
    };
  } else if (isPreliminaryReady && !preliminaryConfirmed) {
    nextAction = {
      title: 'Review and confirm the preliminary assessment',
      description: 'Confirm the business category to unlock Smart Data Aggregation.',
      href: `/projects/${project.id}/feasibility`,
      cta: 'Review Preliminary',
    };
  } else if (isSubmitted && !collectionStatus) {
    nextAction = {
      title: 'Run Smart Data Collection',
      description: 'Collect competitor, demographic, trend, and rent evidence for this project.',
      href: `/projects/${project.id}`,
      cta: 'Open Data Panel',
    };
  } else if (collectionStatus && !hasFeatures) {
    nextAction = {
      title: 'Process collected data into features',
      description: 'Run Module 4 feature engineering so market signals become auditable features.',
      href: `/projects/${project.id}`,
      cta: 'Open Feature Panel',
    };
  } else if (hasFeatures && !hasFeasibilityRun) {
    nextAction = {
      title: 'Calculate the preliminary feasibility score',
      description: 'Generate the provisional MCDA feasibility report from stored features.',
      href: `/projects/${project.id}/feasibility`,
      cta: 'Open Feasibility',
    };
  } else if (hasFeasibilityRun && !advisory) {
    nextAction = {
      title: 'Generate the AI advisory report',
      description: 'Create the bilingual advisory with risk engine, action matrix, and specialist analysts.',
      href: `/projects/${project.id}/advisory`,
      cta: 'Open AI Advisory',
    };
  } else if (advisory && specialistStatus === null) {
    nextAction = {
      title: 'Regenerate advisory for specialist analysis',
      description: 'This report predates specialist agents. Regenerating adds evidence-linked analyst sections.',
      href: `/projects/${project.id}/advisory`,
      cta: 'Open AI Advisory',
    };
  } else {
    nextAction = {
      title: 'Review the latest feasibility report and report history',
      description: 'Compare attempts and export the latest report in JSON, CSV, or print-ready HTML.',
      href: `/projects/${project.id}/attempts`,
      cta: 'Attempt History & Reports',
    };
  }

  return (
    <section className="bg-surface-low border border-border/60 rounded-xl p-6 shadow-sm flex flex-col gap-5" aria-labelledby="workflow-status-heading">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <h3 id="workflow-status-heading" className="text-[16px] font-bold text-foreground flex items-center gap-2">
          <span className="material-symbols-outlined text-primary text-[20px]">monitor_heart</span>
          <span>Project Workflow Status</span>
        </h3>
        <span className="text-[11px] font-mono text-muted-foreground">
          Project status: {project.status}{loading ? ' · loading stored stages…' : ''}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {/* Preliminary readiness */}
        <article className="rounded-xl border border-border bg-card p-4 text-[13px]">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Preliminary Readiness</span>
            <span className={statusBadge(
              data.preliminary ? (preliminaryConfirmed ? 'Confirmed' : 'Ready') : isPreliminaryReady ? 'Pending' : 'Unavailable',
              data.preliminary ? (preliminaryConfirmed ? 'ready' : 'pending') : 'unavailable',
            )}>
              {data.preliminary ? (preliminaryConfirmed ? 'Confirmed' : 'Preliminary ready') : isPreliminaryReady ? 'Pending' : 'Unavailable'}
            </span>
          </div>
          {data.preliminary ? (
            <>
              <p className="font-semibold text-foreground">
                {data.preliminary.label ?? 'PRELIMINARY'} score: {preliminaryScore ?? '—'}
              </p>
              <p className="mt-1 text-muted-foreground">
                {data.preliminary.score_kind ?? 'Input readiness only'} — not a market-validated feasibility score.
              </p>
              <p className="mt-1 text-muted-foreground">
                Missing information items: {missingInfoCount}
                {project.preliminary_confirmed_category ? ` · Confirmed category: ${project.preliminary_confirmed_category}` : ''}
              </p>
            </>
          ) : (
            <p className="text-muted-foreground">No preliminary assessment is stored yet.</p>
          )}
        </article>

        {/* Financial inputs */}
        <article className="rounded-xl border border-border bg-card p-4 text-[13px]">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Financial Inputs</span>
            <span className={statusBadge(
              `${providedCount}/${FINANCIAL_INPUT_KEYS.length} supplied`,
              providedCount === FINANCIAL_INPUT_KEYS.length ? 'ready' : providedCount > 0 ? 'progress' : 'pending',
            )}>
              {providedCount} of {FINANCIAL_INPUT_KEYS.length} supplied
            </span>
          </div>
          <p className="text-muted-foreground">
            User estimates are stored separately from market data; missing values are never converted to zero.
          </p>
          <p className="mt-1 text-muted-foreground">
            Explicitly unavailable: {explicitUnavailableKeys.length}
            {explicitUnavailableKeys.length > 0
              ? ` (${explicitUnavailableKeys.map((key) => FINANCIAL_INPUT_DEFINITION_MAP[key].label).join(', ')})`
              : ''}
          </p>
          <p className="mt-1 text-muted-foreground">
            Not supplied: {notSuppliedKeys.length}
            {notSuppliedKeys.length > 0 && notSuppliedKeys.length <= 4
              ? ` (${notSuppliedKeys.map((key) => FINANCIAL_INPUT_DEFINITION_MAP[key].label).join(', ')})`
              : ''}
          </p>
          <Link href={project.status === 'draft' || isPreliminaryReady ? `/wizard/${project.id}` : `/projects/${project.id}/feasibility`} className="mt-2 inline-block text-primary hover:underline">
            {project.status === 'draft' || isPreliminaryReady ? 'Edit inputs in wizard' : 'View preliminary assessment'}
          </Link>
        </article>

        {/* Module 3 */}
        <article className="rounded-xl border border-border bg-card p-4 text-[13px]">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Module 3 · Data Collection</span>
            <span className={statusBadge(
              collectionStatus ?? 'Not collected',
              collectionStatus === 'completed' ? 'ready' : collectionStatus ? 'progress' : 'unavailable',
            )}>
              {loading ? 'Loading…' : collectionStatus ?? 'Not collected'}
            </span>
          </div>
          {collectionStatus ? (
            <>
              <p className="text-muted-foreground">Latest collection run status: <strong className="text-foreground">{collectionStatus}</strong></p>
              {collectionCompletedAt && (
                <p className="mt-1 text-muted-foreground">Completed: {formatDate(collectionCompletedAt)}</p>
              )}
              {snapshotStatus && (
                <p className="mt-1 text-muted-foreground">Aggregation snapshot validation: {snapshotStatus}</p>
              )}
            </>
          ) : (
            <p className="text-muted-foreground">No collection run is linked to the latest processing run yet.</p>
          )}
        </article>

        {/* Module 4 */}
        <article className="rounded-xl border border-border bg-card p-4 text-[13px]">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Module 4 · Feature Engineering</span>
            <span className={statusBadge(hasFeatures ? 'Features stored' : 'Not processed', hasFeatures ? 'ready' : 'unavailable')}>
              {loading ? 'Loading…' : hasFeatures ? 'Features stored' : 'Not processed'}
            </span>
          </div>
          {hasFeatures ? (
            <>
              <p className="text-muted-foreground">Latest processing run: <strong className="text-foreground">{processingStatus ?? 'unknown'}</strong></p>
              <p className="mt-1 text-muted-foreground">Feature record is available for feasibility scoring and advisory context.</p>
            </>
          ) : (
            <p className="text-muted-foreground">No engineered feature record is stored for this project.</p>
          )}
        </article>

        {/* Module 5 */}
        <article className="rounded-xl border border-border bg-card p-4 text-[13px]">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Module 5 · Feasibility</span>
            <span className={statusBadge(hasFeasibilityRun ? 'Scored' : 'Not scored', hasFeasibilityRun ? 'ready' : 'unavailable')}>
              {loading ? 'Loading…' : hasFeasibilityRun ? 'Scored' : 'Not scored'}
            </span>
          </div>
          {hasFeasibilityRun ? (
            <>
              <p className="text-foreground">
                Score: <strong>{feasibilityScore ?? 'N/A'}</strong>
                {data.feasibilityRun?.classification ? ` · ${data.feasibilityRun.classification}` : ''}
              </p>
              <p className="mt-1 text-muted-foreground">Mode: {modeLabel(feasibilityMode)}</p>
              <p className="mt-1 text-muted-foreground">
                {Number.isFinite(feasibilityVersion) && feasibilityVersion >= 1
                  ? `Report v${Math.floor(feasibilityVersion)}`
                  : 'Report v1 (unversioned/legacy)'}
                {data.feasibilityRun?.risk_level ? ` · Risk: ${data.feasibilityRun.risk_level}` : ''}
              </p>
              <p className="mt-1 text-muted-foreground">Provisional MCDA is a planning index, not production ML or a calibrated probability.</p>
            </>
          ) : (
            <p className="text-muted-foreground">No feasibility run is stored yet.</p>
          )}
        </article>

        {/* AI Advisory */}
        <article className="rounded-xl border border-border bg-card p-4 text-[13px]">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">AI Advisory</span>
            <span className={statusBadge(advisory ? 'Generated' : 'Not generated', advisory ? 'ready' : 'pending')}>
              {loading ? 'Loading…' : advisory ? 'Generated' : 'Not generated'}
            </span>
          </div>
          {advisory ? (
            <>
              <p className="text-muted-foreground">
                Provider: <strong className="text-foreground">
                  {advisory.metadata?.ai_fallback?.en || advisory.metadata?.ai_provider?.en === 'rule_fallback'
                    ? 'rule-based fallback'
                    : advisory.metadata?.ai_provider?.en ?? 'unknown'}
                </strong>
                {advisory.metadata?.ai_provider?.ur_roman ? ` · Roman Urdu: ${advisory.metadata.ai_provider.ur_roman}` : ''}
              </p>
              <p className="mt-1 text-muted-foreground">
                Specialist agents: <strong className="text-foreground">{specialistStatus ?? 'not stored (older report)'}</strong>
                {advisory.metadata?.specialist_agents?.agents?.length
                  ? ` · ${advisory.metadata.specialist_agents.agents.length} analyst(s)`
                  : ''}
              </p>
              {advisory.created_at && (
                <p className="mt-1 text-muted-foreground">Generated: {formatDate(advisory.created_at)}</p>
              )}
            </>
          ) : (
            <p className="text-muted-foreground">No advisory report is stored yet.</p>
          )}
        </article>
      </div>

      {/* Recent reports & attempts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <article className="rounded-xl border border-border bg-card p-4 text-[13px]">
          <h4 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Recent Feasibility Attempts &amp; Reports</h4>
          {recentAttempts.length > 0 ? (
            <ul className="space-y-2">
              {recentAttempts.map((attempt) => (
                <li key={attempt.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-background p-3">
                  <span className="font-medium text-foreground">
                    Attempt {attempt.attempt_number ?? '#'} · {attempt.status ?? 'unknown'}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {attempt.report_version ? `Report v${attempt.report_version} · ` : ''}
                    {formatDate(attempt.completed_at ?? attempt.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">No feasibility attempts are stored for this project.</p>
          )}
          <Link href={`/projects/${project.id}/attempts`} className="mt-3 inline-block text-primary hover:underline">
            View attempt history &amp; compare reports
          </Link>
        </article>

        <article className="rounded-xl border border-border bg-card p-4 text-[13px]">
          <h4 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Next Recommended Action</h4>
          <p className="font-semibold text-foreground">{nextAction.title}</p>
          <p className="mt-1 text-muted-foreground">{nextAction.description}</p>
          <Link
            href={nextAction.href}
            className="mt-3 inline-block rounded-md bg-primary px-4 py-2 text-[12px] font-semibold text-primary-foreground hover:bg-primary/90"
          >
            {nextAction.cta}
          </Link>
          {data.unavailable.length > 0 && !loading && (
            <p className="mt-3 text-[11px] text-muted-foreground">
              Not available for this project yet: {data.unavailable.join(', ')}.
            </p>
          )}
        </article>
      </div>
    </section>
  );
}

'use client';

import { apiFetch } from '@/lib/api/client';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import PageHero from '@/components/ui/PageHero';
import Reveal from '@/components/ui/Reveal';
import { APP_IMAGES } from '@/lib/visual-assets';
import {
  attemptStatusClasses,
  formatAttentionReason,
  type DashboardMetrics,
  type DashboardProjectSummary,
} from '@/types/reports';
import ReportExportButtons from '@/components/reports/ReportExportButtons';
import ThemeSelector from '@/components/ui-theme/ThemeSelector';

function formatTimestamp(value: string | null | undefined): string {
  if (!value) return 'N/A';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString();
}

function MetricCard({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: 'default' | 'good' | 'warn' | 'bad';
}) {
  const toneClass =
    tone === 'good'
      ? 'text-primary'
      : tone === 'warn'
        ? 'text-warning'
        : tone === 'bad'
          ? 'text-destructive'
          : 'text-foreground';
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={`mt-1 text-[24px] font-bold leading-none ${toneClass}`}>{value}</div>
      {hint && <div className="mt-1.5 text-[11px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

function ProjectCard({ project }: { project: DashboardProjectSummary }) {
  const latest = project.latest_attempt;
  return (
    <div
      className="rounded-2xl border border-border bg-surface-low p-5 flex flex-col gap-3"
      data-testid={`dashboard-project-${project.id}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold truncate">
            {project.category || 'Uncategorized'}
          </div>
          <Link
            href={`/projects/${project.id}`}
            className="text-[16px] font-bold text-foreground hover:text-primary transition-colors block truncate"
          >
            {project.title || 'Untitled project'}
          </Link>
          <div className="text-[12px] text-muted-foreground mt-0.5 truncate">
            {[project.target_location, project.city, project.region].filter(Boolean).join(', ') ||
              'Location not specified'}
          </div>
        </div>
        <span
          className={`shrink-0 px-2 py-0.5 rounded-full border text-[10px] font-mono uppercase font-bold ${
            attemptStatusClasses(project.status)
          }`}
        >
          {project.status.replace(/_/g, ' ')}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 text-[12px]">
        <div className="rounded-xl border border-border bg-card p-2.5">
          <div className="text-[10px] uppercase font-mono text-muted-foreground">Attempts</div>
          <div className="font-bold text-foreground">{project.attempt_count}</div>
        </div>
        <div className="rounded-xl border border-border bg-card p-2.5">
          <div className="text-[10px] uppercase font-mono text-muted-foreground">Latest status</div>
          <div className="font-bold text-foreground">{latest ? latest.status : 'None'}</div>
        </div>
      </div>

      {latest && (
        <div className="rounded-xl border border-border bg-surface-low p-3 text-[12px] flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-secondary">
              Attempt #{latest.attempt_number ?? '?'}
            </span>
            <span className="text-[11px] text-muted-foreground">{formatTimestamp(latest.created_at)}</span>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            {latest.preliminary_score !== null && (
              <span>
                <span className="text-secondary font-semibold">PRELIMINARY</span>{' '}
                {latest.preliminary_score}
              </span>
            )}
            {latest.detailed_score !== null && (
              <span>
                Detailed score: <strong className="text-foreground">{latest.detailed_score}</strong>
                {latest.classification ? ` (${latest.classification})` : ''}
              </span>
            )}
            {latest.report_version !== null && (
              <span>Report v{latest.report_version}</span>
            )}
            {latest.scoring_mode && <span>Mode: {latest.scoring_mode}</span>}
          </div>
          {latest.failure_reason && (
            <p className="text-[11px] text-destructive">Failure: {latest.failure_reason}</p>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        {project.has_stale_data && (
          <span className="px-2 py-0.5 rounded-full border border-warning/30 bg-warning/10 text-warning text-[10px] font-semibold">
            Stale / incomplete snapshot
          </span>
        )}
        {project.missing_data_count > 0 && (
          <span className="px-2 py-0.5 rounded-full border border-destructive/30 bg-destructive/20 text-destructive text-[10px] font-semibold">
            {project.missing_data_count} missing data item(s)
          </span>
        )}
        {project.attention_reasons.map((reason) => (
          <span
            key={reason}
            className="px-2 py-0.5 rounded-full border border-border bg-card text-muted-foreground text-[10px] font-semibold"
          >
            {formatAttentionReason(reason)}
          </span>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Link
          href={`/projects/${project.id}/attempts`}
          className="rounded-lg border border-primary/30 bg-card hover:bg-muted px-3 py-1.5 text-[12px] font-semibold text-primary"
        >
          Attempt History
        </Link>
        <Link
          href={`/projects/${project.id}/feasibility`}
          className="rounded-lg border border-border bg-card hover:bg-muted px-3 py-1.5 text-[12px] font-semibold text-foreground"
        >
          Reports
        </Link>
        {latest && (
          <Link
            href={`/projects/${project.id}/attempts/${latest.id}`}
            className="rounded-lg border border-border bg-card hover:bg-muted px-3 py-1.5 text-[12px] font-semibold text-muted-foreground"
          >
            Latest Attempt
          </Link>
        )}
      </div>

      <ReportExportButtons
        projectId={project.id}
        available={{
          preliminary: project.has_preliminary_report,
          detailed: project.has_detailed_report,
        }}
        compact
      />
    </div>
  );
}

export default function EntrepreneurDashboardPage() {
  const router = useRouter();
  const [data, setData] = useState<DashboardMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        setLoading(true);
        setError(null);
        const res = await apiFetch('/api/dashboard/metrics');
        if (res.status === 401) {
          router.push('/login?redirectTo=/dashboard');
          return;
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          if (!cancelled) setError(body?.error || 'Failed to load dashboard metrics.');
          return;
        }
        const body = (await res.json()) as { data?: DashboardMetrics };
        if (!cancelled) setData(body.data ?? null);
      } catch {
        if (!cancelled) setError('Network error loading dashboard metrics.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [router, reloadKey]);

  const totals = data?.totals;

  return (
    <Reveal>
      <div className="min-h-screen bg-background text-foreground font-sans">
        <header className="fixed top-0 left-0 right-0 z-50 h-16 bg-background/90 backdrop-blur-xl border-b border-border/50">
          <div className="h-full max-w-[1440px] mx-auto px-4 md:px-8 flex items-center justify-between gap-4">
            <Link href="/" className="flex min-w-0 items-center gap-2.5" aria-label="Feasibility Advisor home">
              <div className="w-8 h-8 shrink-0 rounded-lg bg-primary/20 border border-primary/40 flex items-center justify-center text-primary">
                <span className="material-symbols-outlined text-[20px]">auto_awesome</span>
              </div>
              <span className="hidden font-semibold text-[17px] text-foreground sm:inline">Feasibility Advisor</span>
            </Link>
            <div className="flex shrink-0 items-center gap-3 text-[13px]">
              <ThemeSelector />
              <Link href="/projects" className="text-muted-foreground hover:text-foreground transition-colors">
                Projects
              </Link>
              <Link
                href="/wizard"
                className="bg-primary hover:bg-primary/90 text-primary-foreground px-3.5 py-1.5 rounded-xl font-bold text-[12px] whitespace-nowrap"
              >
                <span className="sm:hidden">New Idea</span>
                <span className="hidden sm:inline">New Business Idea</span>
              </Link>
            </div>
          </div>
        </header>

        <main className="pt-24 pb-20 max-w-[1440px] mx-auto px-4 md:px-8 flex flex-col gap-6">
          <PageHero
            eyebrow="Entrepreneur dashboard"
            title="Feasibility Dashboard"
            description="Track project progress, immutable feasibility attempts, report versions and data-freshness disclosures in one place."
            imageSrc={APP_IMAGES.dashboardWelcome.src}
            imageAlt={APP_IMAGES.dashboardWelcome.alt}
            actions={
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setReloadKey((key) => key + 1)}
                  disabled={loading}
                  className="rounded-xl border border-border bg-card hover:bg-muted px-3.5 py-2 text-[12px] font-semibold text-foreground disabled:opacity-50"
                >
                  Refresh
                </button>
                {data?.scope === 'admin' && (
                  <Link
                    href="/admin/feasibility"
                    className="rounded-xl border border-secondary/30 bg-card hover:bg-muted px-3.5 py-2 text-[12px] font-semibold text-secondary"
                  >
                    Admin Inspection
                  </Link>
                )}
              </div>
            }
          />

          {loading && !data && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4" data-testid="dashboard-loading">
              {[1, 2, 3, 4].map((n) => (
                <div
                  key={n}
                  className="h-28 rounded-2xl border border-border bg-card animate-pulse"
                />
              ))}
            </div>
          )}

          {error && (
            <div
              className="rounded-2xl border border-destructive/40 bg-destructive/20 p-4 flex items-center justify-between gap-3"
              role="alert"
              data-testid="dashboard-error"
            >
              <span className="text-[13px] text-destructive">{error}</span>
              <button
                type="button"
                onClick={() => setReloadKey((key) => key + 1)}
                className="rounded-lg border border-destructive/40 px-3 py-1.5 text-[12px] font-semibold text-destructive"
              >
                Retry
              </button>
            </div>
          )}

          {data && (
            <>
              <div className="rounded-2xl border border-border bg-surface-low p-4 text-[12px] text-muted-foreground flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-card text-primary font-mono text-[10px] uppercase">
                    {data.scope} scope
                  </span>
                  <span>Generated {formatTimestamp(data.generated_at)}</span>
                </div>
                <p>{data.disclosures.scope_note}</p>
                <p>
                  <strong className="text-foreground">Freshness:</strong>{' '}
                  {data.disclosures.freshness_note}
                </p>
                <p>
                  <strong className="text-foreground">Missing data:</strong>{' '}
                  {data.disclosures.missing_data_note}
                </p>
                {data.disclosures.attempts_unavailable_note && (
                  <p className="text-warning">{data.disclosures.attempts_unavailable_note}</p>
                )}
              </div>

              {totals && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4" data-testid="dashboard-kpis">
                  <MetricCard
                    label="Projects"
                    value={totals.projects}
                    hint={`${totals.projects_by_status.draft ?? 0} draft · ${
                      totals.projects_by_status.preliminary_ready ?? 0
                    } preliminary ready · ${totals.projects_by_status.completed ?? 0} completed`}
                  />
                  <MetricCard
                    label="Attempts"
                    value={totals.attempts}
                    hint={`${totals.projects_with_attempts} project(s) with attempts · ${totals.stale_attempts} stale`}
                  />
                  <MetricCard
                    label="Awaiting confirmation"
                    value={totals.projects_awaiting_confirmation}
                    hint="PRELIMINARY stage awaiting explicit category confirmation"
                    tone={totals.projects_awaiting_confirmation > 0 ? 'warn' : 'default'}
                  />
                  <MetricCard
                    label="Needs attention"
                    value={totals.projects_needing_attention}
                    hint={`${totals.projects_with_failed_attempts} with failed attempts · ${totals.projects_with_missing_data} with missing data`}
                    tone={totals.projects_needing_attention > 0 ? 'bad' : 'good'}
                  />
                  <MetricCard
                    label="Preliminary reports"
                    value={totals.preliminary_reports_available}
                    hint="PRELIMINARY artifacts exportable (JSON/CSV/print)"
                  />
                  <MetricCard
                    label="Detailed reports"
                    value={totals.detailed_reports_available}
                    hint="Provisional MCDA / limited-data reports available"
                  />
                  <MetricCard
                    label="AI advisory reports"
                    value={totals.advisory_reports_available}
                    hint="Linked to completed detailed analyses"
                  />
                  <MetricCard
                    label="Missing data items"
                    value={totals.unique_missing_data_items}
                    hint={`${totals.attempts_with_missing_data} attempt(s) disclose missing data`}
                    tone={totals.unique_missing_data_items > 0 ? 'warn' : 'default'}
                  />
                </div>
              )}

              {data.projects.length === 0 ? (
                <div
                  className="rounded-2xl border border-border bg-surface-low p-10 text-center flex flex-col items-center gap-3"
                  data-testid="dashboard-empty"
                >
                  <span className="material-symbols-outlined text-[42px] text-primary">
                    lightbulb
                  </span>
                  <h2 className="text-[18px] font-bold text-foreground">No projects yet</h2>
                  <p className="text-[13px] text-muted-foreground max-w-md">
                    Create your first business idea to generate a PRELIMINARY assessment and start
                    tracking immutable feasibility attempts.
                  </p>
                  <Link
                    href="/wizard"
                    className="mt-2 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground px-5 py-2 text-[13px] font-bold"
                  >
                    Start Guided Wizard
                  </Link>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                  {data.projects.map((project) => (
                    <ProjectCard key={project.id} project={project} />
                  ))}
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </Reveal>
  );
}

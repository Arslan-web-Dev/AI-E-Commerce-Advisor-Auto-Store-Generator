'use client';

import { apiFetch } from '@/lib/api/client';
import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import ReportExportButtons from '@/components/reports/ReportExportButtons';
import {
  attemptStatusClasses,
  formatAttentionReason,
  type AdminInspection,
  type AdminInspectionProject,
} from '@/types/reports';
import ThemeSelector from '@/components/ui-theme/ThemeSelector';

function formatTimestamp(value: string | null | undefined): string {
  if (!value) return 'N/A';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString();
}

function Kpi({ label, value, tone = 'default' }: { label: string; value: string | number; tone?: 'default' | 'warn' | 'bad' }) {
  const toneClass =
    tone === 'warn' ? 'text-warning' : tone === 'bad' ? 'text-destructive' : 'text-foreground';
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={`mt-1 text-[22px] font-bold leading-none ${toneClass}`}>{value}</div>
    </div>
  );
}

function ProjectInspectionCard({ project }: { project: AdminInspectionProject }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div
      className="rounded-2xl border border-border bg-surface-low p-4 flex flex-col gap-3"
      data-testid={`admin-feasibility-project-${project.id}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            href={`/projects/${project.id}`}
            className="text-[15px] font-bold text-foreground hover:text-primary"
          >
            {project.title || 'Untitled project'}
          </Link>
          <div className="text-[11px] text-muted-foreground mt-0.5 break-all">
            Project <span className="font-mono">{project.id}</span> · Owner{' '}
            <span className="font-mono">{project.owner_id || 'N/A'}</span>
          </div>
          <div className="text-[12px] text-muted-foreground mt-0.5">
            {[project.category, project.target_location, project.city, project.region]
              .filter(Boolean)
              .join(' · ') || 'No category/location'}
          </div>
        </div>
        <span
          className={`px-2 py-0.5 rounded-full border text-[10px] font-mono uppercase font-bold ${attemptStatusClasses(
            project.status
          )}`}
        >
          {project.status.replace(/_/g, ' ')}
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5 text-[10px] font-semibold">
        <span className="px-2 py-0.5 rounded bg-card text-secondary font-mono">
          {project.attempt_count} attempt(s)
        </span>
        {project.has_stale_data && (
          <span className="px-2 py-0.5 rounded border border-warning/30 bg-warning/10 text-warning">
            Stale / incomplete snapshot
          </span>
        )}
        {project.missing_data_count > 0 && (
          <span className="px-2 py-0.5 rounded border border-destructive/30 bg-destructive/20 text-destructive">
            {project.missing_data_count} missing item(s)
          </span>
        )}
        {project.attention_reasons.map((reason) => (
          <span
            key={reason}
            className="px-2 py-0.5 rounded border border-border bg-card text-muted-foreground"
          >
            {formatAttentionReason(reason)}
          </span>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={`/projects/${project.id}/attempts`}
          className="rounded-lg border border-primary/30 bg-card hover:bg-muted px-3 py-1.5 text-[12px] font-semibold text-primary"
        >
          Attempts
        </Link>
        <Link
          href={`/projects/${project.id}/feasibility`}
          className="rounded-lg border border-border bg-card hover:bg-muted px-3 py-1.5 text-[12px] font-semibold text-foreground"
        >
          Reports
        </Link>
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="rounded-lg border border-border bg-card hover:bg-muted px-3 py-1.5 text-[12px] font-semibold text-muted-foreground"
        >
          {expanded ? 'Hide attempts' : `Show attempts (${project.attempts.length})`}
        </button>
      </div>

      {expanded && (
        <div className="rounded-xl border border-border bg-surface-low p-3 flex flex-col gap-2 text-[12px]">
          {project.attempts.length === 0 ? (
            <div className="text-muted-foreground">No feasibility attempts recorded for this project.</div>
          ) : (
            project.attempts.map((attempt) => (
              <div
                key={attempt.id}
                className="rounded-lg border border-border bg-surface-low p-3 flex flex-col gap-2"
                data-testid={`admin-feasibility-attempt-${attempt.id}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-secondary">
                      Attempt #{attempt.attempt_number ?? '?'}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full border text-[10px] font-mono uppercase font-bold ${attemptStatusClasses(
                        attempt.status
                      )}`}
                    >
                      {attempt.status.replace(/_/g, ' ')}
                    </span>
                    {attempt.analysis_version && (
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {attempt.analysis_version}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-muted-foreground">
                    {formatTimestamp(attempt.created_at)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                  {attempt.preliminary_score !== null && (
                    <span>PRELIMINARY {attempt.preliminary_score}</span>
                  )}
                  {attempt.detailed_score !== null && (
                    <span>
                      Detailed {attempt.detailed_score}
                      {attempt.classification ? ` (${attempt.classification})` : ''}
                    </span>
                  )}
                  {attempt.report_version !== null && <span>Report v{attempt.report_version}</span>}
                  {attempt.has_stale_data && <span className="text-warning">Stale snapshot</span>}
                  {attempt.missing_data_count > 0 && (
                    <span className="text-destructive">
                      {attempt.missing_data_count} missing item(s)
                    </span>
                  )}
                </div>
                {attempt.failure_reason && (
                  <div className="text-[11px] text-destructive">
                    Failure: {attempt.failure_reason}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={`/projects/${project.id}/attempts/${attempt.id}`}
                    className="rounded-lg border border-border bg-card hover:bg-muted px-2.5 py-1 text-[11px] font-semibold text-foreground"
                  >
                    Inspect Attempt
                  </Link>
                </div>
                <ReportExportButtons
                  projectId={project.id}
                  attemptId={attempt.id}
                  available={{
                    preliminary: attempt.has_preliminary,
                    detailed: attempt.has_detailed,
                  }}
                  compact
                />
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export default function AdminFeasibilityInspectionPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [checking, setChecking] = useState(true);
  const [data, setData] = useState<AdminInspection | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    async function load() {
      setChecking(true);
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();
      if (authError || !user) {
        router.push('/login?redirectTo=/admin/feasibility');
        return;
      }
      const { data: profile } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .maybeSingle();
      if (profile?.role !== 'admin') {
        router.push('/account/security?error=unauthorized_admin');
        return;
      }
      setChecking(false);
      try {
        setLoading(true);
        setError(null);
        const res = await apiFetch('/api/admin/feasibility');
        if (res.status === 401) {
          router.push('/login?redirectTo=/admin/feasibility');
          return;
        }
        if (res.status === 403) {
          router.push('/account/security?error=unauthorized_admin');
          return;
        }
        const body = (await res.json().catch(() => ({}))) as {
          data?: AdminInspection;
          error?: string;
        };
        if (!res.ok) {
          setError(body.error || 'Failed to load admin feasibility inspection data.');
          return;
        }
        setData(body.data ?? null);
      } catch {
        setError('Network error loading admin feasibility inspection data.');
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [router, supabase, reloadKey]);

  const totals = data?.totals;

  return (
    <div className="min-h-screen bg-background text-foreground font-sans">
      <header className="fixed top-0 left-0 right-0 z-50 h-16 bg-background/90 backdrop-blur-xl border-b border-border/50">
        <div className="h-full max-w-[1440px] mx-auto px-4 md:px-8 flex items-center justify-between gap-4">
          <Link href="/admin" className="flex items-center gap-2 text-[13px] text-primary">
            ← Admin Command Center
          </Link>
          <div className="flex items-center gap-3">
            <ThemeSelector />
            <Link href="/dashboard" className="text-[13px] text-muted-foreground hover:text-foreground">
              Dashboard
            </Link>
          </div>
        </div>
      </header>

      <main className="pt-24 pb-20 max-w-[1440px] mx-auto px-4 md:px-8 flex flex-col gap-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-[11px] font-mono uppercase tracking-wider text-secondary">
              Admin inspection
            </div>
            <h1 className="text-[24px] font-bold text-foreground">Feasibility Attempts &amp; Reports</h1>
            <p className="text-[13px] text-muted-foreground mt-1">
              Owner-attributed read-only inspection of feasibility projects, immutable attempts,
              data freshness and report availability.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setReloadKey((key) => key + 1)}
            disabled={loading || checking}
            className="rounded-xl border border-border bg-card hover:bg-muted px-3.5 py-2 text-[12px] font-semibold text-foreground disabled:opacity-50"
          >
            Refresh
          </button>
        </div>

        {(checking || (loading && !data)) && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4" data-testid="admin-feasibility-loading">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-24 rounded-2xl border border-border bg-card animate-pulse"
              />
            ))}
          </div>
        )}

        {error && (
          <div
            className="rounded-2xl border border-destructive/40 bg-destructive/20 p-4 flex items-center justify-between gap-3"
            role="alert"
            data-testid="admin-feasibility-error"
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
                {data.sampled && (
                  <span className="text-warning font-semibold">
                    Sample limited to the most recent 500 records
                  </span>
                )}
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
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4" data-testid="admin-feasibility-kpis">
                <Kpi label="Projects" value={totals.projects} />
                <Kpi label="Attempts" value={totals.attempts} />
                <Kpi
                  label="Needing attention"
                  value={totals.projects_needing_attention}
                  tone={totals.projects_needing_attention > 0 ? 'warn' : 'default'}
                />
                <Kpi
                  label="Stale / missing data"
                  value={`${totals.projects_with_stale_data} / ${totals.projects_with_missing_data}`}
                  tone={
                    totals.projects_with_stale_data > 0 || totals.projects_with_missing_data > 0
                      ? 'warn'
                      : 'default'
                  }
                />
                <Kpi label="Preliminary reports" value={totals.preliminary_reports_available} />
                <Kpi label="Detailed reports" value={totals.detailed_reports_available} />
                <Kpi label="Advisory reports" value={totals.advisory_reports_available} />
                <Kpi
                  label="Attempts awaiting confirmation"
                  value={totals.projects_awaiting_confirmation}
                />
              </div>
            )}

            {data.projects.length === 0 ? (
              <div
                className="rounded-2xl border border-border bg-surface-low p-10 text-center text-[13px] text-muted-foreground"
                data-testid="admin-feasibility-empty"
              >
                No projects are available for inspection yet.
              </div>
            ) : (
              <div className="flex flex-col gap-3" data-testid="admin-feasibility-projects">
                {data.projects.map((project) => (
                  <ProjectInspectionCard key={project.id} project={project} />
                ))}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

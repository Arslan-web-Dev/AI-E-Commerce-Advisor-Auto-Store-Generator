'use client';

import { apiFetch } from '@/lib/api/client';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import PageHero from '@/components/ui/PageHero';
import ReportExportButtons from '@/components/reports/ReportExportButtons';
import { APP_IMAGES } from '@/lib/visual-assets';
import {
  attemptStatusClasses,
  type AttemptComparison,
  type AttemptRecord,
} from '@/types/reports';
import ThemeSelector from '@/components/ui-theme/ThemeSelector';

const MAX_COMPARE_ATTEMPTS = 5;
const MIN_COMPARE_ATTEMPTS = 2;

function formatTimestamp(value: string | null | undefined): string {
  if (!value) return 'N/A';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString();
}

function formatComparisonValue(value: unknown): string {
  if (value === null || value === undefined) return 'N/A';
  if (typeof value === 'string') return value.trim() === '' ? 'N/A' : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

interface AttemptProjectResponse {
  project?: { id: string; title?: string | null; category?: string | null };
}

interface AttemptsListResponse {
  project_id?: string;
  attempts?: AttemptRecord[];
  count?: number;
  unavailable?: boolean;
  error?: string;
}

export default function ProjectAttemptsHistoryPage() {
  const params = useParams();
  const router = useRouter();
  const projectId = typeof params?.id === 'string' ? params.id : '';

  const [projectTitle, setProjectTitle] = useState<string>('');
  const [attempts, setAttempts] = useState<AttemptRecord[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [comparison, setComparison] = useState<AttemptComparison | null>(null);
  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [creatingAttempt, setCreatingAttempt] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    async function load() {
      try {
        setLoading(true);
        setError(null);
        setComparison(null);
        setCompareError(null);
        setSelectedIds([]);

        const projectRes = await apiFetch(`/api/projects/${projectId}`);
        if (projectRes.status === 401) {
          router.push(`/login?redirectTo=/projects/${projectId}/attempts`);
          return;
        }
        if (projectRes.ok) {
          const projectBody = (await projectRes.json()) as AttemptProjectResponse;
          if (!cancelled) setProjectTitle(projectBody.project?.title || '');
        }

        const res = await apiFetch(`/api/projects/${projectId}/attempts`);
        if (res.status === 401) {
          router.push(`/login?redirectTo=/projects/${projectId}/attempts`);
          return;
        }
        const body = (await res.json().catch(() => ({}))) as AttemptsListResponse;
        if (!res.ok) {
          if (!cancelled) setError(body.error || 'Failed to load feasibility attempt history.');
          return;
        }
        if (!cancelled) {
          setAttempts(Array.isArray(body.attempts) ? body.attempts : []);
          setUnavailable(Boolean(body.unavailable));
        }
      } catch {
        if (!cancelled) setError('Network error loading feasibility attempt history.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [projectId, router, reloadKey]);

  const toggleSelection = (attemptId: string) => {
    setCompareError(null);
    setSelectedIds((prev) => {
      if (prev.includes(attemptId)) return prev.filter((id) => id !== attemptId);
      if (prev.length >= MAX_COMPARE_ATTEMPTS) {
        setCompareError(`Select at most ${MAX_COMPARE_ATTEMPTS} attempts to compare.`);
        return prev;
      }
      return [...prev, attemptId];
    });
  };

  const handleCompare = async () => {
    if (selectedIds.length < MIN_COMPARE_ATTEMPTS) {
      setCompareError(`Select at least ${MIN_COMPARE_ATTEMPTS} attempts to compare.`);
      return;
    }
    setComparing(true);
    setCompareError(null);
    try {
      const res = await apiFetch(
        `/api/projects/${projectId}/attempts/compare?ids=${encodeURIComponent(selectedIds.join(','))}`
      );
      const body = (await res.json().catch(() => ({}))) as {
        comparison?: AttemptComparison;
        error?: string;
        unavailable?: boolean;
      };
      if (!res.ok) {
        setCompareError(
          body.error ||
            (body.unavailable
              ? 'Attempt comparison is not available on this deployment.'
              : 'Failed to compare selected attempts.')
        );
        setComparison(null);
        return;
      }
      setComparison(body.comparison ?? null);
    } catch {
      setCompareError('Network error comparing selected attempts.');
    } finally {
      setComparing(false);
    }
  };

  const handleCreateAttempt = async () => {
    if (!projectId || creatingAttempt) return;
    setCreatingAttempt(true);
    setCreateError(null);
    try {
      const res = await apiFetch(`/api/projects/${projectId}/attempts`, {
        method: 'POST',
        json: { inputs: {} },
      });
      if (res.status === 401) {
        router.push(`/login?redirectTo=/projects/${projectId}/attempts`);
        return;
      }
      const body = (await res.json().catch(() => ({}))) as {
        attempt?: { id?: string; attempt_number?: number };
        error?: string;
        unavailable?: boolean;
      };
      if (!res.ok || !body.attempt?.id) {
        setCreateError(
          body.unavailable
            ? 'Feasibility attempts are not available on this deployment yet.'
            : body.error || 'Failed to create a new feasibility attempt.'
        );
        return;
      }
      router.push(`/projects/${projectId}/attempts/${body.attempt.id}`);
    } catch {
      setCreateError('Network error creating a new feasibility attempt.');
    } finally {
      setCreatingAttempt(false);
    }
  };

  const comparisonById = new Map<string, Record<string, unknown>>();
  if (comparison) {
    for (const row of comparison.attempts) comparisonById.set(row.id, row.values);
  }

  return (
    <div className="min-h-screen bg-background text-foreground font-sans">
      <main className="pt-10 pb-20 max-w-[1440px] mx-auto px-4 md:px-8 flex flex-col gap-6">
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <Link href={`/projects/${projectId}`} className="text-primary hover:underline">
            ← Back to Project
          </Link>
          <span className="text-muted-foreground">/</span>
          <Link href="/dashboard" className="text-muted-foreground hover:text-foreground">
            Dashboard
          </Link>
          <span className="text-muted-foreground">/</span>
          <span className="font-semibold">Attempt History</span>
          <ThemeSelector className="ml-auto" />
        </div>

        <PageHero
          eyebrow="Feasibility history"
          title={projectTitle ? `${projectTitle} — Attempt History` : 'Feasibility Attempt History'}
          description="Every feasibility attempt is preserved with its immutable inputs, lifecycle status and report links. Select 2–5 attempts to compare them side by side."
          imageSrc={APP_IMAGES.finance.src}
          imageAlt={APP_IMAGES.finance.alt}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCreateAttempt}
                disabled={creatingAttempt || loading || unavailable}
                data-testid="new-attempt-button"
                className="rounded-xl bg-primary hover:bg-primary/90 px-3.5 py-2 text-[12px] font-bold text-primary-foreground disabled:opacity-50"
              >
                {creatingAttempt ? 'Creating…' : 'New Attempt'}
              </button>
              <button
                type="button"
                onClick={() => setReloadKey((key) => key + 1)}
                disabled={loading}
                className="rounded-xl border border-border bg-card hover:bg-muted px-3.5 py-2 text-[12px] font-semibold text-foreground disabled:opacity-50"
              >
                Refresh
              </button>
              <Link
                href={`/projects/${projectId}/feasibility`}
                className="rounded-xl border border-primary/40 bg-card hover:bg-muted px-3.5 py-2 text-[12px] font-bold text-primary"
              >
                Open Feasibility &amp; Reports
              </Link>
            </div>
          }
        />

        {createError && (
          <div
            className="rounded-2xl border border-destructive/40 bg-destructive/20 p-4 text-[13px] text-destructive"
            role="alert"
            data-testid="new-attempt-error"
          >
            {createError}
          </div>
        )}

        {loading && (
          <div className="flex flex-col gap-3" data-testid="attempts-loading">
            {[1, 2, 3].map((n) => (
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
            data-testid="attempts-error"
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

        {!loading && unavailable && (
          <div className="rounded-2xl border border-warning/40 bg-warning/15 p-4 text-[12px] text-warning">
            Feasibility attempt history is not available on this deployment yet. Existing project and
            feasibility report records remain available.
          </div>
        )}

        {!loading && !unavailable && !error && attempts.length === 0 && (
          <div
            className="rounded-2xl border border-border bg-surface-low p-10 text-center flex flex-col items-center gap-3"
            data-testid="attempts-empty"
          >
            <span className="material-symbols-outlined text-[40px] text-secondary">history</span>
            <h2 className="text-[18px] font-bold text-foreground">No feasibility attempts yet</h2>
            <p className="text-[13px] text-muted-foreground max-w-lg">
              Generate a PRELIMINARY assessment and confirm the business category to create the first
              immutable feasibility attempt for this project.
            </p>
            <Link
              href={`/projects/${projectId}/feasibility`}
              className="mt-1 rounded-xl bg-primary hover:bg-primary/90 px-4 py-2 text-[13px] font-bold text-primary-foreground"
            >
              Go to Preliminary Assessment
            </Link>
          </div>
        )}

        {!loading && attempts.length > 0 && (
          <>
            <div className="rounded-2xl border border-border bg-surface-low p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="text-[12px] text-muted-foreground">
                <span className="font-semibold text-foreground">{attempts.length}</span> attempt(s) ·
                Select {MIN_COMPARE_ATTEMPTS}–{MAX_COMPARE_ATTEMPTS} to compare (
                <span className="font-mono text-primary">{selectedIds.length}</span> selected)
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {selectedIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedIds([]);
                      setComparison(null);
                      setCompareError(null);
                    }}
                    className="rounded-lg border border-border bg-card px-3 py-1.5 text-[11px] font-semibold text-muted-foreground"
                  >
                    Clear selection
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCompare}
                  disabled={
                    comparing ||
                    selectedIds.length < MIN_COMPARE_ATTEMPTS ||
                    selectedIds.length > MAX_COMPARE_ATTEMPTS
                  }
                  data-testid="compare-attempts-button"
                  className="rounded-lg bg-primary hover:bg-primary/90 px-3.5 py-1.5 text-[12px] font-bold text-primary-foreground disabled:opacity-40"
                >
                  {comparing ? 'Comparing…' : 'Compare selected attempts'}
                </button>
              </div>
            </div>

            {compareError && (
              <div
                className="rounded-xl border border-destructive/40 bg-destructive/20 px-4 py-3 text-[12px] text-destructive"
                role="alert"
                data-testid="compare-error"
              >
                {compareError}
              </div>
            )}

            {comparison && (
              <div
                className="rounded-2xl border border-border bg-surface-low p-4 overflow-x-auto"
                data-testid="attempt-comparison"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h2 className="text-[15px] font-bold text-foreground">
                    Attempt Comparison ({comparison.attempt_count} attempts)
                  </h2>
                  <span className="text-[11px] font-mono text-muted-foreground">
                    {comparison.differing_fields.length} differing field(s) · generated{' '}
                    {formatTimestamp(comparison.generated_at)}
                  </span>
                </div>
                <table className="w-full text-left text-[12px]">
                  <thead>
                    <tr className="border-b border-border text-[10px] uppercase font-mono text-muted-foreground">
                      <th className="py-2 pr-3">Field</th>
                      {comparison.attempts.map((row) => (
                        <th key={row.id} className="py-2 px-3">
                          <Link
                            href={`/projects/${projectId}/attempts/${row.id}`}
                            className="text-secondary hover:underline"
                          >
                            Attempt #{row.attempt_number}
                          </Link>
                          <div className="font-normal normal-case text-[10px] text-muted-foreground">
                            {row.status}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {comparison.fields.map(({ field, differs }) => (
                      <tr
                        key={field}
                        className={differs ? 'bg-warning/5' : undefined}
                        data-differs={differs ? 'true' : 'false'}
                      >
                        <th
                          scope="row"
                          className="py-2 pr-3 font-mono text-[11px] text-muted-foreground align-top whitespace-nowrap"
                        >
                          {field}
                          {differs && (
                            <span className="ml-1.5 text-[9px] uppercase text-warning">
                              differs
                            </span>
                          )}
                        </th>
                        {comparison.attempts.map((row) => (
                          <td key={row.id} className="py-2 px-3 align-top text-foreground break-words">
                            {formatComparisonValue(comparisonById.get(row.id)?.[field])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex flex-col gap-4" data-testid="attempts-list">
              {attempts.map((attempt, index) => {
                const preliminaryAvailable = Boolean(
                  attempt.preliminary_assessment_id ||
                    attempt.preliminary_result ||
                    attempt.preliminary_label ||
                    (attempt.preliminary_score !== undefined &&
                      attempt.preliminary_score !== null)
                );
                const detailedAvailable = Boolean(
                  attempt.feasibility_report_id ||
                    attempt.detailed_result ||
                    (attempt.detailed_score !== undefined && attempt.detailed_score !== null)
                );
                const selected = selectedIds.includes(attempt.id);
                return (
                  <div
                    key={attempt.id}
                    className={`rounded-2xl border bg-surface-low p-5 flex flex-col gap-3 ${
                      selected ? 'border-primary/60' : 'border-border'
                    }`}
                    data-testid={`attempt-row-${attempt.attempt_number}`}
                  >
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <label className="flex items-center gap-2 pt-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() => toggleSelection(attempt.id)}
                            aria-label={`Select attempt ${attempt.attempt_number} for comparison`}
                            className="h-4 w-4 accent-primary"
                          />
                        </label>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[16px] font-bold text-foreground">
                              Attempt #{attempt.attempt_number}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full border text-[10px] font-mono uppercase font-bold ${attemptStatusClasses(
                                attempt.status
                              )}`}
                            >
                              {attempt.status.replace(/_/g, ' ')}
                            </span>
                            {attempt.report_version !== null &&
                              attempt.report_version !== undefined && (
                                <span className="px-2 py-0.5 rounded-full border border-border bg-card text-[10px] font-mono text-muted-foreground">
                                  Report v{attempt.report_version}
                                </span>
                              )}
                            {attempt.analysis_version && (
                              <span className="text-[10px] font-mono text-muted-foreground">
                                {attempt.analysis_version}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-[12px] text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
                            <span>
                              {attempt.confirmed_category || attempt.category || 'Category N/A'}
                            </span>
                            <span>
                              {[attempt.target_location, attempt.city].filter(Boolean).join(', ') ||
                                'Location N/A'}
                            </span>
                            <span>Created {formatTimestamp(attempt.created_at)}</span>
                            {attempt.completed_at && (
                              <span>Completed {formatTimestamp(attempt.completed_at)}</span>
                            )}
                            {attempt.failed_at && (
                              <span className="text-destructive">
                                Failed {formatTimestamp(attempt.failed_at)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 md:justify-end">
                        <Link
                          href={`/projects/${projectId}/attempts/${attempt.id}`}
                          className="rounded-lg border border-secondary/30 bg-card hover:bg-muted px-3 py-1.5 text-[12px] font-semibold text-secondary"
                        >
                          View Attempt #{attempt.attempt_number}
                        </Link>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[12px]">
                      <div className="rounded-xl border border-border bg-card p-2.5">
                        <div className="text-[10px] uppercase font-mono text-muted-foreground">
                          Preliminary
                        </div>
                        <div className="font-semibold text-secondary">
                          {attempt.preliminary_score !== undefined &&
                          attempt.preliminary_score !== null
                            ? `${attempt.preliminary_score} (PRELIMINARY)`
                            : preliminaryAvailable
                              ? 'PRELIMINARY available'
                              : 'Not generated'}
                        </div>
                      </div>
                      <div className="rounded-xl border border-border bg-card p-2.5">
                        <div className="text-[10px] uppercase font-mono text-muted-foreground">
                          Detailed score
                        </div>
                        <div className="font-semibold text-foreground">
                          {attempt.detailed_score !== undefined && attempt.detailed_score !== null
                            ? `${attempt.detailed_score}${
                                attempt.classification ? ` · ${attempt.classification}` : ''
                              }`
                            : detailedAvailable
                              ? 'Available'
                              : 'Not generated'}
                        </div>
                      </div>
                      <div className="rounded-xl border border-border bg-card p-2.5">
                        <div className="text-[10px] uppercase font-mono text-muted-foreground">Scoring</div>
                        <div className="font-semibold text-foreground">
                          {attempt.scoring_mode || 'N/A'}
                        </div>
                      </div>
                      <div className="rounded-xl border border-border bg-card p-2.5">
                        <div className="text-[10px] uppercase font-mono text-muted-foreground">Missing data</div>
                        <div
                          className={`font-semibold ${
                            (attempt.missing_data?.length ?? 0) > 0
                              ? 'text-warning'
                              : 'text-foreground'
                          }`}
                        >
                          {Array.isArray(attempt.missing_data) ? attempt.missing_data.length : 0}{' '}
                          item(s)
                        </div>
                      </div>
                    </div>

                    {attempt.failure_reason && (
                      <p className="text-[12px] text-destructive">
                        Failure reason: {attempt.failure_reason}
                      </p>
                    )}

                    {(preliminaryAvailable || detailedAvailable) && (
                      <ReportExportButtons
                        projectId={projectId}
                        attemptId={attempt.id}
                        compact
                        available={{
                          preliminary: preliminaryAvailable,
                          detailed: detailedAvailable,
                        }}
                      />
                    )}

                    {index === attempts.length - 1 && (
                      <div className="text-[11px] text-muted-foreground border-t border-border/60 pt-3">
                        Retrying a failed attempt creates a brand-new attempt; previous attempt
                        inputs and reports are never overwritten or deleted.
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

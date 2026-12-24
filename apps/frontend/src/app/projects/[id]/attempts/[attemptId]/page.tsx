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
  type AttemptDetailResponse,
  type AttemptRecord,
} from '@/types/reports';
import ThemeSelector from '@/components/ui-theme/ThemeSelector';

function formatTimestamp(value: string | null | undefined): string {
  if (!value) return 'N/A';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString();
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return 'N/A';
  if (typeof value === 'string') return value.trim() === '' ? 'N/A' : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function formatItem(item: unknown): string {
  if (typeof item === 'string') return item;
  if (item && typeof item === 'object') {
    const record = item as Record<string, unknown>;
    const label =
      (typeof record.field === 'string' && record.field) ||
      (typeof record.item === 'string' && record.item) ||
      (typeof record.name === 'string' && record.name) ||
      (typeof record.label === 'string' && record.label) ||
      '';
    const reason =
      (typeof record.reason === 'string' && record.reason) ||
      (typeof record.detail === 'string' && record.detail) ||
      '';
    if (label && reason) return `${label}: ${reason}`;
    if (label) return label;
  }
  return formatValue(item);
}

function DataRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-border/60 py-2 last:border-b-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
      <span className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground shrink-0 sm:w-52">
        {label}
      </span>
      <span className="text-[13px] text-foreground break-words min-w-0">{value}</span>
    </div>
  );
}

interface TimelineStep {
  label: string;
  value: string | null | undefined;
  done: boolean;
}

export default function AttemptDetailPage() {
  const params = useParams();
  const router = useRouter();
  const projectId = typeof params?.id === 'string' ? params.id : '';
  const attemptId = typeof params?.attemptId === 'string' ? params.attemptId : '';

  const [data, setData] = useState<AttemptDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [actionBusy, setActionBusy] = useState<'preliminary' | 'confirm' | 'retry' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [confirmChecked, setConfirmChecked] = useState(false);

  useEffect(() => {
    if (!projectId || !attemptId) return;
    let cancelled = false;
    async function load() {
      try {
        setLoading(true);
        setError(null);
        setUnavailable(false);
        const res = await apiFetch(`/api/projects/${projectId}/attempts/${attemptId}`);
        if (res.status === 401) {
          router.push(`/login?redirectTo=/projects/${projectId}/attempts/${attemptId}`);
          return;
        }
        const body = (await res.json().catch(() => ({}))) as Partial<AttemptDetailResponse> & {
          error?: string;
          unavailable?: boolean;
        };
        if (!res.ok) {
          if (body.unavailable) {
            if (!cancelled) setUnavailable(true);
            return;
          }
          if (!cancelled) setError(body.error || 'Failed to load feasibility attempt.');
          return;
        }
        if (!cancelled && body.attempt) {
          setData({
            project_id: body.project_id || projectId,
            attempt: body.attempt as AttemptRecord,
            resources:
              body.resources ?? {
                preliminary: null,
                aggregation_snapshot: null,
                collection_run: null,
                processing_run: null,
                feasibility_report: null,
                advisory_report: null,
              },
            disclosures:
              body.disclosures ?? {
                freshness: {},
                missing_data: [],
                stale: false,
                provenance: {},
                snapshot_validation_status: null,
                snapshot_expires_at: null,
              },
          });
        }
      } catch {
        if (!cancelled) setError('Network error loading feasibility attempt.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [projectId, attemptId, router, reloadKey]);

  const attempt = data?.attempt;
  const resources = data?.resources;
  const disclosures = data?.disclosures;

  const handleGeneratePreliminary = async () => {
    if (!projectId || !attemptId || actionBusy) return;
    setActionBusy('preliminary');
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await apiFetch(`/api/projects/${projectId}/attempts/${attemptId}/preliminary`, {
        method: 'POST',
      });
      if (res.status === 401) {
        router.push(`/login?redirectTo=/projects/${projectId}/attempts/${attemptId}`);
        return;
      }
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        details?: unknown;
      };
      if (!res.ok) {
        setActionError(body.error || 'Failed to generate the preliminary assessment.');
        return;
      }
      setActionMessage(
        body.message ||
          'PRELIMINARY assessment generated. Review it and confirm the business category before detailed analysis starts.'
      );
      setConfirmChecked(false);
      setReloadKey((key) => key + 1);
    } catch {
      setActionError('Network error generating the preliminary assessment.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleConfirmAttempt = async () => {
    if (!projectId || !attemptId || !attempt || actionBusy || !confirmChecked) return;
    const category = String(attempt.confirmed_category || attempt.category || '').trim();
    if (!category) {
      setActionError('This attempt has no category to confirm.');
      return;
    }
    setActionBusy('confirm');
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await apiFetch(`/api/projects/${projectId}/attempts/${attemptId}/confirm`, {
        method: 'POST',
        json: { confirmed: true, confirmed_category: category },
      });
      if (res.status === 401) {
        router.push(`/login?redirectTo=/projects/${projectId}/attempts/${attemptId}`);
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        setActionError(body.error || 'Failed to confirm this feasibility attempt.');
        return;
      }
      setActionMessage(
        body.message ||
          'Preliminary assessment confirmed. Detailed feasibility analysis has started.'
      );
      setConfirmChecked(false);
      setReloadKey((key) => key + 1);
    } catch {
      setActionError('Network error confirming this feasibility attempt.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleRetryAttempt = async () => {
    if (!projectId || !attempt || actionBusy) return;
    setActionBusy('retry');
    setActionError(null);
    setActionMessage(null);
    try {
      const res = await apiFetch(`/api/projects/${projectId}/attempts`, {
        method: 'POST',
        json: { retry_of_attempt_id: attempt.id, inputs: {} },
      });
      if (res.status === 401) {
        router.push(`/login?redirectTo=/projects/${projectId}/attempts`);
        return;
      }
      const body = (await res.json().catch(() => ({}))) as {
        attempt?: { id?: string };
        error?: string;
      };
      if (!res.ok || !body.attempt?.id) {
        setActionError(body.error || 'Failed to create a retry attempt.');
        return;
      }
      router.push(`/projects/${projectId}/attempts/${body.attempt.id}`);
    } catch {
      setActionError('Network error creating a retry attempt.');
    } finally {
      setActionBusy(null);
    }
  };

  const timeline: TimelineStep[] = attempt
    ? [
        { label: 'Attempt created', value: attempt.created_at, done: Boolean(attempt.created_at) },
        { label: 'Category confirmed', value: attempt.confirmed_at, done: Boolean(attempt.confirmed_at) },
        { label: 'Submitted for analysis', value: attempt.submitted_at, done: Boolean(attempt.submitted_at) },
        { label: 'Completed', value: attempt.completed_at, done: Boolean(attempt.completed_at) },
        { label: 'Failed', value: attempt.failed_at, done: Boolean(attempt.failed_at) },
      ]
    : [];

  const missingItems = Array.isArray(disclosures?.missing_data) ? disclosures.missing_data : [];
  const freshness = (disclosures?.freshness ?? {}) as Record<string, unknown>;
  const provenance = (disclosures?.provenance ?? {}) as Record<string, unknown>;
  const preliminaryAvailable = Boolean(resources?.preliminary || attempt?.preliminary_result);
  const detailedAvailable = Boolean(resources?.feasibility_report || attempt?.detailed_result);

  return (
    <div className="min-h-screen bg-background text-foreground font-sans">
      <main className="pt-10 pb-20 max-w-[1440px] mx-auto px-4 md:px-8 flex flex-col gap-6">
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <Link href={`/projects/${projectId}/attempts`} className="text-primary hover:underline">
            ← Attempt History
          </Link>
          <span className="text-muted-foreground">/</span>
          <Link href={`/projects/${projectId}`} className="text-muted-foreground hover:text-foreground">
            Project
          </Link>
          <span className="text-muted-foreground">/</span>
          <Link href="/dashboard" className="text-muted-foreground hover:text-foreground">
            Dashboard
          </Link>
          <ThemeSelector className="ml-auto" />
        </div>

        <PageHero
          eyebrow="Immutable feasibility attempt"
          title={
            attempt
              ? `${attempt.title || 'Project'} — Attempt #${attempt.attempt_number}`
              : 'Feasibility Attempt Detail'
          }
          description="Inspect the immutable inputs, lifecycle timestamps, linked analysis resources, and data-freshness disclosures captured for this attempt."
          imageSrc={APP_IMAGES.finance.src}
          imageAlt={APP_IMAGES.finance.alt}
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
              <Link
                href={`/projects/${projectId}/feasibility`}
                className="rounded-xl bg-primary hover:bg-primary/90 px-3.5 py-2 text-[12px] font-bold text-primary-foreground"
              >
                Feasibility &amp; Reports
              </Link>
            </div>
          }
        />

        {loading && (
          <div className="flex flex-col gap-3" data-testid="attempt-detail-loading">
            {[1, 2, 3].map((n) => (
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
            data-testid="attempt-detail-error"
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
          <div
            className="rounded-2xl border border-warning/40 bg-warning/15 p-4 text-[12px] text-warning"
            data-testid="attempt-detail-unavailable"
          >
            Feasibility attempt records are not available on this deployment yet. Existing project
            and feasibility report records remain available.
          </div>
        )}

        {!loading && !error && !unavailable && attempt && resources && disclosures && (
          <>
            {(attempt.status === 'draft' ||
              attempt.status === 'preliminary_ready' ||
              attempt.status === 'failed' ||
              actionError ||
              actionMessage) && (
              <div
                className="rounded-2xl border border-border bg-surface-low p-5 flex flex-col gap-3"
                data-testid="attempt-actions"
              >
                <h2 className="text-[15px] font-bold text-foreground">Attempt workflow</h2>

                {actionError && (
                  <div
                    className="rounded-xl border border-destructive/40 bg-destructive/20 px-4 py-3 text-[12px] text-destructive"
                    role="alert"
                    data-testid="attempt-action-error"
                  >
                    {actionError}
                  </div>
                )}

                {actionMessage && (
                  <div
                    className="rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-[12px] text-primary"
                    role="status"
                    data-testid="attempt-action-message"
                  >
                    {actionMessage}
                  </div>
                )}

                {attempt.status === 'draft' && (
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <p className="text-[12px] text-muted-foreground max-w-2xl">
                      This attempt has immutable inputs. Generate its deterministic PRELIMINARY
                      assessment first; Smart Data Aggregation will not start until you explicitly
                      confirm the business category.
                    </p>
                    <button
                      type="button"
                      onClick={handleGeneratePreliminary}
                      disabled={actionBusy !== null}
                      data-testid="generate-attempt-preliminary-button"
                      className="rounded-xl bg-primary hover:bg-primary/90 px-4 py-2 text-[12px] font-bold text-primary-foreground disabled:opacity-50 whitespace-nowrap"
                    >
                      {actionBusy === 'preliminary'
                        ? 'Generating PRELIMINARY…'
                        : 'Generate PRELIMINARY Assessment'}
                    </button>
                  </div>
                )}

                {attempt.status === 'preliminary_ready' && (
                  <div className="flex flex-col gap-3">
                    <p className="text-[12px] text-muted-foreground">
                      Review the PRELIMINARY assessment before continuing. Full aggregation starts
                      only after explicit confirmation of the business category.
                    </p>
                    <label className="flex items-start gap-2 text-[12px] text-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmChecked}
                        onChange={(e) => setConfirmChecked(e.target.checked)}
                        disabled={actionBusy !== null}
                        data-testid="attempt-confirm-checkbox"
                        className="mt-0.5 h-4 w-4 accent-primary"
                      />
                      <span>
                        I confirm the business category is{' '}
                        <strong>{attempt.confirmed_category || attempt.category || 'N/A'}</strong>{' '}
                        and I want to start Smart Data Aggregation for this attempt.
                      </span>
                    </label>
                    <div>
                      <button
                        type="button"
                        onClick={handleConfirmAttempt}
                        disabled={!confirmChecked || actionBusy !== null}
                        data-testid="confirm-attempt-button"
                        className="rounded-xl bg-primary hover:bg-primary/90 px-4 py-2 text-[12px] font-bold text-primary-foreground disabled:opacity-40"
                      >
                        {actionBusy === 'confirm'
                          ? 'Confirming & starting analysis…'
                          : 'Confirm & Start Detailed Analysis'}
                      </button>
                    </div>
                  </div>
                )}

                {attempt.status === 'failed' && (
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <p className="text-[12px] text-muted-foreground max-w-2xl">
                      Failed attempts are immutable and never overwritten. Retrying creates a brand
                      new attempt with a copy of these inputs; the failed attempt stays in history.
                    </p>
                    <button
                      type="button"
                      onClick={handleRetryAttempt}
                      disabled={actionBusy !== null}
                      data-testid="retry-attempt-button"
                      className="rounded-xl bg-primary hover:bg-primary/90 px-4 py-2 text-[12px] font-bold text-primary-foreground disabled:opacity-50 whitespace-nowrap"
                    >
                      {actionBusy === 'retry' ? 'Creating retry attempt…' : 'Retry as New Attempt'}
                    </button>
                  </div>
                )}
              </div>
            )}

            <div
              className="rounded-2xl border border-border bg-surface-low p-5 flex flex-col gap-4"
              data-testid="attempt-detail-summary"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2.5 py-1 rounded-full border text-[11px] font-mono uppercase font-bold ${attemptStatusClasses(
                      attempt.status
                    )}`}
                    data-testid="attempt-detail-status"
                  >
                    {attempt.status.replace(/_/g, ' ')}
                  </span>
                  {attempt.analysis_version && (
                    <span className="px-2 py-0.5 rounded bg-card text-muted-foreground font-mono text-[10px]">
                      {attempt.analysis_version}
                    </span>
                  )}
                  {attempt.report_version !== null && attempt.report_version !== undefined && (
                    <span className="px-2 py-0.5 rounded bg-card text-secondary font-mono text-[10px]">
                      report v{attempt.report_version}
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-muted-foreground">
                  Created {formatTimestamp(attempt.created_at)}
                </span>
              </div>

              {attempt.failure_reason && (
                <div className="rounded-xl border border-destructive/30 bg-destructive/15 p-3 text-[12px] text-destructive">
                  <strong>Failure reason:</strong> {attempt.failure_reason}
                </div>
              )}

              <div>
                <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground mb-2">
                  Lifecycle timeline
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                  {timeline.map((step) => (
                    <div
                      key={step.label}
                      className={`rounded-xl border p-3 ${
                        step.done
                          ? 'border-primary/30 bg-primary/10'
                          : 'border-border bg-card'
                      }`}
                    >
                      <div
                        className={`text-[10px] font-mono uppercase tracking-wider ${
                          step.done ? 'text-primary' : 'text-muted-foreground'
                        }`}
                      >
                        {step.label}
                      </div>
                      <div className="mt-1 text-[11px] text-foreground break-words">
                        {formatTimestamp(step.value)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[12px]">
                <div className="rounded-xl border border-border bg-card p-2.5">
                  <div className="text-[10px] uppercase font-mono text-muted-foreground">Preliminary</div>
                  <div className="font-bold text-foreground">
                    {attempt.preliminary_score !== null && attempt.preliminary_score !== undefined
                      ? `${attempt.preliminary_score}${attempt.preliminary_label ? ` · ${attempt.preliminary_label}` : ''}`
                      : formatValue(
                          (attempt.preliminary_result as Record<string, unknown> | null | undefined)
                            ?.score
                        )}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-card p-2.5">
                  <div className="text-[10px] uppercase font-mono text-muted-foreground">Detailed score</div>
                  <div className="font-bold text-foreground">
                    {attempt.detailed_score !== null && attempt.detailed_score !== undefined
                      ? `${attempt.detailed_score}${attempt.classification ? ` · ${attempt.classification}` : ''}`
                      : formatValue(
                          (attempt.detailed_result as Record<string, unknown> | null | undefined)
                            ?.score_value
                        )}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-card p-2.5">
                  <div className="text-[10px] uppercase font-mono text-muted-foreground">Scoring mode</div>
                  <div className="font-bold text-foreground">
                    {attempt.scoring_mode ||
                      formatValue(
                        (attempt.detailed_result as Record<string, unknown> | null | undefined)
                          ?.scoring_mode
                      )}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-card p-2.5">
                  <div className="text-[10px] uppercase font-mono text-muted-foreground">Risk level</div>
                  <div className="font-bold text-foreground">
                    {attempt.risk_level ||
                      formatValue(
                        (attempt.detailed_result as Record<string, unknown> | null | undefined)
                          ?.risk_level
                      )}
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div
                className="rounded-2xl border border-border bg-surface-low p-5"
                data-testid="attempt-detail-disclosures"
              >
                <h2 className="text-[15px] font-bold text-foreground mb-2">
                  Freshness &amp; missing-data disclosures
                </h2>
                <DataRow
                  label="Stale data flag"
                  value={
                    disclosures.stale ? (
                      <span className="text-warning font-semibold">Stale / incomplete snapshot</span>
                    ) : (
                      'No stale-data flag recorded'
                    )
                  }
                />
                <DataRow
                  label="Snapshot validation"
                  value={formatValue(disclosures.snapshot_validation_status)}
                />
                <DataRow
                  label="Snapshot expires"
                  value={formatTimestamp(disclosures.snapshot_expires_at)}
                />
                <DataRow
                  label="Freshness summary"
                  value={formatValue(
                    freshness.snapshot_freshness_summary ??
                      freshness.snapshot_scope_key ??
                      freshness
                  )}
                />
                <DataRow
                  label="Missing data items"
                  value={
                    missingItems.length === 0
                      ? 'None reported'
                      : `${missingItems.length} item(s)`
                  }
                />
                {missingItems.length > 0 && (
                  <ul className="mt-2 list-disc pl-5 text-[12px] text-destructive space-y-1">
                    {missingItems.map((item, index) => (
                      <li key={`${index}-${formatItem(item)}`}>{formatItem(item)}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-2xl border border-border bg-surface-low p-5">
                <h2 className="text-[15px] font-bold text-foreground mb-2">
                  Provenance &amp; report exports
                </h2>
                <DataRow
                  label="Provenance"
                  value={
                    Object.keys(provenance).length === 0
                      ? 'Not recorded'
                      : formatValue(provenance)
                  }
                />
                <div className="mt-4 flex flex-col gap-2">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
                    Export this attempt&apos;s reports
                  </div>
                  <ReportExportButtons
                    projectId={projectId}
                    attemptId={attempt.id}
                    available={{
                      preliminary: preliminaryAvailable,
                      detailed: detailedAvailable,
                    }}
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div
                className="rounded-2xl border border-border bg-surface-low p-5"
                data-testid="attempt-detail-inputs"
              >
                <h2 className="text-[15px] font-bold text-foreground mb-2">
                  Immutable attempt inputs
                </h2>
                <DataRow label="Category" value={formatValue(attempt.confirmed_category || attempt.category)} />
                <DataRow label="Custom category" value={formatValue(attempt.custom_category)} />
                <DataRow label="Idea description" value={formatValue(attempt.idea_description)} />
                <DataRow
                  label="Target location"
                  value={formatValue(
                    [attempt.target_location, attempt.city, attempt.district, attempt.region, attempt.country]
                      .filter(Boolean)
                      .join(', ')
                  )}
                />
                <DataRow
                  label="Coordinates / radius"
                  value={formatValue({
                    lat: attempt.lat,
                    lng: attempt.lng,
                    radius_km: attempt.radius_km,
                  })}
                />
                <DataRow
                  label="Budget"
                  value={formatValue({
                    amount: attempt.budget_amount,
                    currency: attempt.budget_currency,
                    budget_pkr: attempt.budget_pkr,
                  })}
                />
                <DataRow label="Business model" value={formatValue(attempt.business_model)} />
                <DataRow label="Business scale" value={formatValue(attempt.business_scale)} />
                <DataRow label="Storefront footprint" value={formatValue(attempt.storefront_footprint)} />
                <DataRow label="Target audience" value={formatValue(attempt.target_audience)} />
                <DataRow label="Product types" value={formatValue(attempt.product_types)} />
                <DataRow label="Additional inputs" value={formatValue(attempt.inputs)} />
              </div>

              <div className="rounded-2xl border border-border bg-surface-low p-5">
                <h2 className="text-[15px] font-bold text-foreground mb-2">
                  Linked attempt resources
                </h2>
                <DataRow
                  label="Preliminary assessment"
                  value={
                    resources.preliminary
                      ? formatValue({
                          id: resources.preliminary.id,
                          created_at: resources.preliminary.created_at,
                        })
                      : attempt.preliminary_assessment_id || 'Not linked'
                  }
                />
                <DataRow
                  label="Aggregation snapshot"
                  value={
                    resources.aggregation_snapshot
                      ? formatValue({
                          id: resources.aggregation_snapshot.id,
                          status: resources.aggregation_snapshot.status,
                          validation_status: resources.aggregation_snapshot.validation_status,
                          expires_at: resources.aggregation_snapshot.expires_at,
                        })
                      : attempt.aggregation_snapshot_id || 'Not linked'
                  }
                />
                <DataRow
                  label="Collection / aggregation run"
                  value={
                    resources.collection_run
                      ? formatValue({
                          id: resources.collection_run.id,
                          status: resources.collection_run.status,
                        })
                      : attempt.aggregation_run_id || 'Not linked'
                  }
                />
                <DataRow
                  label="Processing run"
                  value={
                    resources.processing_run
                      ? formatValue({
                          id: resources.processing_run.id,
                          status: resources.processing_run.status,
                        })
                      : attempt.processing_run_id || 'Not linked'
                  }
                />
                <DataRow
                  label="Detailed feasibility report"
                  value={
                    resources.feasibility_report
                      ? formatValue({
                          id: resources.feasibility_report.id,
                          scoring_mode: resources.feasibility_report.scoring_mode,
                          report_version: resources.feasibility_report.report_version,
                          status: resources.feasibility_report.status,
                        })
                      : attempt.feasibility_report_id || 'Not linked'
                  }
                />
                <DataRow
                  label="Advisory report"
                  value={
                    resources.advisory_report
                      ? formatValue({
                          id: resources.advisory_report.id,
                          created_at: resources.advisory_report.created_at,
                        })
                      : attempt.advisory_report_id || 'Not linked'
                  }
                />
                <DataRow
                  label="Legacy report"
                  value={attempt.legacy_report_id || 'Not linked'}
                />
                <DataRow
                  label="Report version refs"
                  value={formatValue(attempt.report_version_refs)}
                />
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link
                    href={`/projects/${projectId}/feasibility`}
                    className="rounded-lg border border-border bg-card hover:bg-muted px-3 py-1.5 text-[12px] font-semibold text-foreground"
                  >
                    Open Feasibility &amp; Reports
                  </Link>
                  <Link
                    href={`/projects/${projectId}/attempts`}
                    className="rounded-lg border border-border bg-card hover:bg-muted px-3 py-1.5 text-[12px] font-semibold text-muted-foreground"
                  >
                    Back to Attempt History
                  </Link>
                </div>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

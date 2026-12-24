'use client';
import { apiFetch } from '@/lib/api/client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import PageHero from '@/components/ui/PageHero';
import { getCategoryImage, APP_IMAGES } from '@/lib/visual-assets';
import CompetitorMap from '@/components/feasibility/CompetitorMap';
import RentBudgetGauge from '@/components/feasibility/RentBudgetGauge';
import SaturationMeter from '@/components/feasibility/SaturationMeter';
import TrendChart from '@/components/feasibility/TrendChart';
import CompetitorTable from '@/components/feasibility/CompetitorTable';
import PreliminaryAssessmentPanel, { type PreliminaryRecord } from '@/components/feasibility/PreliminaryAssessmentPanel';
import ReportExportButtons from '@/components/reports/ReportExportButtons';
import { Project } from '@/types/project';
import { DemandTrendPoint, DemandTrendRecord } from '@/types/data-collection';
import { getRegion } from '@/lib/geo/pakistan-geography';
import { isUsableDemandTrend } from '@/lib/data-processing/trend-validity';
import { DEFAULT_COMPETITOR_CONCURRENCY, loadCompetitorPages } from '@/lib/visualization/competitor-pagination';
import type { CompetitorLoadResult } from '@/lib/visualization/competitor-pagination';
import type { RentMapPayload } from '@/lib/visualization/rent-map';
import ThemeSelector from '@/components/ui-theme/ThemeSelector';

interface FeasibilityRun {
  id?: string;
  score_value?: number | null;
  classification?: string;
  risk_level?: 'low' | 'moderate' | 'high' | 'critical' | null;
  scoring_mode?: string;
  model_version?: string | null;
  threshold_version?: string | null;
  disclaimer?: string | null;
  evaluation_metrics?: { status?: string; reason?: string } | null;
  training_provenance?: Record<string, unknown> | null;
  report_version?: number | null;
  aggregation_run_id?: string | null;
  aggregation_snapshot_id?: string | null;
  report_metadata?: {
    aggregation_run_id?: string | null;
    aggregation_snapshot_id?: string | null;
    snapshot_scope_key?: string | null;
    snapshot_validation_status?: string | null;
    snapshot_activated_at?: string | null;
    snapshot_expires_at?: string | null;
    snapshot_freshness_summary?: Record<string, number>;
    snapshot_missing_data?: string[];
    snapshot_warnings?: string[];
    has_stale_data?: boolean;
    generated_at?: string;
  } | null;
}

interface CollectionRunSummary {
  id: string;
  status?: string;
  started_at?: string | null;
  completed_at?: string | null;
  failure_reason?: string | null;
}

interface AggregationSnapshotSummary {
  id?: string;
  validation_status?: string | null;
  scope_key?: string | null;
  collection_run_id?: string | null;
  freshness_summary?: Record<string, number>;
  missing_data?: string[];
  warnings?: string[];
  has_stale_data?: boolean;
  activated_at?: string | null;
  expires_at?: string | null;
  failure_reason?: string | null;
}

interface ProjectFeatures {
  competitor_density_per_km2?: number | null;
  competitors_count?: number | null;
  avg_competitor_rating?: number | null;
  rent_per_sqft?: number | null;
  estimated_monthly_rent?: number | null;
  rent_to_budget_ratio?: number | null;
  saturation_index?: number | null;
  demand_score?: number | null;
  user_budget?: number | null;
  currency?: 'PKR' | 'USD' | string;
  total_estimated_monthly_cost?: number | null;
}

interface FeasibilityCompetitor {
  id?: string;
  name: string;
  lat: number;
  lng: number;
  distance_km?: number;
  rating?: number;
  review_count?: number;
  category?: string;
  address?: string;
}

const LIMITED_DATA_DISCLAIMER = 'Estimate based on a model trained on limited data';

/** Formats a nullable metric without ever substituting a synthetic value. */
function displayMetric(value: number | null | undefined, digits = 2, prefix = ''): string {
  if (value == null || !Number.isFinite(Number(value))) return 'N/A';
  return `${prefix}${Number(value).toFixed(digits)}`;
}

export default function FeasibilityPage({ params }: { params: Promise<{ id: string }> }) {
  const [projectId, setProjectId] = useState<string | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [preliminary, setPreliminary] = useState<PreliminaryRecord | null>(null);
  const [run, setRun] = useState<FeasibilityRun | null>(null);
  const [features, setFeatures] = useState<ProjectFeatures | null>(null);
  const [latestProcessingRunId, setLatestProcessingRunId] = useState<string | null>(null);
  const [processingRunStatus, setProcessingRunStatus] = useState<string | null>(null);
  const [collectionRun, setCollectionRun] = useState<CollectionRunSummary | null>(null);
  const [aggregationSnapshot, setAggregationSnapshot] =
    useState<AggregationSnapshotSummary | null>(null);
  // Captured in an effect so render stays pure; it anchors snapshot-age copy.
  const [snapshotEvaluatedAt, setSnapshotEvaluatedAt] = useState<number | null>(null);
  const [competitors, setCompetitors] = useState<FeasibilityCompetitor[]>([]);
  const [competitorTotal, setCompetitorTotal] = useState(0);
  const [competitorLoad, setCompetitorLoad] = useState<CompetitorLoadResult<FeasibilityCompetitor> | null>(null);
  const [rentMap, setRentMap] = useState<RentMapPayload | null>(null);
  const [rentMapError, setRentMapError] = useState('');
  const [trendSeries, setTrendSeries] = useState<DemandTrendPoint[]>([]);
  const [trendProvenance, setTrendProvenance] = useState<string | null>(null);
  const [demandTrend, setDemandTrend] = useState<DemandTrendRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [scoring, setScoring] = useState(false);

  useEffect(() => {
    params.then((p) => {
      setProjectId(p.id);
    });
  }, [params]);

  useEffect(() => {
    if (!projectId) return;

    async function loadFeasibilityData() {
      try {
        setLoading(true);
        const pageSize = 50;

        // Every read is independent and ownership-scoped, so issue them
        // concurrently instead of serialising seven round trips.
        const [
          resolvedProject,
          preliminaryRecord,
          runResult,
          featureResult,
          marketTrend,
          competitorResult,
          rentResult,
        ] = await Promise.all([
          // 1. Fetch project info through the ownership-checked project API.
          apiFetch(`/api/projects/${projectId}`).then(async (projRes) => {
            if (!projRes.ok) return null;
            const projData = await projRes.json();
            return (projData.project || projData) as Project;
          }),
          // 1b. Fetch the PRELIMINARY feasibility assessment (BR-04). A null value
          //     simply means no preliminary assessment has been generated yet.
          apiFetch(`/api/projects/${projectId}/preliminary`).then(async (prelimRes) => {
            if (!prelimRes.ok) return null;
            const prelimData = await prelimRes.json();
            return (prelimData.preliminary || null) as PreliminaryRecord | null;
          }),
          // 2. Fetch latest feasibility run (null when the project has not been scored).
          apiFetch(`/api/projects/${projectId}/feasibility`).then(async (res) => {
            if (res.ok) {
              const data = await res.json();
              return { ok: true as const, data: data.data || null };
            }
            const failure = await res.json().catch(() => ({}));
            return {
              ok: false as const,
              error: failure.error || 'Feasibility run could not be loaded.',
            };
          }),
          // 3. Fetch engineered features together with the processing run and
          //    collection snapshot they were derived from. Unavailable sources
          //    stay N/A; a provenance mismatch is reported by the API.
          apiFetch(`/api/projects/${projectId}/features`).then(async (featRes) => {
            if (featRes.ok) {
              const featData = await featRes.json();
              // Captured after an asynchronous fetch, not during render/effect setup.
              return { ok: true as const, data: featData, evaluatedAt: Date.now() };
            }
            const failure = await featRes.json().catch(() => ({}));
            return {
              ok: false as const,
              error: failure.error || 'Feature provenance could not be loaded.',
            };
          }),
          // 4. Fetch real demand trend observations when present. No embedded
          //    Lahore/Punjab sample is ever used as a stand-in for project data.
          apiFetch(`/api/projects/${projectId}/market-data`).then(async (marketRes) => {
            if (!marketRes.ok) return null;
            const marketData = await marketRes.json();
            return (marketData.demand_trend ?? null) as DemandTrendRecord | null;
          }),
          // 5. Fetch every stored competitor page with bounded concurrency.
          //    Filtering, sorting and table pagination use the real stored set,
          //    and a failed page is reported instead of being called complete.
          loadCompetitorPages<FeasibilityCompetitor>(
            async (page) => {
              const res = await apiFetch(`/api/projects/${projectId}/competitors?page=${page}&limit=${pageSize}`);
              if (!res.ok) throw new Error(`Competitor page ${page} could not be loaded.`);
              return res.json();
            },
            { concurrency: DEFAULT_COMPETITOR_CONCURRENCY },
          ),
          // 6. Read the stored rent-cache overlay through the owner-protected
          //    route. No live rent provider is called from this page.
          apiFetch(`/api/projects/${projectId}/rent-map`).then(async (rentRes) => {
            if (rentRes.ok) {
              return { ok: true as const, data: (await rentRes.json()) as RentMapPayload };
            }
            const rentError = await rentRes.json().catch(() => ({}));
            return {
              ok: false as const,
              error: rentError.error || 'Stored rent overlay could not be loaded.',
            };
          }),
        ]);

        if (resolvedProject) setProject(resolvedProject);
        setPreliminary(preliminaryRecord);

        if (runResult.ok) {
          setRun(runResult.data);
        } else {
          setError(runResult.error);
        }

        if (featureResult.ok) {
          const featData = featureResult.data;
          setFeatures(featData.features || null);
          setLatestProcessingRunId(featData.latest_run?.id ?? null);
          setProcessingRunStatus(featData.latest_run?.status ?? null);
          setCollectionRun(featData.collection_run ?? featData.latest_run?.collection_run ?? null);
          setAggregationSnapshot(featData.aggregation_snapshot ?? null);
          setSnapshotEvaluatedAt(featureResult.evaluatedAt);
        } else {
          setError(featureResult.error);
        }

        const trend = marketTrend;
        setDemandTrend(trend);
        // Stale or cross-region observations are kept in storage for audit,
        // but are never displayed as project-local demand evidence.
        const usable = isUsableDemandTrend(trend, resolvedProject);
        setTrendSeries(usable && Array.isArray(trend?.trend_series) ? trend!.trend_series : []);
        setTrendProvenance(
          usable && trend
            ? `${trend.provider ?? 'unknown'} · ${trend.actual_geo_scope ?? 'scope unknown'}`
            : null,
        );

        setCompetitors(competitorResult.competitors);
        setCompetitorTotal(competitorResult.serverTotal ?? competitorResult.loadedCount);
        setCompetitorLoad(competitorResult);

        if (rentResult.ok) {
          setRentMap(rentResult.data);
          setRentMapError('');
        } else {
          setRentMap(null);
          setRentMapError(rentResult.error);
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Failed to load feasibility details.');
      } finally {
        setLoading(false);
      }
    }

    loadFeasibilityData();
  }, [projectId]);

  const handleScore = async () => {
    if (!latestProcessingRunId) {
      setError('No completed processing run is available. Process this project’s data before scoring.');
      return;
    }
    setScoring(true);
    setError('');
    try {
      const res = await apiFetch(`/api/projects/${projectId}/feasibility`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ processing_run_id: latestProcessingRunId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Scoring failed');
      setRun(data.data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setScoring(false);
    }
  };

  const regionInfo = getRegion(project?.region ?? null);
  const regionLabel = regionInfo?.name ?? project?.region ?? null;
  // Coordinates are only used when the project actually has them. No Lahore
  // fallback: an unknown location must not be mapped as another region.
  const centerLat =
    project?.lat != null && Number.isFinite(Number(project.lat)) ? Number(project.lat) : null;
  const centerLng =
    project?.lng != null && Number.isFinite(Number(project.lng)) ? Number(project.lng) : null;
  const parsedRadius = project?.radius_km == null ? null : Number(project.radius_km);
  const radiusKm =
    parsedRadius != null && Number.isFinite(parsedRadius) && parsedRadius > 0 ? parsedRadius : null;
  const projectCurrency = project?.budget_currency ?? 'PKR';
  const budgetAmount = Number(project?.budget_amount);
  const budgetLabel =
    Number.isFinite(budgetAmount) && budgetAmount > 0
      ? `${projectCurrency} ${budgetAmount.toLocaleString('en-PK')}`
      : 'N/A';

  if (loading) {
    return (
      <div style={{ minHeight: '80vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--foreground)' }}>
        <p>Loading Feasibility Intelligence...</p>
      </div>
    );
  }

  // Feature freshness is reported from the linked collection snapshot, never
  // inferred from the presence of a feature row.
  const snapshotTimestamp = collectionRun?.completed_at || collectionRun?.started_at || null;
  const parsedSnapshotTime = snapshotTimestamp ? Date.parse(snapshotTimestamp) : NaN;
  const snapshotAgeDays =
    Number.isFinite(parsedSnapshotTime) && snapshotEvaluatedAt != null
      ? Math.floor((snapshotEvaluatedAt - parsedSnapshotTime) / 86_400_000)
      : null;
  const featuresStale = snapshotAgeDays != null && snapshotAgeDays > 30;
  const featuresPartial = collectionRun?.status === 'partial';
  const featuresProvenanceUnknown = Boolean(features) && !collectionRun;

  // Phase B3 / BR-02 / BR-06: every detailed report references the exact
  // aggregation run and snapshot it used and discloses freshness, stale data
  // and missing-data information recorded on that snapshot.
  const reportMetadata = run?.report_metadata ?? {};
  const reportAggregationRunId =
    run?.aggregation_run_id ?? reportMetadata.aggregation_run_id ?? null;
  const reportAggregationSnapshotId =
    run?.aggregation_snapshot_id ?? reportMetadata.aggregation_snapshot_id ?? null;
  const reportFreshnessSummary =
    reportMetadata.snapshot_freshness_summary ?? aggregationSnapshot?.freshness_summary ?? {};
  const reportMissingData =
    reportMetadata.snapshot_missing_data ?? aggregationSnapshot?.missing_data ?? [];
  const reportWarnings =
    reportMetadata.snapshot_warnings ?? aggregationSnapshot?.warnings ?? [];
  const reportHasStaleData =
    reportMetadata.has_stale_data === true || aggregationSnapshot?.has_stale_data === true;
  const reportSnapshotValidation =
    reportMetadata.snapshot_validation_status ?? aggregationSnapshot?.validation_status ?? null;
  const reportSnapshotActivatedAt =
    reportMetadata.snapshot_activated_at ?? aggregationSnapshot?.activated_at ?? null;
  const reportSnapshotExpiresAt =
    reportMetadata.snapshot_expires_at ?? aggregationSnapshot?.expires_at ?? null;
  const reportVersionNumber = Number(run?.report_version);
  const reportVersionLabel =
    Number.isFinite(reportVersionNumber) && reportVersionNumber >= 1
      ? `v${Math.floor(reportVersionNumber)}`
      : 'v1 (unversioned/legacy)';
  const reportStaleWarning =
    reportHasStaleData || reportSnapshotValidation === 'partial' || featuresStale;

  // No synthetic fallback: an unscored project explicitly shows N/A.
  const hasScore = run?.score_value != null && Number.isFinite(Number(run.score_value));
  const scoreVal = hasScore ? Number(run!.score_value) : null;
  const classification = run?.classification ?? (hasScore ? 'Classification unavailable' : 'Not scored');
  const scoringMode = run?.scoring_mode ?? 'not_scored';
  const modeLabel =
    scoringMode === 'provisional_mcda'
      ? 'Provisional MCDA'
      : scoringMode === 'supervised_model'
        ? 'Supervised ML (legacy; not served under OI-6)'
        : scoringMode === 'unavailable'
          ? 'Unavailable'
          : 'Not scored';
  const scoreDisclosure =
    hasScore && scoringMode === 'provisional_mcda'
      ? 'The displayed index is explicitly provisional MCDA, not production ML and not a calibrated probability.'
      : 'No production ML score is served. Any provisional MCDA index is explicitly labelled, is not production ML and is never presented as a calibrated probability.';
  const saturationPer100k =
    features?.saturation_index != null &&
    Number.isFinite(Number(features.saturation_index)) &&
    Number(features.saturation_index) >= 0
      ? Number(features.saturation_index)
      : null;
  const monthlyRent =
    features?.estimated_monthly_rent != null && Number.isFinite(Number(features.estimated_monthly_rent))
      ? Number(features.estimated_monthly_rent)
      : null;
  const featureBudget =
    features?.user_budget != null &&
    Number.isFinite(Number(features.user_budget)) &&
    Number(features.user_budget) > 0
      ? Number(features.user_budget)
      : null;
  const featureCurrency = features?.currency ?? projectCurrency;
  const gaugeCurrency: 'PKR' | 'USD' = featureCurrency === 'USD' ? 'USD' : 'PKR';
  const matchedRent = rentMap?.matchedRent?.status === 'found' ? rentMap.matchedRent : null;

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--background)', color: 'var(--foreground)', padding: '2rem 1.5rem' }}>
      <div style={{ maxWidth: '1280px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '2rem' }}>
        <PageHero eyebrow="Feasibility analysis" title="Feasibility Report" description="Review market evidence, cost pressure, and risk indicators based on your saved project inputs." imageSrc={project ? getCategoryImage(project.category).src : APP_IMAGES.finance.src} imageAlt={project ? getCategoryImage(project.category).alt : APP_IMAGES.finance.alt} />
        {/* Navigation Breadcrumb */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.875rem' }}>
            <Link href={`/projects/${projectId}`} style={{ color: 'var(--primary)', textDecoration: 'none' }}>
              ← Back to Project
            </Link>
            <span style={{ opacity: 0.4 }}>/</span>
            <span style={{ fontWeight: 600 }}>Feasibility Analysis</span>
          </div>

          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <ThemeSelector />
            <button
              onClick={handleScore}
              disabled={scoring || !latestProcessingRunId}
              title={latestProcessingRunId ? undefined : 'Process the project data first'}
              style={{
                backgroundColor: 'var(--card)',
                border: '1px solid var(--border)',
                color: 'var(--foreground)',
                padding: '0.5rem 1rem',
                borderRadius: '0.5rem',
                cursor: scoring || !latestProcessingRunId ? 'not-allowed' : 'pointer',
                fontSize: '0.875rem',
                fontWeight: 600,
                opacity: latestProcessingRunId ? 1 : 0.5,
              }}
            >
              {scoring ? 'Recalculating...' : 'Recalculate Score'}
            </button>
            <Link
              href={`/projects/${projectId}/advisory`}
              style={{
                backgroundColor: 'var(--primary)',
                color: 'var(--background)',
                padding: '0.5rem 1.25rem',
                borderRadius: '0.5rem',
                textDecoration: 'none',
                fontWeight: 700,
                fontSize: '0.875rem',
              }}
            >
              View AI Advisory →
            </Link>
          </div>
        </div>

        {error && (
          <div style={{ padding: '1rem', backgroundColor: 'color-mix(in srgb, var(--destructive) 13%, transparent)', border: '1px solid var(--destructive)', borderRadius: '0.5rem', color: 'var(--destructive)' }}>
            {error}
          </div>
        )}

        {/* Phase B1 / BR-04: PRELIMINARY assessment + explicit confirmation gate */}
        {projectId && project && preliminary && (
          <PreliminaryAssessmentPanel
            key={`${projectId}:${preliminary.id ?? ''}:${preliminary.assessment_version ?? ''}`}
            projectId={projectId}
            project={project}
            preliminary={preliminary}
            onConfirmed={() => {
              // Reload after confirmation so detailed analysis state is fetched.
              if (typeof window !== 'undefined') window.location.reload();
            }}
          />
        )}

        {/* Phase B5: versioned report export/download with explicit disclosures */}
        {projectId && (
        <div style={{ backgroundColor: 'var(--surface-low)', border: '1px solid var(--border)', borderRadius: '1rem', padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <span style={{ fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--secondary)', fontWeight: 700 }}>
                Report exports
              </span>
              <p style={{ fontSize: '0.8125rem', color: 'var(--muted-foreground)', margin: '0.25rem 0 0' }}>
                Download the clearly labelled PRELIMINARY or DETAILED report as JSON, CSV, or print-ready HTML. Exports include immutable inputs and freshness/missing-data disclosures.
              </p>
            </div>
            <Link
              href={`/projects/${projectId}/attempts`}
              style={{ color: 'var(--primary)', textDecoration: 'none', fontSize: '0.8125rem', fontWeight: 600 }}
            >
              Attempt History &amp; Comparison →
            </Link>
          </div>
          <ReportExportButtons
            projectId={projectId}
            available={{ preliminary: Boolean(preliminary), detailed: Boolean(hasScore) }}
          />
        </div>
        )}

        {/* Header / Score Banner */}
        <div style={{ backgroundColor: 'var(--card)', border: '1px solid var(--border)', borderRadius: '1rem', padding: '1.75rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.5rem', alignItems: 'center' }}>
          <div>
            <span style={{ fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--secondary)', fontWeight: 700 }}>
              Location Feasibility Score
            </span>
            <h1 style={{ fontSize: '2rem', fontWeight: 800, margin: '0.25rem 0 0.5rem', color: 'var(--foreground)' }}>
              {project?.title || 'Untitled project'}
            </h1>
            <p style={{ opacity: 0.7, fontSize: '0.875rem', margin: 0 }}>
              Target Area: <strong>{project?.target_location || project?.city || 'Not specified'}</strong> · Radius: {radiusKm ?? 'N/A'} km
            </p>
          </div>

          <div style={{ display: 'flex', gap: '1.5rem', alignItems: 'center', justifyContent: 'flex-start', flexWrap: 'wrap' }}>
            <div style={{ textAlign: 'center', padding: '1rem 1.5rem', backgroundColor: 'var(--surface-lowest)', borderRadius: '0.75rem', border: '1px solid var(--border)' }}>
              <span style={{ fontSize: '0.7rem', opacity: 0.6, textTransform: 'uppercase' }}>Feasibility Index</span>
              <div style={{ fontSize: '2.25rem', fontWeight: 900, color: hasScore ? 'var(--primary)' : 'var(--muted-foreground)', lineHeight: 1.2 }}>
                {hasScore ? `${Math.round(scoreVal! * 100)}%` : 'N/A'}
              </div>
              <span style={{ fontSize: '0.75rem', color: hasScore ? 'var(--primary)' : 'var(--muted-foreground)', fontWeight: 700 }}>{classification}</span>
            </div>

            <div style={{ fontSize: '0.8rem', display: 'flex', flexDirection: 'column', gap: '0.4rem', opacity: 0.85 }}>
              <div>Mode: <strong style={{ color: 'var(--secondary)' }}>{modeLabel}</strong></div>
              <div>Report version: <strong>{reportVersionLabel}</strong></div>
              <div>Risk band: <strong>{run?.risk_level ?? 'N/A'}</strong></div>
              <div>Model: <strong>{run?.model_version ?? 'N/A'}</strong></div>
              <div>Thresholds: <strong>{run?.threshold_version ?? 'N/A'}</strong></div>
              <div>Budget: <strong>{budgetLabel}</strong></div>
              <div>Geography: <strong>{regionLabel ? `${regionLabel}, Pakistan` : 'Pakistan'}</strong></div>
            </div>
          </div>
        </div>

        {/* Limited Data Disclaimer */}
        <div style={{ padding: '0.875rem 1.25rem', backgroundColor: 'color-mix(in srgb, var(--warning) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--warning) 27%, transparent)', borderRadius: '0.5rem', fontSize: '0.8rem', color: 'var(--warning)', lineHeight: 1.5 }}>
          ⚠️ <strong>Limited Data Advisory:</strong>{' '}
          <strong>{LIMITED_DATA_DISCLAIMER}</strong>.{' '}
          {run?.disclaimer ?? ''}{' '}
          OI-6 blocks supervised ML serving: no approved supervised model may be used for a
          production score. {scoreDisclosure}{' '}
          {regionInfo?.analysis_enabled
            ? 'Punjab is the verified coverage region. Nationwide OpenStreetMap competition indicators are shown with their own scope and are never relabelled as local observations.'
            : `${regionLabel ? regionLabel : 'This region'} is recognised nationally, but verified local benchmarks are not yet available. Punjab benchmarks are never substituted as local evidence.`}{' '}
          Always verify on-ground lease terms before committing capital.
        </div>

        {(featuresStale || featuresPartial || featuresProvenanceUnknown) && (
          <div role="status" style={{ padding: '0.75rem 1.25rem', backgroundColor: 'color-mix(in srgb, var(--warning) 7%, transparent)', border: '1px solid color-mix(in srgb, var(--warning) 33%, transparent)', borderRadius: '0.5rem', fontSize: '0.78rem', color: 'var(--warning)', lineHeight: 1.5 }}>
            <strong>Feature freshness warning:</strong>{' '}
            {featuresStale
              ? `These features come from a ${snapshotAgeDays}-day-old collection snapshot. Re-collect and re-process before relying on this analysis. `
              : ''}
            {featuresPartial
              ? 'They were derived from a partial collection snapshot; unavailable domains remain N/A. '
              : ''}
            {featuresProvenanceUnknown
              ? 'The linked collection snapshot is unknown for this stored feature row; treat the values as unverified. '
              : ''}
            No value is substituted for a missing or out-of-scope source.
          </div>
        )}

        {/* Phase B3: report versioning, exact snapshot reference and freshness disclosure */}
        <div
          style={{
            border: '1px solid var(--border)',
            borderRadius: '0.75rem',
            backgroundColor: 'var(--card)',
            padding: '1.25rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.75rem',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.75rem' }}>
            <h2 style={{ fontSize: '1.05rem', fontWeight: 700, margin: 0 }}>
              Report Provenance &amp; Aggregation Snapshot
            </h2>
            <span
              style={{
                fontSize: '0.7rem',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                padding: '0.15rem 0.5rem',
                borderRadius: '9999px',
                border: '1px solid color-mix(in srgb, var(--info) 33%, transparent)',
                color: 'var(--secondary)',
              }}
            >
              Report {reportVersionLabel}
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '0.5rem', fontSize: '0.78rem' }}>
            <div>
              Aggregation run:{' '}
              <code style={{ fontSize: '0.72rem', color: reportAggregationRunId ? 'var(--primary)' : 'var(--muted-foreground)' }}>
                {reportAggregationRunId ?? 'Not recorded (legacy report)'}
              </code>
            </div>
            <div>
              Aggregation snapshot:{' '}
              <code style={{ fontSize: '0.72rem', color: reportAggregationSnapshotId ? 'var(--primary)' : 'var(--muted-foreground)' }}>
                {reportAggregationSnapshotId ?? 'Not recorded (legacy report)'}
              </code>
            </div>
            <div>
              Snapshot validation:{' '}
              <strong>{reportSnapshotValidation ?? 'Unknown'}</strong>
            </div>
            <div>
              Snapshot activated:{' '}
              <strong>
                {reportSnapshotActivatedAt ? new Date(reportSnapshotActivatedAt).toLocaleString() : 'N/A'}
              </strong>
            </div>
            <div>
              Snapshot fresh until:{' '}
              <strong>
                {reportSnapshotExpiresAt ? new Date(reportSnapshotExpiresAt).toLocaleString() : 'N/A'}
              </strong>
            </div>
          </div>
          {Object.keys(reportFreshnessSummary).length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 1rem', fontSize: '0.74rem', opacity: 0.85 }}>
              <span style={{ fontWeight: 700 }}>Freshness:</span>
              {Object.entries(reportFreshnessSummary).map(([key, value]) => (
                <span key={key}>
                  {key.replace(/_/g, ' ')}: <strong>{value}</strong>
                </span>
              ))}
            </div>
          )}
          {reportStaleWarning && (
            <div role="status" style={{ padding: '0.65rem 1rem', backgroundColor: 'color-mix(in srgb, var(--warning) 7%, transparent)', border: '1px solid color-mix(in srgb, var(--warning) 33%, transparent)', borderRadius: '0.5rem', fontSize: '0.76rem', color: 'var(--warning)', lineHeight: 1.5 }}>
              <strong>Stale data warning:</strong>{' '}
              {reportHasStaleData
                ? 'This report was computed from a snapshot that contains stale-cache records. '
                : ''}
              {reportSnapshotValidation === 'partial'
                ? 'The snapshot used for this report has partial coverage; unavailable domains remain N/A. '
                : ''}
              {featuresStale
                ? `The underlying collection snapshot is over 30 days old (${snapshotAgeDays} days). `
                : ''}
              Refresh the aggregation and regenerate the report before relying on it.
            </div>
          )}
          {reportMissingData.length > 0 && (
            <div style={{ fontSize: '0.76rem' }}>
              <div style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Missing data in this snapshot</div>
              <ul style={{ margin: 0, paddingLeft: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.15rem', opacity: 0.85 }}>
                {reportMissingData.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          {reportWarnings.filter((warning) => !reportMissingData.includes(warning)).length > 0 && (
            <div style={{ fontSize: '0.76rem' }}>
              <div style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Snapshot warnings</div>
              <ul style={{ margin: 0, paddingLeft: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.15rem', opacity: 0.85 }}>
                {reportWarnings
                  .filter((warning) => !reportMissingData.includes(warning))
                  .map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
              </ul>
            </div>
          )}
        </div>

        {/* 2-Column Analytics Grid */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '1.5rem' }}>
          {/* Map */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <h2 style={{ fontSize: '1.125rem', fontWeight: 700, margin: 0 }}>Location & Competitor Radar</h2>
            <CompetitorMap
              centerLat={centerLat}
              centerLng={centerLng}
              radiusKm={radiusKm}
              competitors={competitors}
              rentAreas={rentMap?.areas ?? []}
              height="360px"
            />
            {rentMapError && (
              <p role="status" style={{ fontSize: '0.74rem', color: 'var(--destructive)', margin: 0, lineHeight: 1.5 }}>
                Stored rent overlay unavailable: {rentMapError}
              </p>
            )}
            {rentMap && rentMap.status !== 'coverage' && (
              <p style={{ fontSize: '0.74rem', opacity: 0.75, margin: 0, lineHeight: 1.5 }}>
                Rent overlay: no in-scope stored area points ({rentMap.summary.status}). {rentMap.matchedRent.notes || 'No unrelated city or province was substituted.'}
              </p>
            )}
            {rentMap && rentMap.summary.staleCount > 0 && (
              <p style={{ fontSize: '0.72rem', color: 'var(--warning)', margin: 0 }}>
                {rentMap.summary.staleCount} stored rent area(s) are stale; {rentMap.summary.manualEstimateCount} are manual estimates.
              </p>
            )}
          </div>

          {/* Gauges & Meters */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <h2 style={{ fontSize: '1.125rem', fontWeight: 700, margin: 0 }}>Market Signals & Economics</h2>
            <RentBudgetGauge
              monthlyRent={monthlyRent}
              budget={featureBudget}
              rentMin={matchedRent?.rent_min_pkr ?? null}
              rentMax={matchedRent?.rent_max_pkr ?? null}
              rentAvg={matchedRent?.rent_avg_pkr ?? null}
              area={project?.target_location || project?.city || undefined}
              currency={gaugeCurrency}
              rentCurrency={gaugeCurrency}
              budgetCurrency={gaugeCurrency}
              confidence={matchedRent?.confidence ?? null}
              provenance={matchedRent ? String(matchedRent.provenance) : null}
              freshness={matchedRent?.freshness ?? null}
              retrievedAt={matchedRent?.retrieved_at ?? null}
            />
            <SaturationMeter
              saturationPer100k={saturationPer100k}
              competitorDensityPerKm2={
                features?.competitor_density_per_km2 != null &&
                Number.isFinite(Number(features.competitor_density_per_km2))
                  ? Number(features.competitor_density_per_km2)
                  : null
              }
              competitorCount={
                features?.competitors_count != null && Number.isFinite(Number(features.competitors_count))
                  ? Number(features.competitors_count)
                  : null
              }
              radiusKm={radiusKm}
            />
          </div>
        </div>

        {/* Trend Analysis Chart */}
        <div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', marginBottom: '0.75rem', flexWrap: 'wrap' }}>
            <h2 style={{ fontSize: '1.125rem', fontWeight: 700, margin: 0 }}>Search Interest Trend</h2>
            <span style={{ fontSize: '0.72rem', opacity: 0.65 }}>
              {trendProvenance
                ? `Source: ${trendProvenance}`
                : demandTrend
                  ? 'A stored demand trend is stale or out of scope; it is not used as local evidence.'
                  : 'No in-scope demand trend observations are stored for this project.'}
            </span>
          </div>
          <TrendChart
            trendSeries={trendSeries}
            category={project?.category || 'Unspecified category'}
            slope={demandTrend?.trend_slope ?? null}
            sourceIsUsable={isUsableDemandTrend(demandTrend, project)}
            isCached={demandTrend?.freshness === 'cached'}
            isStale={demandTrend?.is_stale === true}
            cachedAt={demandTrend?.cache_retrieved_at}
            retrievedAt={demandTrend?.retrieved_at}
            provider={demandTrend?.provider}
            scope={demandTrend?.actual_geo_scope}
            provenance={demandTrend ? String(demandTrend.provenance) : null}
            freshness={demandTrend?.freshness ?? null}
          />
        </div>

        {/* Competitor Breakdown Table */}
        <div>
          {competitorLoad?.partial && (
            <p role="status" style={{ margin: '0 0 0.75rem 0', fontSize: '0.76rem', color: 'var(--destructive)', lineHeight: 1.5 }}>
              Competitor data is incomplete: {competitorLoad.loadedCount} of{' '}
              {competitorLoad.serverTotal ?? 'an unknown number of'} server-reported competitors were loaded.{' '}
              {competitorLoad.failedPages.length > 0
                ? `Failed page(s): ${competitorLoad.failedPages.map((failure) => failure.page).join(', ')}. `
                : ''}
              {competitorLoad.invalidTotalPages ? 'The server pagination value was invalid. ' : ''}
              {competitorLoad.cappedTotalPages ? 'Pagination exceeded the safe page cap. ' : ''}
              Earlier filters and the map use only the successfully loaded records.
            </p>
          )}
          <CompetitorTable competitors={competitors} projectName={project?.title ?? undefined} totalCount={competitorTotal} />
        </div>

        {/* FR-4.1 engineered feature provenance */}
        <div style={{ border: '1px solid var(--border)', borderRadius: '0.5rem', backgroundColor: 'var(--card)', padding: '1.25rem' }}>
          <h2 style={{ fontSize: '1.125rem', fontWeight: 700, margin: '0 0 0.75rem 0' }}>Engineered Features (FR-4.1)</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem', fontSize: '0.78rem' }}>
            <div>Competitor density: <strong>{displayMetric(features?.competitor_density_per_km2, 4)} / km²</strong></div>
            <div>Avg competitor rating: <strong>{displayMetric(features?.avg_competitor_rating, 2)} / 5</strong></div>
            <div>Rent rate: <strong>{displayMetric(features?.rent_per_sqft, 2, `${featureCurrency} `)} / ft²</strong></div>
            <div>Est. monthly rent: <strong>{displayMetric(features?.estimated_monthly_rent, 2, `${featureCurrency} `)}</strong></div>
            <div>Feature budget: <strong>{displayMetric(features?.user_budget, 2, `${featureCurrency} `)}</strong></div>
            <div>Rent / budget: <strong>{displayMetric(features?.rent_to_budget_ratio, 4)}</strong></div>
            <div>Demand score: <strong>{displayMetric(features?.demand_score, 2)} / 100</strong></div>
            <div>Saturation index: <strong>{displayMetric(features?.saturation_index, 2)} / 100k residents</strong></div>
          </div>
          <p style={{ fontSize: '0.72rem', opacity: 0.65, margin: '0.75rem 0 0 0' }}>
            Collection snapshot: <strong>{collectionRun?.id ? collectionRun.id.slice(0, 8) : 'Unknown'}</strong> · Processing status:{' '}
            <strong>{processingRunStatus ?? 'Unknown'}</strong>. N/A means the source was unavailable or out of
            scope; no value was imputed for display.
          </p>
        </div>
      </div>
    </div>
  );
}

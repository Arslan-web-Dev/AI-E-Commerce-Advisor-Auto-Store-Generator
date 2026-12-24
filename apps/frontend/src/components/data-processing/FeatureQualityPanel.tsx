'use client';
import { apiFetch } from '@/lib/api/client';

import React, { useState, useEffect, useCallback } from 'react';
import { ProjectFeatureRecord, ProcessingRunRecord } from '@/types/feature-processing';

interface FeatureQualityPanelProps {
  projectId: string;
  isSubmitted: boolean;
}

function displayValue(value: number | null | undefined, digits = 0): string {
  if (value == null || !Number.isFinite(Number(value))) return 'N/A';
  return Number(value).toFixed(digits);
}

export default function FeatureQualityPanel({ projectId, isSubmitted }: FeatureQualityPanelProps) {
  const [features, setFeatures] = useState<ProjectFeatureRecord | null>(null);
  const [latestRun, setLatestRun] = useState<ProcessingRunRecord | null>(null);
  const [collectionRunId, setCollectionRunId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showVector, setShowVector] = useState(false);

  const loadFeatures = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await apiFetch(`/api/projects/${projectId}/features`);
      if (res.ok) {
        const data = await res.json();
        setFeatures(data.features);
        setLatestRun(data.latest_run);
        setCollectionRunId(data.collection_run?.id ?? null);
      } else {
        // Never keep a previously loaded row on screen when provenance cannot
        // be verified for the current request.
        setFeatures(null);
        setLatestRun(null);
        setCollectionRunId(null);
        setError('Failed to fetch processed features.');
      }
    } catch {
      setFeatures(null);
      setLatestRun(null);
      setCollectionRunId(null);
      setError('Network error fetching feature records.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (isSubmitted) {
        loadFeatures();
      } else {
        setLoading(false);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [isSubmitted, loadFeatures]);

  const handleProcessFeatures = async () => {
    try {
      setProcessing(true);
      setError(null);
      const res = await apiFetch(`/api/projects/${projectId}/process`, {
        method: 'POST',
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setFeatures(data.features);
        setLatestRun(data.run);
        setCollectionRunId(data.run?.collection_run_id ?? null);
      } else {
        setError(data.error || 'Failed to process features.');
      }
    } catch {
      setError('Network error triggering feature processing pipeline.');
    } finally {
      setProcessing(false);
    }
  };

  if (!isSubmitted) {
    return null;
  }

  const getCompletenessBadge = (status?: string) => {
    switch (status) {
      case 'complete':
        return {
          bg: 'bg-primary/15 text-primary border-primary/30',
          icon: 'check_circle',
          label: 'Complete Dataset',
        };
      case 'partial':
        return {
          bg: 'bg-warning/15 text-warning border-warning/30',
          icon: 'warning',
          label: 'Partial Dataset',
        };
      default:
        return {
          bg: 'bg-muted-foreground/15 text-muted-foreground border-border/30',
          icon: 'pending',
          label: 'Awaiting Feature Pipeline',
        };
    }
  };

  const badge = getCompletenessBadge(latestRun?.data_completeness);

  return (
    <div className="bg-surface-low border border-border rounded-2xl p-6 sm:p-7 shadow-xl flex flex-col gap-6">
      {/* Panel Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/70 pb-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center border border-primary/20">
            <span className="material-symbols-outlined text-[24px]">hub</span>
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-[17px] font-bold text-foreground">
                Module 4: Engineered Feature Set &amp; Data Quality
              </h2>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${badge.bg}`}
              >
                <span className="material-symbols-outlined text-[13px]">{badge.icon}</span>
                {badge.label}
              </span>
            </div>
            <p className="text-[12px] text-muted-foreground mt-0.5">
              Deterministic deduplication, explicit N/A for unavailable sources, and a bounded vector for provisional scoring
            </p>
          </div>
        </div>

        {/* Trigger Button */}
        <button
          onClick={handleProcessFeatures}
          disabled={processing || loading}
          className="inline-flex items-center justify-center gap-2 bg-primary hover:brightness-110 disabled:opacity-50 text-primary-foreground font-semibold text-[13px] px-4 py-2.5 rounded-xl shadow-md transition-all shrink-0 cursor-pointer disabled:cursor-not-allowed"
        >
          {processing ? (
            <>
              <div className="w-4 h-4 border-2 border-primary-foreground border-t-transparent rounded-full animate-spin"></div>
              <span>Engineering Features...</span>
            </>
          ) : (
            <>
              <span className="material-symbols-outlined text-[18px]">schema</span>
              <span>{features ? 'Re-engineer Features' : 'Run Feature Pipeline'}</span>
            </>
          )}
        </button>
      </div>

      {error && (
        <div className="bg-destructive/10 border border-destructive/30 text-destructive px-4 py-3 rounded-xl text-[12px] flex items-center gap-2">
          <span className="material-symbols-outlined text-[16px]">error</span>
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="py-12 flex flex-col items-center justify-center gap-3 text-muted-foreground">
          <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin"></div>
          <span className="text-[12px] font-mono">Loading Engineered Feature Vectors...</span>
        </div>
      ) : !features ? (
        <div className="bg-background border border-border rounded-xl p-8 text-center flex flex-col items-center gap-3">
          <span className="material-symbols-outlined text-[40px] text-secondary/60">query_stats</span>
          <h3 className="text-[15px] font-semibold text-foreground">Feature Pipeline Not Yet Run</h3>
          <p className="text-[12px] text-muted-foreground max-w-md">
            No completed or partial collection snapshot has been transformed into features yet. Click &quot;Run Feature Pipeline&quot; above to derive category saturation, budget ratios, and a bounded feature vector from that snapshot. Unavailable sources stay N/A.
          </p>
        </div>
      ) : (
        <>
          {/* Top Metric Cards Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* 1. Competitors Count */}
            <div className="bg-background border border-border rounded-xl p-4 flex flex-col gap-2">
              <div className="flex items-center justify-between text-muted-foreground text-[11px] font-medium uppercase tracking-wider">
                <span>Deduplicated Competitors</span>
                <span className="material-symbols-outlined text-[16px] text-secondary">storefront</span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-[26px] font-bold text-foreground">
                  {displayValue(features.competitors_count)}
                </span>
                <span className="text-[11px] text-muted-foreground">unique POIs</span>
              </div>
              <div className="text-[11px] text-muted-foreground">
                {latestRun?.deduplication_stats?.duplicates_removed != null ? (
                  latestRun.deduplication_stats.duplicates_removed > 0 ? (
                    <span className="text-primary">
                      {latestRun.deduplication_stats.duplicates_removed} duplicate nodes merged
                    </span>
                  ) : (
                    <span>No duplicate nodes detected</span>
                  )
                ) : (
                  <span>Deduplication stats unavailable</span>
                )}
              </div>
            </div>

            {/* 2. Category Saturation */}
            <div className="bg-background border border-border rounded-xl p-4 flex flex-col gap-2">
              <div className="flex items-center justify-between text-muted-foreground text-[11px] font-medium uppercase tracking-wider">
                <span>Category Saturation</span>
                <span className="material-symbols-outlined text-[16px] text-primary">donut_large</span>
              </div>
              <div className="flex items-baseline gap-2">
                {features.category_saturation != null && Number.isFinite(Number(features.category_saturation)) ? (
                  <>
                    <span className="text-[22px] font-bold text-foreground">
                      {(Number(features.category_saturation) * 100000).toFixed(2)}
                    </span>
                    <span className="text-[11px] text-muted-foreground">per 100k pop</span>
                  </>
                ) : (
                  <span className="text-[16px] font-bold text-warning">Unavailable</span>
                )}
              </div>
              <div className="text-[11px] text-muted-foreground truncate">
                {features.population != null && Number.isFinite(Number(features.population)) && Number(features.population) > 0 ? (
                  <span>Pop: {(Number(features.population) / 1_000_000).toFixed(1)}M residents</span>
                ) : (
                  <span className="text-warning">Population datum unavailable</span>
                )}
              </div>
            </div>

            {/* 3. Budget Ratio */}
            <div className="bg-background border border-border rounded-xl p-4 flex flex-col gap-2">
              <div className="flex items-center justify-between text-muted-foreground text-[11px] font-medium uppercase tracking-wider">
                <span>Budget Ratio (Coverage)</span>
                <span className="material-symbols-outlined text-[16px] text-warning">account_balance_wallet</span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-[26px] font-bold text-foreground">
                  {features.budget_ratio != null && Number.isFinite(Number(features.budget_ratio))
                    ? `${displayValue(features.budget_ratio, 2)}x`
                    : 'N/A'}
                </span>
                <span className="text-[11px] text-muted-foreground">of 1-yr cost</span>
              </div>
              <div className="text-[11px] text-muted-foreground truncate">
                <span>
                  Est. Annual:{' '}
                  {features.total_estimated_annual_cost != null &&
                  Number.isFinite(Number(features.total_estimated_annual_cost))
                    ? `${features.currency || 'Unknown currency'} ${displayValue(features.total_estimated_annual_cost, 0)}`
                    : 'N/A'}
                </span>
              </div>
            </div>

            {/* 4. Demand Trend & Quality */}
            <div className="bg-background border border-border rounded-xl p-4 flex flex-col gap-2">
              <div className="flex items-center justify-between text-muted-foreground text-[11px] font-medium uppercase tracking-wider">
                <span>Demand &amp; Quality</span>
                <span className="material-symbols-outlined text-[16px] text-accent">trending_up</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[26px] font-bold text-foreground">
                  {features.avg_demand_index != null && Number.isFinite(Number(features.avg_demand_index))
                    ? displayValue(features.avg_demand_index, 2)
                    : 'Unavailable'}
                </span>
                <span className="text-[11px] text-muted-foreground">/ 100 interest</span>
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span
                  className={`font-semibold capitalize ${
                    features.trend_slope === 'growing'
                      ? 'text-primary'
                      : features.trend_slope === 'declining'
                      ? 'text-destructive'
                      : 'text-muted-foreground'
                  }`}
                >
                  Trend: {features.trend_slope ?? 'Unavailable'}
                </span>
                <span className="text-secondary font-mono">
                  {latestRun?.quality_score != null && Number.isFinite(Number(latestRun.quality_score))
                    ? `${displayValue(latestRun.quality_score, 0)}% Quality`
                    : 'Quality unavailable'}
                </span>
              </div>
            </div>
          </div>

          {/* Data Quality & Imputation Audit Card */}
          <div className="bg-background border border-border rounded-xl p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between text-[12px] font-semibold text-foreground">
              <span className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[16px] text-primary">verified</span>
                Audit Traceability &amp; Provenance
              </span>
              <span className="text-muted-foreground text-[11px] font-mono">
                Processing run: {latestRun?.id ? latestRun.id.slice(0, 8) : 'Unknown'} | Collection snapshot:{' '}
                {collectionRunId ? collectionRunId.slice(0, 8) : 'Unknown'} | Feature schema:{' '}
                {features.feature_version || 'Unknown'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px]">
              <div className="bg-card p-3 rounded-lg border border-border/50 flex flex-col gap-1">
                <span className="text-muted-foreground font-medium">Deduplication Details</span>
                <span className="text-foreground">
                  Raw POIs: {displayValue(latestRun?.deduplication_stats?.raw_count)} → Unique:{' '}
                  {displayValue(features.competitors_count)}
                </span>
              </div>

              <div className="bg-card p-3 rounded-lg border border-border/50 flex flex-col gap-1">
                <span className="text-muted-foreground font-medium">Unavailable Sources</span>
                <span className="text-foreground">
                  {latestRun?.imputations_count == null
                    ? 'Record unavailable'
                    : Number(latestRun.imputations_count) === 0
                      ? '0 missing fields recorded'
                      : `${displayValue(latestRun.imputations_count)} missing field(s) recorded as N/A; no benchmark imputation`}
                </span>
              </div>

              <div className="bg-card p-3 rounded-lg border border-border/50 flex flex-col gap-1">
                <span className="text-muted-foreground font-medium">Primary Provenance</span>
                <span className="text-muted-foreground font-mono capitalize">
                  {latestRun?.provenance_summary?.primary_source?.replaceAll('_', ' ') || 'unavailable'}
                </span>
              </div>
            </div>
          </div>

          {/* ML Vector Accordion */}
          <div className="border border-border rounded-xl overflow-hidden bg-background">
            <button
              onClick={() => setShowVector(!showVector)}
              className="w-full px-4 py-3 bg-surface-low hover:bg-surface-high flex items-center justify-between text-[12px] font-medium text-foreground transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[16px] text-secondary">code_blocks</span>
                <span>Deterministic Feature Vector (bounded [0, 1] where available; provisional MCDA only)</span>
              </div>
              <div className="flex items-center gap-1 text-muted-foreground">
                <span>{showVector ? 'Hide' : 'Inspect Feature Vector'}</span>
                <span className="material-symbols-outlined text-[16px]">
                  {showVector ? 'expand_less' : 'expand_more'}
                </span>
              </div>
            </button>

            {showVector && (
              <div className="p-4 bg-surface-lowest font-mono text-[11px] text-muted-foreground border-t border-border overflow-x-auto">
                <pre className="text-primary">
                  {JSON.stringify(features.engineered_vector, null, 2)}
                </pre>
              </div>
            )}
          </div>

          <p className="text-[11px] text-muted-foreground">
            These are stored values from the linked collection snapshot, not verified market data by
            default. Synthetic sources remain labelled as synthetic. OI-6 blocks supervised ML
            serving; this vector supports only an explicitly provisional MCDA index, not production ML.
          </p>
        </>
      )}
    </div>
  );
}

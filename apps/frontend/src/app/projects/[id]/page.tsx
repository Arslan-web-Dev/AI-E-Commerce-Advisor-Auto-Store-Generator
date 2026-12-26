'use client';
import { apiFetch } from '@/lib/api/client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Project, PREDEFINED_CATEGORIES } from '@/types/project';
import MarketDataPanel from '@/components/data-collection/MarketDataPanel';
import FeatureQualityPanel from '@/components/data-processing/FeatureQualityPanel';
import Reveal from '@/components/ui/Reveal';
import PageHero from '@/components/ui/PageHero';
import { getCategoryImage } from '@/lib/visual-assets';
import ThemeSelector from '@/components/ui-theme/ThemeSelector';
import ProjectWorkflowStatusPanel from '@/components/projects/ProjectWorkflowStatusPanel';

export default function ProjectDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params?.id as string;

  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloadingAttachment, setDownloadingAttachment] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  const handleDownloadAttachment = async () => {
    try {
      setDownloadingAttachment(true);
      setAttachmentError(null);
      const res = await apiFetch(`/api/projects/${id}/attachments`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to generate secure download link');
      }
      const data = await res.json();
      if (data.signed_url) {
        window.open(data.signed_url, '_blank', 'noopener,noreferrer');
      } else {
        throw new Error('No signed URL returned from storage service');
      }
    } catch (err: unknown) {
      setAttachmentError(err instanceof Error ? err.message : 'Error downloading attachment');
    } finally {
      setDownloadingAttachment(false);
    }
  };

  useEffect(() => {
    if (!id) return;

    async function loadProject() {
      try {
        setLoading(true);
        const res = await apiFetch(`/api/projects/${id}`);
        if (res.status === 401) {
          router.push(`/login?redirectTo=/projects/${id}`);
          return;
        }
        if (res.status === 403) {
          setError('Access denied: You do not have permission to view this project.');
          return;
        }
        if (!res.ok) {
          setError('Project not found or service unavailable.');
          return;
        }

        const data = await res.json();
        setProject(data.project);
      } catch {
        setError('Network error loading project details.');
      } finally {
        setLoading(false);
      }
    }

    loadProject();
  }, [id, router]);

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center text-foreground">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-2 border-primary border-t-transparent rounded-full animate-spin"></div>
          <span className="text-[13px] font-mono text-muted-foreground">Loading Project Record...</span>
        </div>
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col justify-between">
        <header className="h-16 border-b border-border flex items-center px-6">
          <Link href="/projects" className="text-[14px] text-primary hover:underline flex items-center gap-1">
            <span className="material-symbols-outlined text-[18px]">arrow_back</span>
            <span>Back to Projects</span>
          </Link>
          <div className="ml-auto">
            <ThemeSelector />
          </div>
        </header>
        <div className="max-w-md mx-auto p-8 text-center flex flex-col items-center gap-4">
          <span className="material-symbols-outlined text-[48px] text-destructive">error</span>
          <h1 className="text-[20px] font-bold text-foreground">Unable to Display Project</h1>
          <p className="text-[13px] text-muted-foreground">{error || 'Project record does not exist.'}</p>
          <Link
            href="/projects"
            className="bg-muted hover:bg-muted text-foreground px-4 py-2 rounded-xl text-[13px] font-semibold"
          >
            Return to Projects
          </Link>
        </div>
        <div></div>
      </div>
    );
  }

  const isPreliminaryReady = project.status === 'preliminary_ready';
  const isSubmitted = project.status !== 'draft' && !isPreliminaryReady;
  const currencyPrefix = project.budget_currency === 'PKR' ? 'Rs. ' : '$ ';
  const budgetNum = Number(project.budget_amount) || 0;
  const categoryMeta = PREDEFINED_CATEGORIES.find((c) => c.name === project.category);

  return (
    <Reveal>
    <div className="min-h-screen bg-background text-foreground font-sans flex flex-col justify-between selection:bg-primary/30 selection:text-primary">
      {/* Top Header */}
      <header className="fixed top-0 left-0 right-0 z-50 bg-background/90 backdrop-blur-xl border-b border-border/50 shadow-[var(--shadow-sm)]">
        <div className="h-16 max-w-[1440px] mx-auto px-4 md:px-8 flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-2 sm:gap-4">
            <Link
              href="/projects"
              aria-label="All Projects"
              className="text-muted-foreground hover:text-foreground flex shrink-0 items-center gap-1 text-[13px] font-medium"
            >
              <span className="material-symbols-outlined text-[18px]">arrow_back</span>
              <span className="hidden sm:inline">All Projects</span>
            </Link>
            <span className="hidden text-muted-foreground sm:inline">|</span>
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-[14px] font-semibold text-foreground max-w-[110px] sm:max-w-[180px] lg:max-w-xs">
                {project.title || `${project.category} Project`}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <ThemeSelector />
            {isPreliminaryReady ? (
              <Link
                href={`/projects/${project.id}/feasibility`}
                className="bg-secondary/15 text-secondary border border-secondary/30 px-3 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <span className="w-2 h-2 rounded-full bg-secondary animate-pulse"></span>
                <span className="sm:hidden">Preliminary</span>
                <span className="hidden sm:inline">PRELIMINARY - Confirmation Required</span>
              </Link>
            ) : isSubmitted ? (
              <span className="bg-primary/15 text-primary border border-primary/30 px-3 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2 h-2 rounded-full bg-primary animate-pulse"></span>
                <span className="sm:hidden">Submitted</span>
                <span className="hidden sm:inline">Submitted • Ready for Feasibility Engine</span>
              </span>
            ) : (
              <Link
                href={`/wizard/${project.id}`}
                className="bg-primary hover:bg-primary/90 text-primary-foreground px-3 sm:px-4 py-1.5 rounded-xl text-[12px] font-bold shadow-md transition-all flex items-center gap-1 whitespace-nowrap"
              >
                <span className="sm:hidden">Continue</span>
                <span className="hidden sm:inline">Continue Wizard</span>
                <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="w-full pt-24 pb-20 flex-1 flex flex-col">
        <div className="w-full max-w-[1440px] mx-auto px-4 md:px-8 flex flex-col gap-6">
          <PageHero
            eyebrow="Project overview"
            title={project.title || `${project.category} Project`}
            description={isPreliminaryReady ? 'Review your PRELIMINARY feasibility assessment and explicitly confirm the business category before detailed data aggregation starts.' : isSubmitted ? 'Review your submitted business details, market inputs, and feasibility outputs in one place.' : 'This draft is saved. Continue the wizard when you are ready to generate a preliminary assessment.'}
            imageSrc={getCategoryImage(project.category).src}
            imageAlt={getCategoryImage(project.category).alt}
            actions={isPreliminaryReady ? (<Link href={`/projects/${project.id}/feasibility`} className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2 rounded-xl text-[13px] font-bold">Review Preliminary Assessment</Link>) : !isSubmitted ? (<Link href={`/wizard/${project.id}`} className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2 rounded-xl text-[13px] font-bold">Continue Wizard</Link>) : (<Link href={`/projects/${project.id}/feasibility`} className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2 rounded-xl text-[13px] font-bold">View Feasibility</Link>)}
          />
          {/* Submission Confirmation Hero Banner */}
          {isSubmitted ? (
            <div className="w-full bg-surface-low border border-primary/40 rounded-2xl p-6 md:p-8 shadow-xl relative overflow-hidden flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="absolute -top-24 -right-24 w-80 h-80 rounded-full bg-primary/5 blur-3xl pointer-events-none"></div>

              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-xl bg-primary/20 border border-primary/40 text-primary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[28px]">check_circle</span>
                </div>
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <h1 className="text-[22px] md:text-[26px] font-bold text-foreground tracking-tight">
                      Business Idea Persisted &amp; Submitted
                    </h1>
                    <span className="bg-primary/20 text-primary text-[11px] font-semibold px-2.5 py-0.5 rounded-full uppercase">
                      ID: {project.id.slice(0, 8)}
                    </span>
                  </div>
                  <p className="text-[14px] text-muted-foreground max-w-2xl leading-relaxed">
                    This business idea has been recorded. Its analysis uses the latest available collection run; provider provenance indicates live, estimated, demo, or unavailable inputs.
                  </p>
                  <div className="flex flex-wrap items-center gap-4 text-[12px] text-muted-foreground pt-2 font-mono">
                    {project.submitted_at && (
                      <span>Submitted: {new Date(project.submitted_at).toLocaleString()}</span>
                    )}
                    {project.report_id && (
                      <span className="text-secondary">Linked Report ID: {project.report_id.slice(0, 8)}...</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-2 shrink-0">
                <Link
                  href={`/projects/${project.id}/attempts`}
                  className="bg-muted hover:bg-muted text-foreground px-5 py-2.5 rounded-xl text-[13px] font-semibold text-center border border-border transition-all flex items-center justify-center gap-1.5"
                >
                  <span className="material-symbols-outlined text-[16px]">history</span>
                  Attempt History &amp; Reports
                </Link>
                <Link
                  href="/projects"
                  className="bg-muted hover:bg-muted text-foreground px-5 py-2.5 rounded-xl text-[13px] font-semibold text-center border border-border transition-all"
                >
                  All Projects
                </Link>
                <Link
                  href={`/projects/${project.id}/storefront-wizard`}
                  className="bg-muted hover:bg-muted text-secondary px-5 py-2.5 rounded-xl text-[13px] font-semibold text-center border border-border transition-all flex items-center justify-center gap-1.5"
                >
                  <span className="material-symbols-outlined text-[16px]">palette</span>
                  Storefront Wizard
                </Link>
                <Link
                  href={`/projects/${project.id}/store`}
                  className="bg-muted hover:bg-muted text-warning px-5 py-2.5 rounded-xl text-[13px] font-semibold text-center border border-border transition-all flex items-center justify-center gap-1.5"
                >
                  <span className="material-symbols-outlined text-[16px]">storefront</span>
                  Manage Store
                </Link>
                <Link
                  href="/wizard"
                  className="bg-primary hover:bg-primary/90 text-primary-foreground px-5 py-2.5 rounded-xl text-[13px] font-bold text-center shadow-[0_0_20px_color-mix(in_srgb,var(--primary)_30%,transparent)] transition-all"
                >
                  + New Business Idea
                </Link>
              </div>
            </div>
          ) : isPreliminaryReady ? (
            <div className="w-full bg-surface-low border border-secondary/40 rounded-2xl p-6 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-xl bg-secondary/20 text-secondary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[28px]">fact_check</span>
                </div>
                <div>
                  <h1 className="text-[20px] font-bold text-foreground">PRELIMINARY Assessment Ready</h1>
                  <p className="text-[13px] text-muted-foreground max-w-2xl">
                    A clearly labelled PRELIMINARY feasibility assessment has been generated. No market data has been collected yet. Review it and explicitly confirm the business category to start Smart Data Aggregation.
                  </p>
                </div>
              </div>
              <Link
                href={`/projects/${project.id}/feasibility`}
                className="bg-primary hover:bg-primary/90 text-primary-foreground px-5 py-2.5 rounded-xl text-[13px] font-bold whitespace-nowrap"
              >
                Review &amp; Confirm Preliminary
              </Link>
            </div>
          ) : (
            <div className="w-full bg-surface-low border border-warning/40 rounded-2xl p-6 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-xl bg-warning/20 text-warning flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[28px]">pending_actions</span>
                </div>
                <div>
                  <h1 className="text-[20px] font-bold text-foreground">Draft in Progress</h1>
                  <p className="text-[13px] text-muted-foreground">
                    This idea has been saved as a draft at Step {project.current_step} of 5. You can resume editing and submit it when ready.
                  </p>
                </div>
              </div>
              <Link
                href={`/wizard/${project.id}`}
                className="bg-primary hover:bg-primary/90 text-primary-foreground px-5 py-2.5 rounded-xl text-[13px] font-bold whitespace-nowrap"
              >
                Resume in Wizard
              </Link>
            </div>
          )}

          {/* Structured Parameters Breakdown */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {/* Commercial Vertical Card */}
            <div className="bg-surface-low border border-border/60 rounded-xl p-6 shadow-sm flex flex-col gap-3">
              <div className="flex items-center gap-2 text-muted-foreground text-[12px] uppercase font-semibold tracking-wider">
                <span className="material-symbols-outlined text-primary text-[18px]">
                  {categoryMeta?.icon || 'storefront'}
                </span>
                <span>Commercial Archetype</span>
              </div>
              <div>
                <h3 className="text-[18px] font-bold text-foreground">{project.category}</h3>
                {project.custom_category && (
                  <p className="text-[13px] text-secondary mt-0.5 font-medium">Niche: {project.custom_category}</p>
                )}
              </div>
              {project.product_description && (
                <p className="text-[13px] text-muted-foreground italic leading-relaxed pt-2 border-t border-border/60">
                  &quot;{project.product_description}&quot;
                </p>
              )}
            </div>

            {/* Spatial Location Card */}
            <div className="bg-surface-low border border-border/60 rounded-xl p-6 shadow-sm flex flex-col gap-3">
              <div className="flex items-center gap-2 text-muted-foreground text-[12px] uppercase font-semibold tracking-wider">
                <span className="material-symbols-outlined text-secondary text-[18px]">pin_drop</span>
                <span>Operating Hub &amp; Catchment</span>
              </div>
              <div>
                <h3 className="text-[18px] font-bold text-foreground truncate">{project.target_location}</h3>
                <p className="text-[13px] text-muted-foreground mt-0.5">
                  Buffer Radius: <span className="text-primary font-semibold">{project.radius_km} km</span>
                </p>
              </div>
              <div className="text-[12px] text-muted-foreground font-mono pt-2 border-t border-border/60">
                {project.lat != null && project.lng != null
                  ? `Coordinates: ${Number(project.lat).toFixed(4)}° N, ${Number(project.lng).toFixed(4)}° E`
                  : 'Coordinates not provided for this location'}
              </div>
            </div>

            {/* Budget & Runway Card */}
            <div className="bg-surface-low border border-border/60 rounded-xl p-6 shadow-sm flex flex-col gap-3">
              <div className="flex items-center gap-2 text-muted-foreground text-[12px] uppercase font-semibold tracking-wider">
                <span className="material-symbols-outlined text-primary text-[18px]">account_balance_wallet</span>
                <span>Capital Runway</span>
              </div>
              <div>
                <span className="text-[28px] font-bold text-primary">
                  {currencyPrefix}{budgetNum.toLocaleString()}
                </span>
                <span className="text-[12px] text-muted-foreground font-mono ml-1.5">({project.budget_currency})</span>
              </div>
              <div className="flex flex-col gap-1 text-[12px] text-muted-foreground pt-2 border-t border-border/60">
                <div className="flex justify-between">
                  <span>Operating Channel:</span>
                  <span className="font-semibold text-foreground uppercase">{project.business_model}</span>
                </div>
                <div className="flex justify-between">
                  <span>Target Footprint:</span>
                  <span className="font-semibold text-foreground capitalize">{project.storefront_footprint}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Workflow status, stored stage summary & next recommended action */}
          <ProjectWorkflowStatusPanel project={project} />

          {/* Advanced Profile & Document Details */}
          <div className="bg-surface-low border border-border/60 rounded-xl p-6 shadow-sm flex flex-col gap-4">
            <h3 className="text-[16px] font-bold text-foreground flex items-center gap-2">
              <span className="material-symbols-outlined text-primary text-[20px]">tune</span>
              <span>Advanced Feasibility Parameters &amp; Specifications</span>
            </h3>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-[13px]">
              <div className="bg-card p-3.5 rounded-xl border border-border">
                <span className="text-muted-foreground block mb-1 text-[11px] uppercase tracking-wider font-semibold">
                  Business Scale
                </span>
                <span className="font-bold text-foreground capitalize">{project.business_scale}</span>
              </div>

              <div className="bg-card p-3.5 rounded-xl border border-border">
                <span className="text-muted-foreground block mb-1 text-[11px] uppercase tracking-wider font-semibold">
                  Target Age Group
                </span>
                <span className="font-bold text-foreground">{project.target_audience?.age_group || 'General'}</span>
              </div>

              <div className="bg-card p-3.5 rounded-xl border border-border">
                <span className="text-muted-foreground block mb-1 text-[11px] uppercase tracking-wider font-semibold">
                  Gender Focus
                </span>
                <span className="font-bold text-foreground">{project.target_audience?.gender || 'Unisex'}</span>
              </div>

              <div className="bg-card p-3.5 rounded-xl border border-border">
                <span className="text-muted-foreground block mb-1 text-[11px] uppercase tracking-wider font-semibold">
                  Income Segment
                </span>
                <span className="font-bold text-foreground">{project.target_audience?.income_level || 'Mass Market'}</span>
              </div>
            </div>

            {project.product_types && project.product_types.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <span className="text-[12px] text-muted-foreground">Target Products:</span>
                {project.product_types.map((t, idx) => (
                  <span
                    key={idx}
                    className="bg-muted text-primary text-[12px] font-medium px-3 py-1 rounded-full border border-border"
                  >
                    {t}
                  </span>
                ))}
              </div>
            )}

            {project.product_file_name && (
              <div className="bg-card p-3.5 rounded-xl border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[13px]">
                <div className="flex items-center gap-2 text-secondary">
                  <span className="material-symbols-outlined text-[18px]">lock</span>
                  <span className="material-symbols-outlined text-[18px]">attachment</span>
                  <div>
                    <span className="font-medium block">Private Document: {project.product_file_name}</span>
                    <span className="text-[11px] text-muted-foreground">
                      Protected bucket storage • 1-hour signed access
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {project.product_file_size && (
                    <span className="text-[11px] font-mono text-muted-foreground">
                      {(project.product_file_size / 1024).toFixed(1)} KB
                    </span>
                  )}
                  <button
                    onClick={handleDownloadAttachment}
                    disabled={downloadingAttachment}
                    className="bg-muted hover:bg-muted text-primary border border-primary/30 px-3 py-1.5 rounded-lg text-[12px] font-semibold flex items-center gap-1.5 transition-all disabled:opacity-50"
                  >
                    {downloadingAttachment ? (
                      <span className="w-3.5 h-3.5 border-2 border-primary border-t-transparent rounded-full animate-spin"></span>
                    ) : (
                      <span className="material-symbols-outlined text-[16px]">download</span>
                    )}
                    <span>Download File</span>
                  </button>
                </div>
                {attachmentError && (
                  <p className="text-destructive text-[11px] sm:col-span-2">{attachmentError}</p>
                )}
              </div>
            )}
          </div>

          {/* Module 3: Aggregated Market Intelligence Panel */}
          {isSubmitted && <MarketDataPanel projectId={project.id} isSubmitted={isSubmitted} />}

          {/* Module 4: Feature Engineering & Data Quality Panel */}
          {isSubmitted && <FeatureQualityPanel projectId={project.id} isSubmitted={isSubmitted} />}

          {/* Module Boundary & Architecture Integrity Statement */}
          <div className="bg-surface-lowest border border-border rounded-xl p-5 flex items-start gap-4">
            <div className="w-10 h-10 rounded-full bg-primary/15 text-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[22px]">info</span>
            </div>
            <div className="flex flex-col gap-1 text-[13px]">
              <span className="font-semibold text-foreground">
                Module 3 &amp; 4 Data Pipeline &amp; Architecture Integrity
              </span>
              <p className="text-muted-foreground leading-relaxed">
                Module 3 aggregates raw competitor, demographic, search trend, and cost metrics. Module 4 cleans, deduplicates, and deterministically computes feature vectors (competitors count, category saturation, budget ratio, normalized demand vector) and auditable quality runs. Downstream predictive feasibility scoring and ML inference are strictly reserved for Module 5.
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
    </Reveal>
  );
}

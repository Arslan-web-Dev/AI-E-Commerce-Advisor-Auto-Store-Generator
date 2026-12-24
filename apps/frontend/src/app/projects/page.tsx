'use client';
import { apiFetch } from '@/lib/api/client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { Project, PREDEFINED_CATEGORIES } from '@/types/project';
import Reveal from '@/components/ui/Reveal';
import { APP_IMAGES, getCategoryImage } from '@/lib/visual-assets';
import ThemeSelector from '@/components/ui-theme/ThemeSelector';

export default function ProjectsListPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'draft' | 'submitted'>('all');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  }, []);

  const fetchProjects = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiFetch('/api/projects');
      if (res.status === 401) {
        router.push('/login?redirectTo=/projects');
        return;
      }
      if (!res.ok) {
        showToast('Failed to load project records', 'error');
        return;
      }
      const data = await res.json();
      setProjects(data.projects || []);
    } catch {
      showToast('Network error loading projects', 'error');
    } finally {
      setLoading(false);
    }
  }, [router, showToast]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (cancelled) return;
      await fetchProjects();
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchProjects]);

  const handleDeleteDraft = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm('Are you sure you want to delete this draft? This cannot be undone.')) return;

    try {
      setDeletingId(id);
      const res = await apiFetch(`/api/projects/${id}`, {
        method: 'DELETE',
      });

      if (!res.ok) {
        const err = await res.json();
        showToast(err.error || 'Failed to delete draft', 'error');
      } else {
        setProjects((prev) => prev.filter((p) => p.id !== id));
        showToast('Draft project deleted', 'success');
      }
    } catch {
      showToast('Error deleting draft', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const filteredProjects = projects.filter((p) => {
    if (filter === 'draft') return p.status === 'draft';
    if (filter === 'submitted') return p.status !== 'draft';
    return true;
  });

  const getCategoryIcon = (categoryName: string) => {
    const found = PREDEFINED_CATEGORIES.find((c) => c.name === categoryName);
    return found ? found.icon : 'storefront';
  };

  return (
    <Reveal>
    <div className="min-h-screen bg-background text-foreground font-sans flex flex-col justify-between selection:bg-primary/30 selection:text-primary">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-50 px-4 py-3 rounded-xl shadow-2xl flex items-center gap-3 transition-all duration-300 border ${
            toast.type === 'success'
              ? 'bg-card border-primary text-primary'
              : 'bg-card border-destructive text-destructive'
          }`}
        >
          <span className="material-symbols-outlined text-[20px]">
            {toast.type === 'success' ? 'check_circle' : 'error'}
          </span>
          <span className="text-[13px] font-medium">{toast.message}</span>
        </div>
      )}

      {/* Header */}
      <header className="fixed top-0 left-0 right-0 z-50 bg-background/90 backdrop-blur-xl border-b border-border/50 shadow-[var(--shadow-sm)]">
        <div className="h-16 max-w-[1440px] mx-auto px-4 md:px-8 flex items-center justify-between gap-4">
          <Link href="/" className="flex min-w-0 items-center gap-2.5 group" aria-label="Feasibility Advisor home">
            <div className="w-8 h-8 shrink-0 rounded-lg bg-primary/20 border border-primary/40 flex items-center justify-center text-primary group-hover:scale-105 transition-transform">
              <span className="material-symbols-outlined text-[20px]">auto_awesome</span>
            </div>
            <div className="hidden flex-col sm:flex">
              <span className="font-semibold text-[17px] text-foreground tracking-tight leading-none">
                Feasibility Advisor
              </span>
              <span className="text-[11px] text-muted-foreground font-mono">Business Projects</span>
            </div>
          </Link>

          <div className="flex shrink-0 items-center gap-3">
            <ThemeSelector />
            <Link
              href="/dashboard"
              className="text-[13px] font-semibold text-muted-foreground hover:text-foreground transition-colors"
            >
              Dashboard
            </Link>
            <Link
              href="/wizard"
              aria-label="New Business Idea"
              className="bg-primary hover:bg-primary/90 text-primary-foreground px-3 sm:px-4 py-2 rounded-xl text-[13px] font-bold shadow-[0_0_20px_color-mix(in_srgb,var(--primary)_30%,transparent)] transition-all flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[18px]">add</span>
              <span className="hidden sm:inline">New Business Idea</span>
            </Link>

            <Link
              href="/account/security"
              className="w-8 h-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold text-[14px] hover:ring-2 hover:ring-primary/40 transition-all"
              title="Account Security"
            >
              <span className="material-symbols-outlined text-[18px]">person</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="w-full pt-24 pb-20 flex-1 flex flex-col">
        <div className="w-full max-w-[1440px] mx-auto px-4 md:px-8 flex flex-col gap-6">
                    {/* Welcome banner */}
          <div className="relative overflow-hidden rounded-2xl border border-border bg-surface-low min-h-[170px]">
            <Image src={APP_IMAGES.dashboardWelcome.src} alt={APP_IMAGES.dashboardWelcome.alt} fill sizes="100vw" className="object-cover opacity-35" />
            <div className="absolute inset-0 bg-gradient-to-r from-background via-background/85 to-background/30" />
            <div className="relative p-6 md:p-8 flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div>
                <p className="text-[11px] uppercase tracking-widest text-primary font-semibold">Your workspace</p>
                <h1 className="text-[28px] md:text-[36px] font-bold text-foreground tracking-tight mt-2">My Business Projects</h1>
                <p className="text-[14px] text-muted-foreground mt-2 max-w-2xl">Track feasibility progress, refine your plans, and move each idea toward a confident launch.</p>
              </div>
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="rounded-xl bg-background/55 backdrop-blur-sm border border-border px-4 py-3"><div className="text-[20px] font-bold text-primary">{projects.length}</div><div className="text-[10px] text-muted-foreground uppercase tracking-wider">Total</div></div>
                <div className="rounded-xl bg-background/55 backdrop-blur-sm border border-border px-4 py-3"><div className="text-[20px] font-bold text-foreground">{projects.filter(p=>p.status==='draft').length}</div><div className="text-[10px] text-muted-foreground uppercase tracking-wider">Drafts</div></div>
                <div className="rounded-xl bg-background/55 backdrop-blur-sm border border-border px-4 py-3"><div className="text-[20px] font-bold text-secondary">{projects.filter(p=>p.status!=='draft').length}</div><div className="text-[10px] text-muted-foreground uppercase tracking-wider">Submitted</div></div>
              </div>
            </div>
          </div>

          {/* Filters Bar */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-2 border-b border-border/60">
            <div>
              <h2 className="text-[18px] font-semibold text-foreground">All ventures</h2>
              <p className="text-[13px] text-muted-foreground">Manage submitted analyses and in-progress drafts.</p>
            </div>

            {/* Filter Tabs */}
            <div className="flex items-center gap-1 bg-surface-low p-1.5 rounded-xl border border-border self-start md:self-auto">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`px-3.5 py-1.5 rounded-lg text-[12px] font-semibold transition-all ${
                  filter === 'all'
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                All ({projects.length})
              </button>
              <button
                type="button"
                onClick={() => setFilter('draft')}
                className={`px-3.5 py-1.5 rounded-lg text-[12px] font-semibold transition-all ${
                  filter === 'draft'
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Drafts ({projects.filter((p) => p.status === 'draft').length})
              </button>
              <button
                type="button"
                onClick={() => setFilter('submitted')}
                className={`px-3.5 py-1.5 rounded-lg text-[12px] font-semibold transition-all ${
                  filter === 'submitted'
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Submitted ({projects.filter((p) => p.status !== 'draft').length})
              </button>
            </div>
          </div>

          {/* Loading Skeleton */}
          {loading && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {[1, 2, 3].map((n) => (
                <div key={n} className="bg-surface-low border border-border rounded-xl p-6 h-60 animate-pulse flex flex-col justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-muted"></div>
                    <div className="flex flex-col gap-2 w-3/4">
                      <div className="w-24 h-4 rounded bg-muted"></div>
                      <div className="w-36 h-3 rounded bg-muted"></div>
                    </div>
                  </div>
                  <div className="w-full h-8 rounded bg-muted"></div>
                </div>
              ))}
            </div>
          )}

          {/* Empty State */}
          {!loading && filteredProjects.length === 0 && (
            <div className="bg-surface-low border border-border rounded-2xl p-10 md:p-16 text-center flex flex-col items-center justify-center gap-4 my-8">
              <div className="w-16 h-16 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
                <span className="material-symbols-outlined text-[36px]">lightbulb</span>
              </div>
              <div className="flex flex-col gap-1 max-w-md">
                <h2 className="text-[20px] font-bold text-foreground">
                  {filter === 'all' ? 'No business ideas created yet' : `No ${filter} projects found`}
                </h2>
                <p className="text-[13px] text-muted-foreground leading-relaxed">
                  Start your first venture feasibility audit in 3 minutes. Define your target vertical, location catchment, and budget runway.
                </p>
              </div>
              <Link
                href="/wizard"
                className="mt-2 bg-primary hover:bg-primary/90 text-primary-foreground px-6 py-2.5 rounded-xl text-[14px] font-bold shadow-[0_0_20px_color-mix(in_srgb,var(--primary)_30%,transparent)] transition-all flex items-center gap-2"
              >
                <span>Launch Guided Wizard</span>
                <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
              </Link>
            </div>
          )}

          {/* Projects Grid */}
          {!loading && filteredProjects.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                            {filteredProjects.map((project) => {
                const isDraft = project.status === 'draft';
                const isPreliminaryReady = project.status === 'preliminary_ready';
                const currencyPrefix = project.budget_currency === 'PKR' ? 'Rs. ' : '$ ';
                const catImage = getCategoryImage(project.category);

                return (
                  <div
                    key={project.id}
                    className="bg-surface-low border border-border/70 hover:border-primary/50 rounded-xl overflow-hidden shadow-sm hover:shadow-xl transition-all flex flex-col justify-between group"
                  >
                    <div className="relative h-32 w-full overflow-hidden border-b border-border">
                      <Image src={catImage.src} alt={catImage.alt} fill sizes="(max-width: 768px) 100vw, 33vw" className="object-cover transition-transform duration-500 group-hover:scale-105" />
                      <div className="absolute inset-0 bg-gradient-to-t from-surface-low via-surface-low/20 to-transparent" />
                      <div className="absolute top-3 left-3 w-9 h-9 rounded-lg bg-background/70 backdrop-blur-sm border border-border flex items-center justify-center text-primary">
                        <span className="material-symbols-outlined text-[20px]">{getCategoryIcon(project.category)}</span>
                      </div>
                      <div className="absolute top-3 right-3">
                        {isDraft ? (
                          <span className="bg-background/75 backdrop-blur-sm border border-warning/30 text-warning text-[10px] font-bold px-2.5 py-1 rounded-full whitespace-nowrap">Draft (Step {project.current_step}/3)</span>
                        ) : isPreliminaryReady ? (
                          <span className="bg-background/75 backdrop-blur-sm border border-secondary/30 text-secondary text-[10px] font-bold px-2.5 py-1 rounded-full whitespace-nowrap flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-secondary animate-pulse"></span>Preliminary Ready</span>
                        ) : (
                          <span className="bg-background/75 backdrop-blur-sm border border-primary/30 text-primary text-[10px] font-bold px-2.5 py-1 rounded-full whitespace-nowrap flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse"></span>Submitted</span>
                        )}
                      </div>
                    </div>
                    {/* Body */}
                    <div className="flex flex-col gap-3 p-5">
                      <div>
                        <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider block">{project.category}</span>
                        <h2 className="text-[16px] font-bold text-foreground group-hover:text-primary transition-colors leading-tight">{project.title || `${project.category} Project`}</h2>
                      </div>

                      {/* Location & Radius */}
                      <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
                        <span className="material-symbols-outlined text-secondary text-[16px] shrink-0">
                          pin_drop
                        </span>
                        <span className="truncate">{project.target_location}</span>
                        <span className="text-muted-foreground font-mono shrink-0">({project.radius_km} km)</span>
                      </div>

                      {/* Budget */}
                      <div className="bg-card p-3 rounded-lg border border-border flex items-center justify-between text-[12px]">
                        <span className="text-muted-foreground">Capital Runway:</span>
                        <span className="font-bold text-primary text-[14px]">
                          {currencyPrefix}{Number(project.budget_amount).toLocaleString()}{' '}
                          <span className="text-[11px] font-mono text-muted-foreground">({project.budget_currency})</span>
                        </span>
                      </div>

                      {/* Product narrative snippet */}
                      {project.product_description && (
                        <p className="text-[12px] text-muted-foreground italic line-clamp-2 leading-relaxed">
                          &quot;{project.product_description}&quot;
                        </p>
                      )}
                    </div>

                    {/* Footer: Date & Actions */}
                    <div className="px-5 pb-5 pt-3 border-t border-border/60 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-muted-foreground font-mono">
                        {new Date(project.updated_at).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}
                      </span>

                      <div className="flex items-center gap-2">
                        {isDraft ? (
                          <>
                            <button
                              type="button"
                              onClick={(e) => handleDeleteDraft(project.id, e)}
                              disabled={deletingId === project.id}
                              className="text-muted-foreground hover:text-destructive p-1.5 rounded-lg hover:bg-muted transition-colors"
                              title="Delete Draft"
                            >
                              <span className="material-symbols-outlined text-[18px]">delete</span>
                            </button>

                            <Link
                              href={`/wizard/${project.id}`}
                              className="bg-muted hover:bg-primary/90 hover:text-primary-foreground text-foreground text-[12px] font-semibold px-3 py-1.5 rounded-lg transition-all flex items-center gap-1 border border-border"
                            >
                              <span>Continue Draft</span>
                              <span className="material-symbols-outlined text-[14px]">arrow_forward</span>
                            </Link>
                          </>
                        ) : (
                          <>
                            <Link
                              href={`/projects/${project.id}/attempts`}
                              className="bg-card hover:bg-muted text-muted-foreground text-[12px] font-semibold px-3 py-1.5 rounded-lg transition-all border border-border"
                            >
                              Attempts
                            </Link>
                            <Link
                              href={isPreliminaryReady ? `/projects/${project.id}/feasibility` : `/projects/${project.id}`}
                              className="bg-card hover:bg-muted text-primary text-[12px] font-semibold px-3.5 py-1.5 rounded-lg transition-all flex items-center gap-1 border border-primary/30"
                            >
                              <span>{isPreliminaryReady ? 'Review Preliminary' : 'View Details'}</span>
                              <span className="material-symbols-outlined text-[14px]">visibility</span>
                            </Link>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </div>
    </Reveal>
  );
}

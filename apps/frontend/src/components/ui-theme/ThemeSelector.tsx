'use client';

/**
 * Global theme selector.
 *
 * A compact header button that opens a searchable popover listing all
 * predefined themes plus user-created custom themes, with instant switching,
 * duplication, deletion and entry points to the custom theme builder.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sanitizeThemeName } from '@/lib/ui-theme/custom';
import { THEME_FILTERS } from '@/lib/ui-theme/types';
import type { CustomThemeRecord, ThemeDefinition, ThemeFilter } from '@/lib/ui-theme/types';
import { useTheme } from './ThemeProvider';
import CustomThemeBuilder from './CustomThemeBuilder';

type BuilderState = { open: false } | { open: true; editing: CustomThemeRecord | null };

function ThemeSwatches({ theme, size = 'sm' }: { theme: ThemeDefinition; size?: 'sm' | 'md' }) {
  const { palette } = theme;
  const dot = size === 'sm' ? 'h-2.5 w-2.5' : 'h-3 w-3';
  return (
    <span
      className="inline-flex shrink-0 items-center -space-x-1 rounded-full p-1"
      style={{ backgroundColor: palette.background, border: `1px solid ${palette.border}` }}
      aria-hidden="true"
    >
      <span className={`${dot} rounded-full`} style={{ backgroundColor: palette.primary }} />
      <span className={`${dot} rounded-full`} style={{ backgroundColor: palette.secondary }} />
      <span className={`${dot} rounded-full`} style={{ backgroundColor: palette.accent }} />
    </span>
  );
}

function matchesFilter(theme: ThemeDefinition, isCustom: boolean, filter: ThemeFilter, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q) {
    const haystack = `${theme.name} ${theme.description} ${theme.mode}`.toLowerCase();
    if (!haystack.includes(q)) return false;
  }
  switch (filter) {
    case 'all':
      return true;
    case 'light':
      return theme.mode === 'light';
    case 'dark':
      return theme.mode === 'dark';
    case 'custom':
      return isCustom;
    default:
      return !isCustom && theme.categories.includes(filter);
  }
}

export interface ThemeSelectorProps {
  /** Extra class names for the wrapper element (alignment inside headers). */
  className?: string;
}

export default function ThemeSelector({ className = '' }: ThemeSelectorProps) {
  const {
    activeTheme,
    customThemes,
    predefinedThemes,
    preferences,
    scope,
    selectTheme,
    duplicateTheme,
    deleteCustomTheme,
    restoreDefaultTheme,
  } = useTheme();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ThemeFilter>('all');
  const [builder, setBuilder] = useState<BuilderState>({ open: false });
  const [notice, setNotice] = useState<string | null>(null);

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
  }, []);

  const closeBuilder = useCallback(() => {
    setBuilder({ open: false });
    window.requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);

  // Close on outside click / Escape.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (wrapperRef.current && target && !wrapperRef.current.contains(target)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close();
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, close]);

  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => searchRef.current?.focus(), 30);
    return () => window.clearTimeout(id);
  }, [open]);

  const rows = useMemo(() => {
    const all: { theme: ThemeDefinition; isCustom: boolean }[] = [
      ...predefinedThemes.map((theme) => ({ theme, isCustom: false })),
      ...customThemes.map((theme) => ({ theme, isCustom: true })),
    ];
    return all.filter(({ theme, isCustom }) => matchesFilter(theme, isCustom, filter, query));
  }, [predefinedThemes, customThemes, filter, query]);

  const currentSelection = preferences[scope];
  const isSelected = (theme: ThemeDefinition, isCustom: boolean) =>
    currentSelection.kind === (isCustom ? 'custom' : 'predefined') && currentSelection.id === theme.id;

  const handlePick = (theme: ThemeDefinition, isCustom: boolean) => {
    selectTheme({ kind: isCustom ? 'custom' : 'predefined', id: theme.id });
  };

  const handleDuplicate = (themeId: string) => {
    const copy = duplicateTheme(themeId);
    setNotice(copy ? `Duplicated as “${copy.name}”.` : 'Unable to duplicate theme right now.');
  };

  const handleDelete = (theme: ThemeDefinition) => {
    deleteCustomTheme(theme.id);
    setNotice(`Deleted custom theme “${theme.name}”.`);
  };

  const handleRestoreDefault = () => {
    restoreDefaultTheme();
    setNotice(`Restored the default theme for this ${scope === 'admin' ? 'admin area' : 'workspace'}.`);
  };

  const scopeLabel = scope === 'admin' ? 'Admin theme' : 'Workspace theme';

  return (
    <>
      <div ref={wrapperRef} className={`relative inline-flex ${className}`}>
        <button
          ref={triggerRef}
          type="button"
          onClick={() => {
            if (open) {
              close();
            } else {
              setNotice(null);
              setOpen(true);
            }
          }}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`Change appearance — current theme ${activeTheme.name}`}
          title="Change appearance"
          className="inline-flex h-9 w-9 items-center justify-center gap-2 rounded-xl border border-border bg-card/80 px-0 text-[12px] font-medium text-foreground hover:border-primary/50 hover:bg-card transition-colors sm:w-auto sm:px-2.5"
        >
          <ThemeSwatches theme={activeTheme} size="sm" />
          <span className="hidden max-w-[110px] truncate xl:inline">{activeTheme.name}</span>
          {/* Wrapper span keeps Tailwind's `hidden` working: the icon font stylesheet sets display on the icon class itself. */}
          <span className="hidden sm:inline-flex" aria-hidden="true">
            <span className="material-symbols-outlined text-[18px] text-muted-foreground">expand_more</span>
          </span>
        </button>

        {open && (
          <div
            role="dialog"
            aria-label="Theme selector"
            className="ui-popover fixed inset-x-4 top-20 z-[110] mx-auto flex max-h-[min(80vh,600px)] w-auto max-w-[380px] flex-col overflow-hidden sm:absolute sm:inset-x-auto sm:right-0 sm:top-[calc(100%+0.5rem)] sm:mx-0 sm:w-[min(92vw,380px)] sm:max-w-none"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-primary text-[20px]" aria-hidden="true">palette</span>
                  <h2 className="font-display text-[14px] font-bold text-foreground">Appearance</h2>
                </div>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {scopeLabel} · applied instantly, saved on this device
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  close();
                  triggerRef.current?.focus();
                }}
                aria-label="Close theme selector"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
              </button>
            </div>

            <div className="flex flex-col gap-2.5 border-b border-border px-4 py-3">
              <div className="relative">
                <span
                  className="material-symbols-outlined pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[18px] text-muted-foreground"
                  aria-hidden="true"
                >
                  search
                </span>
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search themes…"
                  aria-label="Search themes"
                  className="ui-field pl-9"
                />
              </div>

              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter themes">
                {THEME_FILTERS.map((item) => {
                  const active = filter === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFilter(item.id)}
                      aria-pressed={active}
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        active
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border text-muted-foreground hover:border-primary/50 hover:text-foreground'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2" role="list" aria-label="Available themes">
              {rows.length === 0 ? (
                <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
                  <span className="material-symbols-outlined text-[32px] text-muted-foreground" aria-hidden="true">
                    {filter === 'custom' ? 'palette' : 'search_off'}
                  </span>
                  <p className="text-[13px] font-medium text-foreground">No themes found</p>
                  <p className="text-[11px] text-muted-foreground">
                    {filter === 'custom'
                      ? 'Create a custom theme to see it listed here.'
                      : 'Try a different search term or category.'}
                  </p>
                </div>
              ) : (
                rows.map(({ theme, isCustom }) => {
                  const selected = isSelected(theme, isCustom);
                  return (
                    <div
                      key={`${isCustom ? 'custom' : 'predef'}-${theme.id}`}
                      role="listitem"
                      className={`group flex items-center gap-2 rounded-xl px-2 py-2 transition-colors ${
                        selected ? 'bg-primary/10 ring-1 ring-primary/40' : 'hover:bg-muted'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handlePick(theme, isCustom)}
                        aria-pressed={selected}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left rounded-lg"
                      >
                        <ThemeSwatches theme={theme} size="md" />
                        <span className="flex min-w-0 flex-col">
                          <span className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
                            <span className="truncate">{theme.name}</span>
                            {isCustom && (
                              <span className="rounded-full bg-accent/20 px-1.5 text-[9px] font-bold uppercase tracking-wider text-accent">
                                Custom
                              </span>
                            )}
                          </span>
                          <span className="truncate text-[11px] text-muted-foreground">
                            {theme.mode === 'dark' ? 'Dark' : 'Light'}
                            {!isCustom && theme.categories.length > 0 ? ` · ${theme.categories.join(', ')}` : ''}
                          </span>
                        </span>
                      </button>

                      {selected && (
                        <span className="material-symbols-outlined text-[18px] text-primary" aria-label="Active theme" role="img">
                          check_circle
                        </span>
                      )}

                      <div className="flex items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity">
                        {isCustom && (
                          <button
                            type="button"
                            onClick={() => {
                              close();
                              setBuilder({ open: true, editing: theme as CustomThemeRecord });
                            }}
                            aria-label={`Edit ${theme.name}`}
                            title="Edit theme"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-card hover:text-primary transition-colors"
                          >
                            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">edit</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDuplicate(theme.id)}
                          aria-label={`Duplicate ${theme.name}`}
                          title="Duplicate as custom theme"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-card hover:text-primary transition-colors"
                        >
                          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">content_copy</span>
                        </button>
                        {isCustom && (
                          <button
                            type="button"
                            onClick={() => handleDelete(theme)}
                            aria-label={`Delete ${theme.name}`}
                            title="Delete custom theme"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-card hover:text-destructive transition-colors"
                          >
                            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">delete</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {notice && (
              <div className="border-t border-border bg-muted/60 px-4 py-2 text-[11px] text-muted-foreground" role="status">
                {notice}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2.5">
              <button
                type="button"
                onClick={handleRestoreDefault}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-[12px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">restart_alt</span>
                Restore default
              </button>
              <button
                type="button"
                onClick={() => {
                  close();
                  setBuilder({ open: true, editing: null });
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3 text-[12px] font-semibold text-primary-foreground hover:bg-primary/90 transition-colors"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">add</span>
                Create custom theme
              </button>
            </div>
          </div>
        )}
      </div>

      {builder.open && (
        <CustomThemeBuilder
          editing={builder.editing}
          onClose={closeBuilder}
        />
      )}
    </>
  );
}

/** Re-export helper for callers that need a sanitized display label. */
export function displayThemeName(name: string): string {
  return sanitizeThemeName(name) || 'Custom theme';
}

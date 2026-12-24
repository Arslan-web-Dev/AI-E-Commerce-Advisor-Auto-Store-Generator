'use client';

/**
 * Custom theme builder dialog.
 *
 * Users choose a name and seven base colours; the palette is derived with
 * WCAG-aware helpers, validated against an allowlisted hex pattern, and
 * previewed live on the whole document before saving.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { applyThemeToDocument, paletteToCssVars } from '@/lib/ui-theme/apply';
import { normalizeHex } from '@/lib/ui-theme/contrast';
import {
  buildCustomPalette,
  CUSTOM_THEME_NAME_MAX,
  sanitizeThemeName,
  validateCustomThemeDraft,
  type CustomThemeField,
} from '@/lib/ui-theme/custom';
import type { CustomThemeInput, CustomThemeRecord, ThemeDefinition } from '@/lib/ui-theme/types';
import { useTheme } from './ThemeProvider';

type ColorField = keyof Omit<CustomThemeInput, 'name'>;

const COLOR_FIELDS: { key: ColorField; label: string; hint: string }[] = [
  { key: 'primary', label: 'Primary', hint: 'Buttons, links and focus rings' },
  { key: 'secondary', label: 'Secondary', hint: 'Supporting actions and charts' },
  { key: 'accent', label: 'Accent', hint: 'Highlights and badges' },
  { key: 'background', label: 'Background', hint: 'Page canvas' },
  { key: 'card', label: 'Card', hint: 'Panels, tables and modals' },
  { key: 'text', label: 'Text', hint: 'Body copy on background and cards' },
  { key: 'border', label: 'Border', hint: 'Dividers, inputs and outlines' },
];

const DEFAULT_DRAFT: CustomThemeInput = {
  name: 'My Custom Theme',
  primary: '#0f766e',
  secondary: '#0e7490',
  accent: '#0284c7',
  background: '#f4faf8',
  card: '#ffffff',
  text: '#0c211e',
  border: '#cfe2dd',
};

export interface CustomThemeBuilderProps {
  /** Existing custom theme to edit, or undefined to create a new one. */
  editing?: CustomThemeRecord | null;
  onClose: () => void;
}

function draftFromRecord(record: CustomThemeRecord): CustomThemeInput {
  return { ...record.input };
}

function buildDraft(editing?: CustomThemeRecord | null): CustomThemeInput {
  return editing ? draftFromRecord(editing) : { ...DEFAULT_DRAFT };
}

export default function CustomThemeBuilder({ editing, onClose }: CustomThemeBuilderProps) {
  const { activeTheme, saveCustomTheme, scope } = useTheme();
  const [draft, setDraft] = useState<CustomThemeInput>(() => buildDraft(editing));
  const [saveError, setSaveError] = useState<string | null>(null);

  const originalThemeRef = useRef<ThemeDefinition>(activeTheme);
  const scopeRef = useRef(scope);
  const savedRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    scopeRef.current = scope;
  }, [scope]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const validation = useMemo(() => validateCustomThemeDraft(draft), [draft]);
  const nameLength = sanitizeThemeName(draft.name).length;

  // Live palette preview (falls back gracefully while a field is incomplete).
  const preview = useMemo(() => {
    const colorsValid = COLOR_FIELDS.every(({ key }) => Boolean(normalizeHex(draft[key])));
    if (!colorsValid) return null;
    return buildCustomPalette(draft);
  }, [draft]);

  useEffect(() => {
    if (!preview) return;
    const transient: ThemeDefinition = {
      id: 'custom-preview',
      name: sanitizeThemeName(draft.name) || 'Custom theme preview',
      description: 'Live preview',
      mode: preview.mode,
      categories: ['professional'],
      palette: preview.palette,
    };
    applyThemeToDocument(transient, scopeRef.current);
  }, [preview, draft.name]);

  // Restore the previously active theme when leaving without saving.
  useEffect(() => {
    const original = originalThemeRef.current;
    return () => {
      if (!savedRef.current) {
        applyThemeToDocument(original, scopeRef.current);
      }
    };
  }, []);

  // Escape closes, Tab stays inside the modal, and focus returns to the trigger on unmount.
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const getFocusable = () => {
      const root = dialogRef.current;
      if (!root) return [];
      return Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getClientRects().length > 0 && element.tabIndex >= 0);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = getFocusable();
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !dialogRef.current?.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialogRef.current?.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    const firstField = dialogRef.current?.querySelector<HTMLInputElement>('input');
    firstField?.focus();
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      if (previousFocus && previousFocus !== document.body && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, []);

  const updateField = (field: CustomThemeField, value: string) => {
    setSaveError(null);
    setDraft((prev) => ({ ...prev, [field]: value }));
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!validation.valid) return;
    const saved = saveCustomTheme(draft, editing?.id);
    if (!saved) {
      setSaveError('Unable to save this theme. A theme with this name may already exist or the custom theme limit was reached.');
      return;
    }
    savedRef.current = true;
    onClose();
  };

  const handleReset = () => {
    setDraft(editing ? draftFromRecord(editing) : { ...DEFAULT_DRAFT });
    setSaveError(null);
  };

  const previewVars = preview ? (paletteToCssVars(preview.palette) as React.CSSProperties) : undefined;

  if (typeof document === 'undefined') return null;

  // Portal to <body>: headers use backdrop-filter, which would otherwise become
  // the containing block for this fixed dialog and trap it inside the header bar.
  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/65 p-3 sm:p-6 backdrop-blur-sm"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="custom-theme-title"
        className="ui-popover flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="material-symbols-outlined text-primary text-[22px]" aria-hidden="true">palette</span>
            <div className="min-w-0">
              <h2 id="custom-theme-title" className="font-display text-[16px] font-bold text-foreground truncate">
                {editing ? 'Edit custom theme' : 'Create custom theme'}
              </h2>
              <p className="text-[11px] text-muted-foreground">
                Applied to the {scope === 'admin' ? 'admin' : 'workspace'} appearance and saved in this browser.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close theme builder"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">close</span>
          </button>
        </div>

        <div className="grid flex-1 gap-0 overflow-y-auto md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <form onSubmit={handleSubmit} className="flex flex-col gap-4 p-5" noValidate>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="custom-theme-name" className="text-[12px] font-semibold text-foreground">
                Theme name
              </label>
              <input
                id="custom-theme-name"
                type="text"
                value={draft.name}
                maxLength={CUSTOM_THEME_NAME_MAX}
                onChange={(event) => updateField('name', event.target.value)}
                aria-invalid={Boolean(validation.errors.name)}
                aria-describedby={validation.errors.name ? 'custom-theme-name-error' : undefined}
                className="ui-field"
                placeholder="e.g. Lahore Studio"
                autoComplete="off"
              />
              <div className="flex items-center justify-between gap-2">
                {validation.errors.name ? (
                  <span id="custom-theme-name-error" className="text-[11px] text-destructive">
                    {validation.errors.name}
                  </span>
                ) : (
                  <span className="text-[11px] text-muted-foreground">2–{CUSTOM_THEME_NAME_MAX} characters.</span>
                )}
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {nameLength}/{CUSTOM_THEME_NAME_MAX}
                </span>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {COLOR_FIELDS.map(({ key, label, hint }) => {
                const normalized = normalizeHex(draft[key]);
                const error = validation.errors[key];
                const inputId = `custom-theme-${key}`;
                return (
                  <div key={key} className="flex flex-col gap-1.5">
                    <label htmlFor={inputId} className="flex items-baseline justify-between gap-2 text-[12px] font-semibold text-foreground">
                      <span>{label}</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        aria-label={`${label} colour picker`}
                        value={normalized || '#000000'}
                        onChange={(event) => updateField(key, event.target.value)}
                        className="h-10 w-11 shrink-0 cursor-pointer rounded-lg border border-input bg-card p-1"
                      />
                      <input
                        id={inputId}
                        type="text"
                        value={draft[key]}
                        maxLength={7}
                        spellCheck={false}
                        autoComplete="off"
                        placeholder="#0f766e"
                        onChange={(event) => updateField(key, event.target.value)}
                        aria-invalid={Boolean(error)}
                        aria-describedby={error ? `${inputId}-error` : undefined}
                        className="ui-field font-mono uppercase"
                      />
                    </div>
                    {error ? (
                      <span id={`${inputId}-error`} className="text-[11px] text-destructive">
                        {error}
                      </span>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">{hint}</span>
                    )}
                  </div>
                );
              })}
            </div>

            {validation.warnings.length > 0 && (
              <div className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-[12px] text-warning" role="status">
                <div className="mb-1 flex items-center gap-1.5 font-semibold">
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">warning</span>
                  Contrast check
                </div>
                <ul className="list-disc space-y-1 pl-5">
                  {validation.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </div>
            )}

            {saveError && (
              <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-[12px] text-destructive" role="alert">
                {saveError}
              </div>
            )}

            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border px-3 text-[12px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">restart_alt</span>
                Reset fields
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex h-10 items-center rounded-xl border border-border px-4 text-[13px] font-medium text-foreground hover:bg-muted transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!validation.valid}
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-primary px-4 text-[13px] font-semibold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">check_circle</span>
                  {editing ? 'Save changes' : 'Save & apply'}
                </button>
              </div>
            </div>
          </form>

          <section
            aria-label="Live theme preview"
            className="border-t border-border bg-surface-low p-5 md:border-l md:border-t-0"
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground">
                Live preview
              </h3>
              <span className="rounded-full border border-border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                {preview?.mode === 'dark' ? 'Dark' : 'Light'}
              </span>
            </div>

            <div
              style={previewVars}
              className="overflow-hidden rounded-2xl border border-border bg-background text-foreground shadow-[var(--shadow-md)]"
            >
              <div className="flex items-center justify-between border-b border-border bg-card px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-primary text-primary-foreground text-[13px] font-bold">
                    {(sanitizeThemeName(draft.name) || 'T').slice(0, 1).toUpperCase()}
                  </span>
                  <span className="text-[12px] font-bold tracking-tight">
                    {sanitizeThemeName(draft.name) || 'Your theme'}
                  </span>
                </div>
                <span className="rounded-md bg-accent px-2 py-0.5 text-[10px] font-semibold text-accent-foreground">
                  Accent
                </span>
              </div>

              <div className="flex gap-3 p-3.5">
                <div className="hidden w-16 shrink-0 flex-col gap-1.5 rounded-xl bg-card p-2 border border-border sm:flex">
                  <span className="h-1.5 rounded-full bg-primary" />
                  <span className="h-1.5 rounded-full bg-muted-foreground/40" />
                  <span className="h-1.5 rounded-full bg-muted-foreground/40" />
                  <span className="h-1.5 rounded-full bg-muted-foreground/40" />
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-3">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-xl border border-border bg-card p-2.5">
                      <div className="text-[10px] text-muted-foreground">Feasibility score</div>
                      <div className="mt-0.5 text-[17px] font-bold text-foreground">78.4</div>
                      <div className="mt-1 inline-flex rounded-full bg-success px-1.5 py-0.5 text-[9px] font-semibold text-success-foreground">
                        Positive
                      </div>
                    </div>
                    <div className="rounded-xl border border-border bg-card p-2.5">
                      <div className="text-[10px] text-muted-foreground">Monthly rent</div>
                      <div className="mt-0.5 text-[17px] font-bold text-foreground">PKR 85k</div>
                      <div className="mt-1 inline-flex rounded-full bg-warning px-1.5 py-0.5 text-[9px] font-semibold text-warning-foreground">
                        Watch
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-border bg-card p-2.5">
                    <div className="mb-1.5 text-[11px] font-semibold">Advisory message</div>
                    <p className="text-[10px] leading-relaxed text-muted-foreground">
                      Body text uses the muted foreground for readable secondary copy on cards.
                    </p>
                    <input
                      readOnly
                      tabIndex={-1}
                      aria-hidden="true"
                      value="Sample input"
                      className="mt-2 w-full rounded-lg border border-input bg-background px-2 py-1.5 text-[10px] text-foreground"
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="inline-flex rounded-lg bg-primary px-3 py-1.5 text-[11px] font-semibold text-primary-foreground">
                      Primary
                    </span>
                    <span className="inline-flex rounded-lg bg-secondary px-3 py-1.5 text-[11px] font-semibold text-secondary-foreground">
                      Secondary
                    </span>
                    <span className="inline-flex rounded-lg border border-border bg-muted px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
                      Muted
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
              Changes preview instantly across the current page. Cancel restores the active theme without saving.
            </p>
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}

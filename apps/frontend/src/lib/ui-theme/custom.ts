/**
 * Custom theme builder: validation, contrast checks and palette derivation.
 *
 * Only hex colours are accepted from user input — arbitrary CSS/JS can never
 * reach the stylesheet because every value is validated against an allowlist
 * regex and re-normalised before use.
 */
import { contrastRatio, isDarkHex, isValidHex, mixHex, normalizeHex, pickReadableText } from './contrast';
import { buildPalette } from './predefined';
import type { CustomThemeInput, CustomThemeRecord, ThemePalette } from './types';

export const CUSTOM_THEME_NAME_MAX = 40;
export const CUSTOM_THEME_LIMIT = 24;

export type CustomThemeField = keyof CustomThemeInput;

export interface CustomThemeValidation {
  errors: Partial<Record<CustomThemeField, string>>;
  warnings: string[];
  valid: boolean;
}

const COLOR_FIELDS: (keyof Omit<CustomThemeInput, 'name'>)[] = [
  'primary',
  'secondary',
  'accent',
  'background',
  'card',
  'text',
  'border',
];

/** Strip control characters and cap length; hex values are validated separately. */
export function sanitizeThemeName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[<>{}\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CUSTOM_THEME_NAME_MAX);
}

export function validateCustomThemeDraft(draft: CustomThemeInput): CustomThemeValidation {
  const errors: Partial<Record<CustomThemeField, string>> = {};
  const warnings: string[] = [];

  const name = sanitizeThemeName(draft.name);
  if (name.length < 2) {
    errors.name = 'Theme name must be between 2 and 40 characters.';
  }

  for (const field of COLOR_FIELDS) {
    if (!isValidHex(draft[field])) {
      errors[field] = 'Enter a valid hex colour, e.g. #0f766e.';
    }
  }

  if (Object.keys(errors).length === 0) {
    const background = normalizeHex(draft.background)!;
    const card = normalizeHex(draft.card)!;
    const text = normalizeHex(draft.text)!;
    const primary = normalizeHex(draft.primary)!;

    const textOnBg = contrastRatio(text, background);
    const textOnCard = contrastRatio(text, card);
    if (textOnBg < 4.5) {
      warnings.push(
        `Text on background contrast is ${textOnBg.toFixed(2)}:1 — below the WCAG AA 4.5:1 minimum. Consider a darker or lighter text colour.`,
      );
    }
    if (textOnCard < 4.5) {
      warnings.push(
        `Text on card contrast is ${textOnCard.toFixed(2)}:1 — below the WCAG AA 4.5:1 minimum.`,
      );
    }
    const primaryOnBg = contrastRatio(primary, background);
    if (primaryOnBg < 3) {
      warnings.push(
        `Primary colour contrast against the background is ${primaryOnBg.toFixed(2)}:1 — interactive elements may be hard to distinguish.`,
      );
    }
    const autoPrimaryText = pickReadableText(primary);
    if (contrastRatio(primary, autoPrimaryText) < 4.5) {
      warnings.push('Primary colour has limited contrast with its button label; labels use the most readable option automatically.');
    }
  }

  return { errors, warnings, valid: Object.keys(errors).length === 0 };
}

export function normalizeCustomThemeInput(draft: CustomThemeInput): CustomThemeInput | null {
  const name = sanitizeThemeName(draft.name);
  const normalized = { name } as CustomThemeInput;
  if (name.length < 2) return null;
  for (const field of COLOR_FIELDS) {
    const hex = normalizeHex(draft[field]);
    if (!hex) return null;
    normalized[field] = hex;
  }
  return normalized;
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  return slug || 'my-theme';
}

export function createCustomThemeId(name: string, existingIds: string[] = []): string {
  const base = `custom-${slugify(name)}`;
  if (!existingIds.includes(base)) return base;
  let index = 2;
  while (existingIds.includes(`${base}-${index}`)) index += 1;
  return `${base}-${index}`;
}

export function buildCustomPalette(input: CustomThemeInput): { mode: 'light' | 'dark'; palette: ThemePalette } {
  const background = normalizeHex(input.background) || '#f4faf8';
  const card = normalizeHex(input.card) || '#ffffff';
  const text = normalizeHex(input.text) || '#0c211e';
  const primary = normalizeHex(input.primary) || '#0f766e';
  const secondary = normalizeHex(input.secondary) || '#0e7490';
  const accent = normalizeHex(input.accent) || '#0284c7';
  const border = normalizeHex(input.border) || '#cfe2dd';
  const mode = isDarkHex(background) ? 'dark' : 'light';

  let mutedForeground = mixHex(text, background, 0.28);
  if (contrastRatio(mutedForeground, card) < 4.5) mutedForeground = text;

  const destructive = mode === 'dark' ? '#f87171' : '#dc2626';
  const success = mode === 'dark' ? '#34d399' : '#059669';
  const warning = mode === 'dark' ? '#fbbf24' : '#b45309';
  const info = mode === 'dark' ? '#38bdf8' : '#0284c7';

  const palette = buildPalette({
    mode,
    background,
    card,
    foreground: text,
    muted: mixHex(card, text, 0.07),
    mutedForeground,
    primary,
    primaryForeground: pickReadableText(primary),
    secondary,
    secondaryForeground: pickReadableText(secondary),
    accent,
    accentForeground: pickReadableText(accent),
    border,
    destructive,
    success,
    warning,
    info,
    chart: [primary, secondary, accent, success, warning],
  });

  return { mode, palette };
}

export function buildCustomTheme(
  input: CustomThemeInput,
  options: { id?: string; existingIds?: string[]; createdAt?: string } = {},
): CustomThemeRecord | null {
  const normalized = normalizeCustomThemeInput(input);
  if (!normalized) return null;
  const { mode, palette } = buildCustomPalette(normalized);
  const now = new Date().toISOString();
  const id = options.id || createCustomThemeId(normalized.name, options.existingIds || []);
  return {
    id,
    name: normalized.name,
    description: `Custom theme · ${mode === 'dark' ? 'Dark' : 'Light'}`,
    mode,
    categories: ['professional'],
    palette,
    custom: true,
    createdAt: options.createdAt || now,
    updatedAt: now,
    input: normalized,
  };
}

/** Validate a persisted custom theme record (localStorage is untrusted input). */
export function sanitizeCustomThemeRecord(raw: unknown): CustomThemeRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Partial<CustomThemeRecord>;
  if (typeof record.id !== 'string' || !/^custom-[a-z0-9-]{1,60}$/.test(record.id)) return null;
  if (!record.input || typeof record.input !== 'object') return null;
  const normalized = normalizeCustomThemeInput(record.input as CustomThemeInput);
  if (!normalized) return null;
  const built = buildCustomTheme(normalized, { id: record.id, createdAt: typeof record.createdAt === 'string' ? record.createdAt : undefined });
  return built;
}

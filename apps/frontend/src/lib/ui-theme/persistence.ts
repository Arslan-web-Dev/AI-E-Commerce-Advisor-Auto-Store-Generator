/**
 * Client-side theme persistence backed exclusively by localStorage.
 * No database tables, migrations or APIs are involved.
 * Every read is defensive: corrupt or missing data falls back to defaults.
 */
import { sanitizeCustomThemeRecord } from './custom';
import { findPredefinedTheme } from './predefined';
import {
  DEFAULT_THEME_ID,
  type CustomThemeRecord,
  type ThemeDefinition,
  type ThemePreferences,
  type ThemeScope,
  type ThemeSelection,
} from './types';

export const THEME_STORAGE_KEYS = {
  preferences: 'feasibilityadvisor.ui.theme-preferences.v1',
  customThemes: 'feasibilityadvisor.ui.custom-themes.v1',
} as const;

export const DEFAULT_THEME_PREFERENCES: ThemePreferences = {
  workspace: { kind: 'predefined', id: DEFAULT_THEME_ID },
  admin: { kind: 'predefined', id: DEFAULT_THEME_ID },
};

export function isThemeScope(value: unknown): value is ThemeScope {
  return value === 'workspace' || value === 'admin';
}

function sanitizeSelection(raw: unknown): ThemeSelection | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<ThemeSelection>;
  if (value.kind !== 'predefined' && value.kind !== 'custom') return null;
  if (typeof value.id !== 'string' || !value.id || value.id.length > 80) return null;
  if (value.kind === 'predefined') {
    return findPredefinedTheme(value.id) ? { kind: 'predefined', id: value.id } : null;
  }
  if (!/^custom-[a-z0-9-]{1,60}$/.test(value.id)) return null;
  return { kind: 'custom', id: value.id };
}

export function parseThemePreferences(raw: unknown): ThemePreferences {
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ...DEFAULT_THEME_PREFERENCES };
    }
  }
  if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_THEME_PREFERENCES };
  const value = parsed as Record<string, unknown>;
  return {
    workspace: sanitizeSelection(value.workspace) || { ...DEFAULT_THEME_PREFERENCES.workspace },
    admin: sanitizeSelection(value.admin) || { ...DEFAULT_THEME_PREFERENCES.admin },
  };
}

export function parseCustomThemes(raw: unknown): CustomThemeRecord[] {
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const themes: CustomThemeRecord[] = [];
  for (const item of parsed) {
    const clean = sanitizeCustomThemeRecord(item);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    themes.push(clean);
  }
  return themes;
}

function safeGetItem(key: string): string | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(key: string, value: string): boolean {
  try {
    if (typeof window === 'undefined') return false;
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function loadPreferences(): ThemePreferences {
  return parseThemePreferences(safeGetItem(THEME_STORAGE_KEYS.preferences));
}

export function savePreferences(preferences: ThemePreferences): void {
  safeSetItem(THEME_STORAGE_KEYS.preferences, JSON.stringify(preferences));
}

export function loadCustomThemes(): CustomThemeRecord[] {
  return parseCustomThemes(safeGetItem(THEME_STORAGE_KEYS.customThemes));
}

export function saveCustomThemes(themes: CustomThemeRecord[]): void {
  safeSetItem(THEME_STORAGE_KEYS.customThemes, JSON.stringify(themes));
}

/** Resolve a selection to a concrete theme, falling back safely to the default. */
export function resolveThemeSelection(
  selection: ThemeSelection,
  customThemes: CustomThemeRecord[],
): ThemeDefinition {
  if (selection.kind === 'predefined') {
    const found = findPredefinedTheme(selection.id);
    if (found) return found;
  } else {
    const custom = customThemes.find((theme) => theme.id === selection.id);
    if (custom) return custom;
  }
  return findPredefinedTheme(DEFAULT_THEME_ID)!;
}

export function resolveScopeTheme(
  preferences: ThemePreferences,
  customThemes: CustomThemeRecord[],
  scope: ThemeScope,
): ThemeDefinition {
  return resolveThemeSelection(preferences[scope], customThemes);
}

/** Admin routes keep an independent appearance preference from the workspace. */
export function scopeFromPathname(pathname: string | null | undefined): ThemeScope {
  if (typeof pathname === 'string' && pathname.startsWith('/admin')) return 'admin';
  return 'workspace';
}

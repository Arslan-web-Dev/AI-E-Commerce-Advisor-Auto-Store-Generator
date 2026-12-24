'use client';

/**
 * Global theme provider.
 *
 * Owns the persisted preferences (localStorage only), resolves the active
 * scope (`admin` routes keep an independent preference from the workspace),
 * applies the resolved palette to the document root and exposes CRUD helpers
 * for custom themes.
 */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePathname } from 'next/navigation';
import { applyThemeToDocument } from '@/lib/ui-theme/apply';
import { buildCustomTheme, CUSTOM_THEME_LIMIT } from '@/lib/ui-theme/custom';
import { findPredefinedTheme, PREDEFINED_THEMES } from '@/lib/ui-theme/predefined';
import {
  DEFAULT_THEME_PREFERENCES,
  loadCustomThemes,
  loadPreferences,
  resolveScopeTheme,
  saveCustomThemes,
  savePreferences,
  scopeFromPathname,
} from '@/lib/ui-theme/persistence';
import {
  type CustomThemeInput,
  type CustomThemeRecord,
  type ThemeDefinition,
  type ThemePreferences,
  type ThemeScope,
  type ThemeSelection,
} from '@/lib/ui-theme/types';

export interface ThemeContextValue {
  /** True once persisted preferences have been read on the client. */
  hydrated: boolean;
  scope: ThemeScope;
  preferences: ThemePreferences;
  customThemes: CustomThemeRecord[];
  activeTheme: ThemeDefinition;
  predefinedThemes: ThemeDefinition[];
  selectTheme: (selection: ThemeSelection) => void;
  /** Create a new custom theme or update an existing one, then apply it. */
  saveCustomTheme: (input: CustomThemeInput, existingId?: string) => CustomThemeRecord | null;
  duplicateTheme: (themeId: string) => CustomThemeRecord | null;
  deleteCustomTheme: (themeId: string) => void;
  /** Reset the active scope back to the default predefined theme. */
  restoreDefaultTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const DEFAULT_THEME_SELECTION: ThemeSelection = { kind: 'predefined', id: DEFAULT_THEME_PREFERENCES.workspace.id };

function initialTheme(): ThemeDefinition {
  return findPredefinedTheme(DEFAULT_THEME_SELECTION.id) || PREDEFINED_THEMES[0];
}

/** Derive an editable colour draft from any resolved theme (used for duplication). */
export function themeToCustomInput(theme: ThemeDefinition, name: string): CustomThemeInput {
  if (theme.id.startsWith('custom-') && 'input' in theme) {
    return { ...(theme as CustomThemeRecord).input, name };
  }
  return {
    name,
    primary: theme.palette.primary,
    secondary: theme.palette.secondary,
    accent: theme.palette.accent,
    background: theme.palette.background,
    card: theme.palette.card,
    text: theme.palette.foreground,
    border: theme.palette.border,
  };
}

export default function ThemeProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const scope = scopeFromPathname(pathname);

  const [hydrated, setHydrated] = useState(false);
  const [preferences, setPreferences] = useState<ThemePreferences>(DEFAULT_THEME_PREFERENCES);
  const [customThemes, setCustomThemes] = useState<CustomThemeRecord[]>([]);

  const preferencesRef = useRef(preferences);
  const customThemesRef = useRef(customThemes);

  // Mirror state into refs after commit so stable callbacks always read the latest values.
  useEffect(() => {
    preferencesRef.current = preferences;
    customThemesRef.current = customThemes;
  }, [preferences, customThemes]);

  // Read persisted state after mount to avoid SSR hydration mismatches.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time sync from localStorage once hydrated
    setPreferences(loadPreferences());
    setCustomThemes(loadCustomThemes());
    setHydrated(true);
  }, []);

  // Keep multiple tabs in sync.
  useEffect(() => {
    const onStorage = () => {
      setPreferences(loadPreferences());
      setCustomThemes(loadCustomThemes());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const activeTheme = useMemo(
    () => resolveScopeTheme(preferences, customThemes, scope),
    [preferences, customThemes, scope],
  );

  // Apply the resolved theme whenever it (or the route scope) changes. Wait for
  // hydration so the pre-paint bootstrap theme is not clobbered by the default
  // preference before the persisted selection is read from localStorage.
  useEffect(() => {
    if (!hydrated) return;
    applyThemeToDocument(activeTheme, scope);
  }, [hydrated, activeTheme, scope]);

  const persistPreferences = useCallback((next: ThemePreferences) => {
    preferencesRef.current = next;
    setPreferences(next);
    savePreferences(next);
  }, []);

  const persistCustomThemes = useCallback((next: CustomThemeRecord[]) => {
    customThemesRef.current = next;
    setCustomThemes(next);
    saveCustomThemes(next);
  }, []);

  const selectTheme = useCallback(
    (selection: ThemeSelection) => {
      const current = preferencesRef.current;
      persistPreferences({ ...current, [scope]: selection });
    },
    [persistPreferences, scope],
  );

  const saveCustomTheme = useCallback(
    (input: CustomThemeInput, existingId?: string): CustomThemeRecord | null => {
      const existingIds = customThemesRef.current.map((theme) => theme.id);
      const isUpdate = Boolean(existingId && existingIds.includes(existingId));
      if (!isUpdate && existingIds.length >= CUSTOM_THEME_LIMIT) return null;
      const existing = isUpdate ? customThemesRef.current.find((theme) => theme.id === existingId) : undefined;
      const record = buildCustomTheme(input, {
        id: isUpdate ? existingId : undefined,
        existingIds,
        createdAt: existing?.createdAt,
      });
      if (!record) return null;

      const next = isUpdate
        ? customThemesRef.current.map((theme) => (theme.id === existingId ? record : theme))
        : [...customThemesRef.current, record];
      persistCustomThemes(next);
      selectTheme({ kind: 'custom', id: record.id });
      return record;
    },
    [persistCustomThemes, selectTheme],
  );

  const duplicateTheme = useCallback(
    (themeId: string): CustomThemeRecord | null => {
      const source =
        customThemesRef.current.find((theme) => theme.id === themeId) || findPredefinedTheme(themeId);
      if (!source) return null;
      const existingIds = customThemesRef.current.map((theme) => theme.id);
      if (existingIds.length >= CUSTOM_THEME_LIMIT) return null;
      const baseName = `${source.name} Copy`.slice(0, 40);
      const record = buildCustomTheme(themeToCustomInput(source, baseName), { existingIds });
      if (!record) return null;
      persistCustomThemes([...customThemesRef.current, record]);
      return record;
    },
    [persistCustomThemes],
  );

  const deleteCustomTheme = useCallback(
    (themeId: string) => {
      persistCustomThemes(customThemesRef.current.filter((theme) => theme.id !== themeId));
      const current = preferencesRef.current;
      const fallback: ThemeSelection = { ...DEFAULT_THEME_SELECTION };
      const next: ThemePreferences = {
        workspace:
          current.workspace.kind === 'custom' && current.workspace.id === themeId
            ? fallback
            : current.workspace,
        admin:
          current.admin.kind === 'custom' && current.admin.id === themeId ? fallback : current.admin,
      };
      if (next.workspace !== current.workspace || next.admin !== current.admin) {
        persistPreferences(next);
      }
    },
    [persistCustomThemes, persistPreferences],
  );

  const restoreDefaultTheme = useCallback(() => {
    selectTheme({ ...DEFAULT_THEME_SELECTION });
  }, [selectTheme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      hydrated,
      scope,
      preferences,
      customThemes,
      activeTheme,
      predefinedThemes: PREDEFINED_THEMES,
      selectTheme,
      saveCustomTheme,
      duplicateTheme,
      deleteCustomTheme,
      restoreDefaultTheme,
    }),
    [
      hydrated,
      scope,
      preferences,
      customThemes,
      activeTheme,
      selectTheme,
      saveCustomTheme,
      duplicateTheme,
      deleteCustomTheme,
      restoreDefaultTheme,
    ],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}

export function activeThemeFallback(): ThemeDefinition {
  return initialTheme();
}

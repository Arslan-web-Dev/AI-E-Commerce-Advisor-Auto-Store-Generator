/**
 * Applies a resolved theme to the document root.
 * Predefined themes rely on generated CSS `[data-theme="<id>"]` blocks; custom
 * themes set inline CSS custom properties on `<html>`.
 */
import { PALETTE_VAR_NAMES, CHART_VAR_NAMES } from './types';
import type { ThemeDefinition, ThemePalette } from './types';

const allVarNames = [...Object.values(PALETTE_VAR_NAMES), ...CHART_VAR_NAMES];

export function paletteToCssVars(palette: ThemePalette): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [key, varName] of Object.entries(PALETTE_VAR_NAMES)) {
    vars[varName] = palette[key as keyof typeof PALETTE_VAR_NAMES];
  }
  palette.chart.forEach((color, index) => {
    vars[CHART_VAR_NAMES[index]] = color;
  });
  return vars;
}

export function clearInlineThemeVars(element: HTMLElement): void {
  for (const varName of allVarNames) {
    element.style.removeProperty(varName);
  }
}

export function applyThemeToElement(element: HTMLElement, theme: ThemeDefinition): void {
  element.dataset.theme = theme.id;
  element.dataset.themeMode = theme.mode;
  element.style.colorScheme = theme.mode;
  if (theme.id.startsWith('custom-')) {
    const vars = paletteToCssVars(theme.palette);
    for (const [name, value] of Object.entries(vars)) {
      element.style.setProperty(name, value);
    }
  } else {
    clearInlineThemeVars(element);
  }
}

export function applyThemeToDocument(theme: ThemeDefinition, scope?: string): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  applyThemeToElement(root, theme);
  if (scope) root.dataset.themeScope = scope;
}

/** Apply a palette only for live preview inside the custom theme builder. */
export function applyPreviewPalette(element: HTMLElement | null, palette: ThemePalette): void {
  if (!element) return;
  const vars = paletteToCssVars(palette);
  for (const [name, value] of Object.entries(vars)) {
    element.style.setProperty(name, value);
  }
}

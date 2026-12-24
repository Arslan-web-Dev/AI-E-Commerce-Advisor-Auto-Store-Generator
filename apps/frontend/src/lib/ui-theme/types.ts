/**
 * Global UI theme model.
 *
 * The platform ships a single semantic token architecture. Every theme
 * (predefined or custom) supplies a complete palette; components never branch
 * on theme identifiers. Tokens are emitted as CSS custom properties on the
 * document root and mapped into Tailwind utilities through `globals.css`.
 */

export type ThemeMode = 'light' | 'dark';

export type ThemeCategory = 'professional' | 'colorful' | 'premium';

export type ThemeFilter = 'all' | 'light' | 'dark' | ThemeCategory | 'custom';

export interface ThemePalette {
  background: string;
  foreground: string;
  card: string;
  cardForeground: string;
  popover: string;
  popoverForeground: string;
  primary: string;
  primaryForeground: string;
  secondary: string;
  secondaryForeground: string;
  accent: string;
  accentForeground: string;
  muted: string;
  mutedForeground: string;
  destructive: string;
  destructiveForeground: string;
  success: string;
  successForeground: string;
  warning: string;
  warningForeground: string;
  info: string;
  infoForeground: string;
  border: string;
  input: string;
  ring: string;
  surface: string;
  surfaceLowest: string;
  surfaceLow: string;
  surfaceHigh: string;
  surfaceHighest: string;
  sidebar: string;
  sidebarForeground: string;
  chart: [string, string, string, string, string];
}

export interface ThemeDefinition {
  id: string;
  name: string;
  description: string;
  mode: ThemeMode;
  categories: ThemeCategory[];
  palette: ThemePalette;
}

export interface CustomThemeInput {
  name: string;
  primary: string;
  secondary: string;
  accent: string;
  background: string;
  card: string;
  text: string;
  border: string;
}

export interface CustomThemeRecord extends ThemeDefinition {
  custom: true;
  createdAt: string;
  updatedAt: string;
  input: CustomThemeInput;
}

export interface ThemeSelection {
  kind: 'predefined' | 'custom';
  id: string;
}

export interface ThemePreferences {
  workspace: ThemeSelection;
  admin: ThemeSelection;
}

export type ThemeScope = 'workspace' | 'admin';

/** Ordered CSS custom property names for every non-chart palette token. */
export const PALETTE_VAR_NAMES: Record<Exclude<keyof ThemePalette, 'chart'>, string> = {
  background: '--background',
  foreground: '--foreground',
  card: '--card',
  cardForeground: '--card-foreground',
  popover: '--popover',
  popoverForeground: '--popover-foreground',
  primary: '--primary',
  primaryForeground: '--primary-foreground',
  secondary: '--secondary',
  secondaryForeground: '--secondary-foreground',
  accent: '--accent',
  accentForeground: '--accent-foreground',
  muted: '--muted',
  mutedForeground: '--muted-foreground',
  destructive: '--destructive',
  destructiveForeground: '--destructive-foreground',
  success: '--success',
  successForeground: '--success-foreground',
  warning: '--warning',
  warningForeground: '--warning-foreground',
  info: '--info',
  infoForeground: '--info-foreground',
  border: '--border',
  input: '--input',
  ring: '--ring',
  surface: '--surface',
  surfaceLowest: '--surface-lowest',
  surfaceLow: '--surface-low',
  surfaceHigh: '--surface-high',
  surfaceHighest: '--surface-highest',
  sidebar: '--sidebar',
  sidebarForeground: '--sidebar-foreground',
};

export const CHART_VAR_NAMES = ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5'] as const;

export const DEFAULT_THEME_ID = 'margalla-mist';

export const THEME_FILTERS: { id: ThemeFilter; label: string }[] = [
  { id: 'all', label: 'All Themes' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'professional', label: 'Professional' },
  { id: 'colorful', label: 'Colorful' },
  { id: 'premium', label: 'Premium' },
  { id: 'custom', label: 'Custom' },
];

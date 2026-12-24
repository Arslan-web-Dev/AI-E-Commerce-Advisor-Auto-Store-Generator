/**
 * 20 predefined application themes.
 *
 * Each theme is declared from a compact seed and expanded by `buildPalette`
 * into a complete semantic token palette. Keeping the palette complete and
 * mode-aware guarantees every component renders consistently across light and
 * dark themes without conditional class branches.
 */
import { contrastRatio, mixHex, pickReadableText } from './contrast';
import type { ThemeCategory, ThemeDefinition, ThemeMode, ThemePalette } from './types';

interface PaletteSeeds {
  mode: ThemeMode;
  background: string;
  card: string;
  foreground: string;
  muted: string;
  mutedForeground: string;
  primary: string;
  primaryForeground: string;
  secondary: string;
  secondaryForeground: string;
  accent: string;
  accentForeground: string;
  border: string;
  destructive: string;
  success: string;
  warning: string;
  info: string;
  chart: [string, string, string, string, string];
}

/** Safest readable foreground for status colours. */
function statusForeground(color: string): string {
  return contrastRatio(color, '#ffffff') >= contrastRatio(color, '#0b0f14') ? '#ffffff' : '#0b0f14';
}

export function buildPalette(seeds: PaletteSeeds): ThemePalette {
  const dark = seeds.mode === 'dark';
  const surfaceLowest = dark
    ? mixHex(seeds.background, '#000000', 0.32)
    : mixHex(seeds.background, seeds.foreground, 0.035);
  const surfaceLow = dark
    ? mixHex(seeds.background, seeds.card, 0.55)
    : mixHex(seeds.background, seeds.card, 0.55);
  const surfaceHigh = dark
    ? mixHex(seeds.card, seeds.foreground, 0.07)
    : mixHex(seeds.card, seeds.foreground, 0.045);
  const surfaceHighest = dark
    ? mixHex(seeds.card, seeds.foreground, 0.13)
    : mixHex(seeds.card, seeds.foreground, 0.09);

  return {
    background: seeds.background,
    foreground: seeds.foreground,
    card: seeds.card,
    cardForeground: seeds.foreground,
    popover: seeds.card,
    popoverForeground: seeds.foreground,
    primary: seeds.primary,
    primaryForeground: seeds.primaryForeground,
    secondary: seeds.secondary,
    secondaryForeground: seeds.secondaryForeground,
    accent: seeds.accent,
    accentForeground: seeds.accentForeground,
    muted: seeds.muted,
    mutedForeground: seeds.mutedForeground,
    destructive: seeds.destructive,
    destructiveForeground: statusForeground(seeds.destructive),
    success: seeds.success,
    successForeground: statusForeground(seeds.success),
    warning: seeds.warning,
    warningForeground: statusForeground(seeds.warning),
    info: seeds.info,
    infoForeground: statusForeground(seeds.info),
    border: seeds.border,
    input: seeds.border,
    ring: seeds.primary,
    surface: seeds.background,
    surfaceLowest,
    surfaceLow,
    surfaceHigh,
    surfaceHighest,
    sidebar: mixHex(seeds.card, seeds.background, dark ? 0.45 : 0.4),
    sidebarForeground: seeds.foreground,
    chart: seeds.chart,
  };
}

function theme(
  id: string,
  name: string,
  description: string,
  mode: ThemeMode,
  categories: ThemeCategory[],
  seeds: Omit<PaletteSeeds, 'mode'>,
): ThemeDefinition {
  return { id, name, description, mode, categories, palette: buildPalette({ mode, ...seeds }) };
}

const STATUS = {
  destructive: '#dc2626',
  success: '#059669',
  warning: '#d97706',
  info: '#0284c7',
} as const;

export const PREDEFINED_THEMES: ThemeDefinition[] = [
  theme(
    'margalla-mist',
    'Margalla Mist',
    'Teal and white clarity inspired by the Margalla hills.',
    'light',
    ['professional'],
    {
      background: '#f4faf8',
      card: '#ffffff',
      foreground: '#0c211e',
      muted: '#e6f1ee',
      mutedForeground: '#47625d',
      primary: '#0f766e',
      primaryForeground: '#ffffff',
      secondary: '#0e7490',
      secondaryForeground: '#ffffff',
      accent: '#0284c7',
      accentForeground: '#ffffff',
      border: '#cfe2dd',
      ...STATUS,
      chart: ['#0f766e', '#0284c7', '#d97706', '#7c3aed', '#e11d48'],
    },
  ),
  theme(
    'institutional-blue',
    'Institutional Blue',
    'Navy authority with crisp white surfaces for enterprise work.',
    'light',
    ['professional'],
    {
      background: '#f3f6fb',
      card: '#ffffff',
      foreground: '#0e1b33',
      muted: '#e6edf7',
      mutedForeground: '#445a7c',
      primary: '#1e3a8a',
      primaryForeground: '#ffffff',
      secondary: '#2563eb',
      secondaryForeground: '#ffffff',
      accent: '#d97706',
      accentForeground: '#ffffff',
      border: '#cfdbee',
      ...STATUS,
      chart: ['#1e3a8a', '#2563eb', '#0f766e', '#d97706', '#7c3aed'],
    },
  ),
  theme(
    'ivory-press',
    'Ivory Press',
    'Burgundy editorial accents on warm ivory paper tones.',
    'light',
    ['premium'],
    {
      background: '#faf5ec',
      card: '#fffdf8',
      foreground: '#2a181b',
      muted: '#f1e6d8',
      mutedForeground: '#6b564f',
      primary: '#7f1d3a',
      primaryForeground: '#fff7f2',
      secondary: '#a85568',
      secondaryForeground: '#ffffff',
      accent: '#a67c3d',
      accentForeground: '#fffdf5',
      border: '#e3d5c2',
      ...STATUS,
      chart: ['#7f1d3a', '#a67c3d', '#6d28d9', '#0f766e', '#b45309'],
    },
  ),
  theme(
    'sage-calm',
    'Sage Calm',
    'Muted sage greens paired with soft cream surfaces.',
    'light',
    ['professional'],
    {
      background: '#f6f5ee',
      card: '#fffef9',
      foreground: '#1f2b21',
      muted: '#e8ecdf',
      mutedForeground: '#57684f',
      primary: '#4a6b4d',
      primaryForeground: '#f6fbf4',
      secondary: '#7c9a78',
      secondaryForeground: '#10240f',
      accent: '#8a6438',
      accentForeground: '#fffaf2',
      border: '#d6ddc9',
      ...STATUS,
      chart: ['#4a6b4d', '#8a6438', '#3b82f6', '#d97706', '#7c3aed'],
    },
  ),
  theme(
    'indigo-night',
    'Indigo Night',
    'Deep indigo canvas lifted by lavender and periwinkle highlights.',
    'dark',
    ['colorful'],
    {
      background: '#0d0f24',
      card: '#161936',
      foreground: '#e8e6ff',
      muted: '#22254d',
      mutedForeground: '#a8a6d6',
      primary: '#818cf8',
      primaryForeground: '#0a0c22',
      secondary: '#a78bfa',
      secondaryForeground: '#14092e',
      accent: '#38bdf8',
      accentForeground: '#062033',
      border: '#2c3060',
      ...STATUS,
      chart: ['#818cf8', '#38bdf8', '#c084fc', '#34d399', '#fbbf24'],
    },
  ),
  theme(
    'graphite',
    'Graphite',
    'Charcoal surfaces with precise silver typography.',
    'dark',
    ['professional'],
    {
      background: '#111214',
      card: '#1a1c20',
      foreground: '#e7e9ee',
      muted: '#24272d',
      mutedForeground: '#9aa2ae',
      primary: '#cbd5e1',
      primaryForeground: '#14161a',
      secondary: '#94a3b8',
      secondaryForeground: '#101317',
      accent: '#e2e8f0',
      accentForeground: '#14161a',
      border: '#2f333b',
      ...STATUS,
      chart: ['#cbd5e1', '#94a3b8', '#6ee7b7', '#fbbf24', '#f472b6'],
    },
  ),
  theme(
    'royal-purple',
    'Royal Purple',
    'Saturated purple and soft lavender in a midnight setting.',
    'dark',
    ['colorful', 'premium'],
    {
      background: '#150e24',
      card: '#201634',
      foreground: '#f1eaff',
      muted: '#2c2045',
      mutedForeground: '#b8a8dc',
      primary: '#a855f7',
      primaryForeground: '#1b0a2f',
      secondary: '#c084fc',
      secondaryForeground: '#200b36',
      accent: '#f0abfc',
      accentForeground: '#2b0a33',
      border: '#392b54',
      ...STATUS,
      chart: ['#a855f7', '#f0abfc', '#818cf8', '#34d399', '#fbbf24'],
    },
  ),
  theme(
    'emerald-luxe',
    'Emerald Luxe',
    'Rich emerald depth finished with antique gold.',
    'dark',
    ['premium'],
    {
      background: '#061913',
      card: '#0c231b',
      foreground: '#e9f8f0',
      muted: '#123027',
      mutedForeground: '#94b7a7',
      primary: '#10b981',
      primaryForeground: '#04251b',
      secondary: '#34d399',
      secondaryForeground: '#052e21',
      accent: '#d4af37',
      accentForeground: '#201704',
      border: '#1c3e32',
      ...STATUS,
      chart: ['#10b981', '#d4af37', '#38bdf8', '#f59e0b', '#a78bfa'],
    },
  ),
  theme(
    'ocean-breeze',
    'Ocean Breeze',
    'Airy sky blue and cyan for fresh, energetic workspaces.',
    'light',
    ['colorful'],
    {
      background: '#eef8ff',
      card: '#ffffff',
      foreground: '#0b2a3e',
      muted: '#ddeffd',
      mutedForeground: '#40637c',
      primary: '#0369a1',
      primaryForeground: '#ffffff',
      secondary: '#0891b2',
      secondaryForeground: '#ffffff',
      accent: '#0ea5e9',
      accentForeground: '#ffffff',
      border: '#c4e0f3',
      ...STATUS,
      chart: ['#0369a1', '#0891b2', '#06b6d4', '#34d399', '#f59e0b'],
    },
  ),
  theme(
    'rose-blush',
    'Rose Blush',
    'Soft rose and pink with confident berry primaries.',
    'light',
    ['colorful'],
    {
      background: '#fff4f6',
      card: '#ffffff',
      foreground: '#39121e',
      muted: '#fce4ea',
      mutedForeground: '#7b4655',
      primary: '#be123c',
      primaryForeground: '#ffffff',
      secondary: '#db2777',
      secondaryForeground: '#ffffff',
      accent: '#f472b6',
      accentForeground: '#3b0a1e',
      border: '#f4cdd9',
      ...STATUS,
      chart: ['#be123c', '#db2777', '#f472b6', '#f59e0b', '#8b5cf6'],
    },
  ),
  theme(
    'sunset-glow',
    'Sunset Glow',
    'Warm orange and amber gradients for optimistic dashboards.',
    'light',
    ['colorful'],
    {
      background: '#fff7ef',
      card: '#ffffff',
      foreground: '#381b07',
      muted: '#ffecd9',
      mutedForeground: '#80563a',
      primary: '#c2410c',
      primaryForeground: '#ffffff',
      secondary: '#d97706',
      secondaryForeground: '#ffffff',
      accent: '#f59e0b',
      accentForeground: '#3a2002',
      border: '#f2d8bd',
      ...STATUS,
      chart: ['#c2410c', '#d97706', '#f59e0b', '#e11d48', '#0d9488'],
    },
  ),
  theme(
    'mint-fresh',
    'Mint Fresh',
    'Clean mint greens on bright white surfaces.',
    'light',
    ['colorful'],
    {
      background: '#f0fbf7',
      card: '#ffffff',
      foreground: '#0a281f',
      muted: '#dcf5eb',
      mutedForeground: '#40665a',
      primary: '#047857',
      primaryForeground: '#ffffff',
      secondary: '#0f766e',
      secondaryForeground: '#ffffff',
      accent: '#2dd4bf',
      accentForeground: '#04241f',
      border: '#c8e7dc',
      ...STATUS,
      chart: ['#047857', '#0f766e', '#2dd4bf', '#f59e0b', '#6366f1'],
    },
  ),
  theme(
    'champagne-gold',
    'Champagne Gold',
    'Refined gold tones over champagne and beige neutrals.',
    'light',
    ['premium'],
    {
      background: '#faf4e6',
      card: '#fffdf7',
      foreground: '#2e2512',
      muted: '#f0e4cb',
      mutedForeground: '#6d5f40',
      primary: '#8a6d1f',
      primaryForeground: '#fffdf5',
      secondary: '#a98b45',
      secondaryForeground: '#fffdf5',
      accent: '#b08d57',
      accentForeground: '#221803',
      border: '#e6d9bd',
      ...STATUS,
      chart: ['#8a6d1f', '#b08d57', '#0f766e', '#7c3aed', '#be123c'],
    },
  ),
  theme(
    'royal-burgundy',
    'Royal Burgundy',
    'Deep wine tones with warm cream contrast.',
    'dark',
    ['premium'],
    {
      background: '#190a0e',
      card: '#251015',
      foreground: '#f9ece9',
      muted: '#33191f',
      mutedForeground: '#c7a6a8',
      primary: '#be123c',
      primaryForeground: '#fff5f5',
      secondary: '#e11d48',
      secondaryForeground: '#fff5f5',
      accent: '#e6c79c',
      accentForeground: '#2a1a08',
      border: '#472128',
      ...STATUS,
      chart: ['#be123c', '#e6c79c', '#f472b6', '#34d399', '#60a5fa'],
    },
  ),
  theme(
    'slate-modern',
    'Slate Modern',
    'Balanced slate neutrals with a dependable blue primary.',
    'light',
    ['professional'],
    {
      background: '#f6f8fb',
      card: '#ffffff',
      foreground: '#0e1726',
      muted: '#e8eef5',
      mutedForeground: '#46566b',
      primary: '#1d4ed8',
      primaryForeground: '#ffffff',
      secondary: '#2563eb',
      secondaryForeground: '#ffffff',
      accent: '#0891b2',
      accentForeground: '#ffffff',
      border: '#d5e0ec',
      ...STATUS,
      chart: ['#1d4ed8', '#0891b2', '#475569', '#d97706', '#7c3aed'],
    },
  ),
  theme(
    'lavender-dream',
    'Lavender Dream',
    'Soft lavender washes with violet primary actions.',
    'light',
    ['colorful'],
    {
      background: '#f7f4ff',
      card: '#ffffff',
      foreground: '#23183c',
      muted: '#ece5fb',
      mutedForeground: '#615283',
      primary: '#6d28d9',
      primaryForeground: '#ffffff',
      secondary: '#8b5cf6',
      secondaryForeground: '#ffffff',
      accent: '#c4b5fd',
      accentForeground: '#241340',
      border: '#dcd0f2',
      ...STATUS,
      chart: ['#6d28d9', '#8b5cf6', '#c4b5fd', '#ec4899', '#38bdf8'],
    },
  ),
  theme(
    'midnight-ocean',
    'Midnight Ocean',
    'Midnight blue depths with luminous cyan accents.',
    'dark',
    ['professional', 'colorful'],
    {
      background: '#061225',
      card: '#0c1e37',
      foreground: '#e3f1ff',
      muted: '#112a49',
      mutedForeground: '#8fb2d0',
      primary: '#22d3ee',
      primaryForeground: '#04222d',
      secondary: '#38bdf8',
      secondaryForeground: '#041f30',
      accent: '#67e8f9',
      accentForeground: '#04222d',
      border: '#1b395d',
      ...STATUS,
      chart: ['#22d3ee', '#38bdf8', '#818cf8', '#34d399', '#fbbf24'],
    },
  ),
  theme(
    'forest-night',
    'Forest Night',
    'Deep forest greens with fresh mint highlights.',
    'dark',
    ['professional'],
    {
      background: '#08160f',
      card: '#0f221a',
      foreground: '#e8f6ee',
      muted: '#152e24',
      mutedForeground: '#92b6a2',
      primary: '#4ade80',
      primaryForeground: '#042a17',
      secondary: '#86efac',
      secondaryForeground: '#052e1b',
      accent: '#a7f3d0',
      accentForeground: '#05301f',
      border: '#204032',
      ...STATUS,
      chart: ['#4ade80', '#a7f3d0', '#38bdf8', '#fbbf24', '#c084fc'],
    },
  ),
  theme(
    'crimson-edge',
    'Crimson Edge',
    'Sharp charcoal with an unapologetic crimson edge.',
    'dark',
    ['colorful'],
    {
      background: '#0f0f11',
      card: '#18181c',
      foreground: '#efeff2',
      muted: '#232329',
      mutedForeground: '#a4a4ae',
      primary: '#e11d48',
      primaryForeground: '#ffffff',
      secondary: '#fb7185',
      secondaryForeground: '#2b0711',
      accent: '#f43f5e',
      accentForeground: '#ffffff',
      border: '#32323a',
      ...STATUS,
      chart: ['#e11d48', '#fb7185', '#f59e0b', '#38bdf8', '#a78bfa'],
    },
  ),
  theme(
    'obsidian-gold',
    'Obsidian Gold',
    'Obsidian black with luminous gold detailing.',
    'dark',
    ['premium'],
    {
      background: '#070707',
      card: '#111110',
      foreground: '#f6f1e7',
      muted: '#1b1a17',
      mutedForeground: '#a69e8e',
      primary: '#d4af37',
      primaryForeground: '#1b1404',
      secondary: '#e6c36a',
      secondaryForeground: '#1f1704',
      accent: '#f0d68a',
      accentForeground: '#211804',
      border: '#2d2920',
      ...STATUS,
      chart: ['#d4af37', '#e6c36a', '#f0d68a', '#a3a3a3', '#c084fc'],
    },
  ),
];

export const PREDEFINED_THEME_MAP: Record<string, ThemeDefinition> = Object.fromEntries(
  PREDEFINED_THEMES.map((t) => [t.id, t]),
);

export function findPredefinedTheme(id: string | null | undefined): ThemeDefinition | undefined {
  if (!id) return undefined;
  return PREDEFINED_THEME_MAP[id];
}

/** Ensure a readable foreground is used for arbitrary primary colours. */
export function safePrimaryForeground(primary: string, preferred?: string): string {
  if (preferred && contrastRatio(primary, preferred) >= 4.5) return preferred;
  return pickReadableText(primary);
}

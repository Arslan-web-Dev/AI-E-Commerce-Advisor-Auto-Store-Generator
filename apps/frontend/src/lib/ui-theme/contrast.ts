/**
 * WCAG colour helpers for theme generation and custom theme validation.
 * Pure functions with no DOM dependency so they run on server and client.
 */

const HEX6 = /^#[0-9a-fA-F]{6}$/;
const HEX3 = /^#[0-9a-fA-F]{3}$/;

export function isValidHex(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return HEX6.test(trimmed) || HEX3.test(trimmed);
}

/** Normalise a valid hex colour to lowercase `#rrggbb`. Returns null when invalid. */
export function normalizeHex(value: unknown): string | null {
  if (!isValidHex(value)) return null;
  let hex = value.trim().toLowerCase();
  if (HEX3.test(hex)) {
    hex = `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
  }
  return hex;
}

export function hexToRgb(hex: string): [number, number, number] {
  const normalized = normalizeHex(hex) || '#000000';
  return [
    parseInt(normalized.slice(1, 3), 16),
    parseInt(normalized.slice(3, 5), 16),
    parseInt(normalized.slice(5, 7), 16),
  ];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const channel = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

/** Linear blend between two hex colours. `weight` is the amount of `b` (0..1). */
export function mixHex(a: string, b: string, weight: number): string {
  const t = Math.max(0, Math.min(1, weight));
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two hex colours (1..21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

const LIGHT_TEXT = '#ffffff';
const DARK_TEXT = '#0b0f14';

/** Pick a readable foreground for the given background colour. */
export function pickReadableText(background: string): string {
  const lightContrast = contrastRatio(background, LIGHT_TEXT);
  const darkContrast = contrastRatio(background, DARK_TEXT);
  return lightContrast >= darkContrast ? LIGHT_TEXT : DARK_TEXT;
}

export function isDarkHex(hex: string): boolean {
  return relativeLuminance(hex) < 0.22;
}

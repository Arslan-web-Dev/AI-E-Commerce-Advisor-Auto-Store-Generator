/**
 * Google Analytics 4 measurement IDs are interpolated into an inline script,
 * so only the documented identifier shape is accepted. Anything else is
 * treated as "analytics not configured" rather than injected into the page.
 */
const GA4_MEASUREMENT_ID_PATTERN = /^G-[A-Z0-9]{4,20}$/i;

export function normalizeGaMeasurementId(value: string | null | undefined): string | null {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) return null;
  return GA4_MEASUREMENT_ID_PATTERN.test(trimmed) ? trimmed.toUpperCase() : null;
}

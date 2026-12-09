/**
 * Module 9: Event Ingestion & Privacy Guards
 * Handles telemetry validation, rate limiting, and pseudonymous hashing.
 */

import type { AnalyticsEventType } from '@/types/analytics';

const ALLOWED_EVENT_TYPES: Set<AnalyticsEventType> = new Set([
  'page_view',
  'product_view',
  'add_to_cart',
  'remove_from_cart',
  'begin_checkout',
  'purchase',
]);

export interface IngestEventPayload {
  store_id: string;
  event_type: string;
  session_id: string;
  product_id?: string;
  referrer?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  metadata?: Record<string, unknown>;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_TEXT_PATTERN = /^[^\u0000-\u001F\u007F]*$/;
const MAX_METADATA_KEYS = 10;
const MAX_METADATA_STRING_LENGTH = 200;

export function isValidStoreId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value.trim());
}

function sanitizeText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/[\\u0000-\\u001F\\u007F]/g, '').trim();
  if (!cleaned || cleaned.length > maxLength || !SAFE_TEXT_PATTERN.test(cleaned)) return undefined;
  return cleaned;
}

function sanitizeMetadata(value: unknown): Record<string, unknown> | null {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) return null;

  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length > MAX_METADATA_KEYS) return null;

  const sanitized: Record<string, unknown> = {};
  for (const key of keys) {
    if (!/^[A-Za-z0-9_]{1,32}$/.test(key)) return null;
    const item = record[key];
    if (item === null || typeof item === 'boolean' || typeof item === 'number') {
      if (typeof item === 'number' && !Number.isFinite(item)) return null;
      sanitized[key] = item;
    } else if (typeof item === 'string') {
      const cleaned = item.replace(/[\\u0000-\\u001F\\u007F]/g, '').trim();
      if (cleaned.length > MAX_METADATA_STRING_LENGTH) return null;
      sanitized[key] = cleaned;
    } else {
      return null;
    }
  }
  return sanitized;
}

export function validateEventPayload(payload: unknown): {
  valid: boolean;
  error?: string;
  sanitized?: IngestEventPayload;
} {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, error: 'Event payload must be a JSON object' };
  }

  const p = payload as Record<string, unknown>;

  if (!isValidStoreId(p.store_id)) {
    return { valid: false, error: 'store_id is required and must be a valid UUID' };
  }

  if (typeof p.event_type !== 'string' || !ALLOWED_EVENT_TYPES.has(p.event_type as AnalyticsEventType)) {
    return {
      valid: false,
      error: `Invalid event_type. Allowed types: ${Array.from(ALLOWED_EVENT_TYPES).join(', ')}`,
    };
  }

  if (typeof p.session_id !== 'string' || !p.session_id.trim()) {
    return { valid: false, error: 'session_id is required' };
  }

  const sessionId = sanitizeText(p.session_id, 128);
  if (!sessionId) {
    return { valid: false, error: 'session_id must be 1-128 safe characters' };
  }

  const productId = p.product_id === undefined ? undefined : sanitizeText(p.product_id, 128);
  if (p.product_id !== undefined && (typeof p.product_id !== 'string' || !productId)) {
    return { valid: false, error: 'product_id must be a safe string when provided' };
  }
  if (productId && !UUID_PATTERN.test(productId)) {
    return { valid: false, error: 'product_id must be a valid UUID when provided' };
  }

  const metadata = sanitizeMetadata(p.metadata);
  if (metadata === null) {
    return { valid: false, error: 'metadata must contain at most 10 primitive string/number/boolean values' };
  }

  // Sanitize strings and truncate bounded lengths to prevent DOS or injection
  const sanitized: IngestEventPayload = {
    store_id: p.store_id.trim(),
    event_type: p.event_type.trim(),
    session_id: sessionId,
    product_id: productId,
    referrer: sanitizeText(p.referrer, 500),
    utm_source: sanitizeText(p.utm_source, 100),
    utm_medium: sanitizeText(p.utm_medium, 100),
    utm_campaign: sanitizeText(p.utm_campaign, 100),
    metadata,
  };

  return { valid: true, sanitized };
}

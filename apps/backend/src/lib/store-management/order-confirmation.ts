/** Narrow DTO and verification helpers for guest order confirmation. */

export const ORDER_NUMBER_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

export interface VerifiedOrder {
  id: string;
  order_number: string;
  status: string;
  payment_status: string;
  fulfillment_status: string;
  created_at: string;
  estimated_total_pkr: number;
  customer_name: string;
}

export type ConfirmationState =
  | { kind: 'missing_order' }
  | { kind: 'awaiting_phone' }
  | { kind: 'loading' }
  | { kind: 'verified'; order: VerifiedOrder }
  | { kind: 'not_found' }
  | { kind: 'error' };

export function normalizeOrderNumber(raw: string | null | undefined): string | null {
  const value = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return ORDER_NUMBER_PATTERN.test(value) ? value : null;
}

export function buildOrderLookupUrl(slug: string, orderNumber: string, phone: string): string {
  const params = new URLSearchParams({ phone: phone.trim() });
  return `/api/storefront/${encodeURIComponent(slug)}/orders/${encodeURIComponent(orderNumber)}?${params.toString()}`;
}

/** Whitelist the narrow RPC projection so extra columns can never reach the UI. */
export function sanitizeOrderLookupRow(value: unknown): VerifiedOrder | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (
    typeof row.id !== 'string' ||
    typeof row.order_number !== 'string' ||
    typeof row.status !== 'string' ||
    typeof row.payment_status !== 'string' ||
    typeof row.fulfillment_status !== 'string' ||
    typeof row.created_at !== 'string' ||
    !Number.isFinite(Number(row.estimated_total_pkr)) ||
    typeof row.customer_name !== 'string'
  ) {
    return null;
  }

  return {
    id: row.id,
    order_number: row.order_number,
    status: row.status,
    payment_status: row.payment_status,
    fulfillment_status: row.fulfillment_status,
    created_at: row.created_at,
    estimated_total_pkr: Number(row.estimated_total_pkr),
    customer_name: row.customer_name,
  };
}

export function parseOrderLookupPayload(payload: unknown): VerifiedOrder | null {
  if (!payload || typeof payload !== 'object') return null;
  const candidate = payload as Record<string, unknown>;
  const raw = Array.isArray(candidate.order) ? candidate.order[0] : candidate.order;
  return sanitizeOrderLookupRow(raw);
}

/** A failed or unverified lookup never produces a success view. */
export function confirmationState(
  orderNumber: string | null,
  phone: string,
  lookup: { ok: true; order: VerifiedOrder } | { ok: false; status: number }
): ConfirmationState {
  if (!orderNumber) return { kind: 'missing_order' };
  if (!phone.trim()) return { kind: 'awaiting_phone' };
  if (lookup.ok) return { kind: 'verified', order: lookup.order };
  if (lookup.status === 404) return { kind: 'not_found' };
  return { kind: 'error' };
}

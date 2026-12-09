/** Testable route handler for guest COD order creation. */

import { NextRequest, NextResponse } from 'next/server';
import {
  createIdempotencyKey,
  placeGuestOrder,
  validateGuestCheckout,
} from './guest-checkout';
import { isValidStoreSlug } from './tenant';

export type GuestSupabaseClient = Parameters<typeof placeGuestOrder>[0];

export interface GuestOrderRouteDeps {
  createClient: () => Promise<GuestSupabaseClient>;
  placeOrder?: typeof placeGuestOrder;
  createKey?: typeof createIdempotencyKey;
}

/**
 * Guest COD checkout. Prices, availability, order/line-item writes and stock
 * consistency are enforced by the `place_store_order` security-definer RPC.
 * No client price or status is accepted. Repeating the same idempotency key
 * returns the original order instead of creating a duplicate.
 */
export async function handleGuestOrderPost(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
  deps: GuestOrderRouteDeps
) {
  const { slug } = await params;
  if (!isValidStoreSlug(slug)) {
    return NextResponse.json({ error: 'Store not found' }, { status: 404 });
  }

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const parsed = validateGuestCheckout(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });

  const createKey = deps.createKey ?? createIdempotencyKey;
  const idempotencyKey = createKey(req.headers.get('idempotency-key') ?? body?.idempotency_key);
  const supabase = await deps.createClient();
  const placeOrder = deps.placeOrder ?? placeGuestOrder;
  const outcome = await placeOrder(supabase, slug, parsed.value, idempotencyKey);
  if (!outcome.ok) return NextResponse.json({ error: outcome.error }, { status: outcome.status });

  return NextResponse.json(outcome.result, { status: 201 });
}

/** Testable route handler for narrow guest order lookup. */

import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { GUEST_PHONE_PATTERN } from './guest-checkout';
import {
  normalizeOrderNumber,
  sanitizeOrderLookupRow,
} from './order-confirmation';
import { isValidStoreSlug } from './tenant';

export type GuestOrderLookupClient = SupabaseClient;

export interface GuestOrderLookupRouteDeps {
  createClient: () => Promise<GuestOrderLookupClient>;
}

/** Order number + phone only, published store only, narrow response projection. */
export async function handleGuestOrderLookup(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string; orderNumber: string }> },
  deps: GuestOrderLookupRouteDeps
) {
  const { slug, orderNumber: rawOrderNumber } = await params;
  if (!isValidStoreSlug(slug)) return NextResponse.json({ error: 'Store not found' }, { status: 404 });

  const phone = new URL(req.url).searchParams.get('phone')?.trim() ?? '';
  const normalized = normalizeOrderNumber(rawOrderNumber);
  if (!normalized || !GUEST_PHONE_PATTERN.test(phone)) {
    return NextResponse.json({ error: 'Order number and phone are required.' }, { status: 400 });
  }

  const supabase = await deps.createClient();
  const { data, error } = await supabase.rpc('lookup_store_order', {
    p_store_slug: slug,
    p_order_number: normalized,
    p_phone: phone,
  });

  if (error) return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
  const raw = Array.isArray(data) ? data[0] : data;
  const order = sanitizeOrderLookupRow(raw);
  if (!order) return NextResponse.json({ error: 'Order not found.' }, { status: 404 });
  return NextResponse.json({ order });
}

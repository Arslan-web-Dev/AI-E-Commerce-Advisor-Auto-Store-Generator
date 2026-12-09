/** Testable route handler for authenticated merchant sandbox orders. */

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import type { createClient } from '@/lib/supabase/server';
import {
  priceMerchantItems,
  validateMerchantOrderPayload,
  type MerchantProductRow,
} from './merchant-orders';

export type MerchantSupabaseClient = Awaited<ReturnType<typeof createClient>>;

export interface MerchantOrderRouteDeps {
  createClient: () => Promise<MerchantSupabaseClient>;
}

interface RouteContext {
  params: Promise<{ id: string }>;
}

function serverError(message = 'Order storage is unavailable.') {
  return NextResponse.json({ error: message }, { status: 500 });
}

async function rollbackOrder(supabase: MerchantSupabaseClient, orderId: string) {
  await supabase.from('orders').delete().eq('id', orderId);
}

/**
 * Item metadata and prices are always read from this store's products table;
 * client-supplied price/name/SKU values are ignored. This is deliberately
 * separate from the guest `place_store_order` RPC because sandbox orders may be
 * created for draft stores and may carry a merchant-approved shipping fee.
 */
export async function handleMerchantOrderPost(
  request: Request,
  context: RouteContext,
  deps: MerchantOrderRouteDeps
) {
  const { id: storeId } = await context.params;
  const supabase = await deps.createClient();

  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();

  if (authErr || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data: store, error: storeError } = await supabase
    .from('stores')
    .select('id, owner_id')
    .eq('id', storeId)
    .single();
  if (storeError || !store) return NextResponse.json({ error: 'Store not found' }, { status: 404 });

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single();
  if (profileError) return serverError();
  if (store.owner_id !== user.id && profile?.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const parsed = validateMerchantOrderPayload(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  const input = parsed.value;

  const products: MerchantProductRow[] = [];
  for (const item of input.items) {
    const productId = String(item.product_id);
    const { data: product, error: productError } = await supabase
      .from('products')
      .select('id, store_id, name, sku, price_pkr, stock, is_active, is_archived')
      .eq('id', productId)
      .eq('store_id', storeId)
      .maybeSingle();

    if (productError) return serverError();
    if (!product) {
      return NextResponse.json(
        { error: 'An item does not belong to this store or is unavailable.' },
        { status: 403 }
      );
    }
    products.push(product as unknown as MerchantProductRow);
  }

  const priced = priceMerchantItems(input.items, products, storeId);
  if (!priced.ok) return NextResponse.json({ error: priced.error }, { status: priced.status });

  const shippingFee = input.shipping_fee_pkr;
  const grandTotal = priced.value.subtotal_pkr + shippingFee;
  const orderNumber = `ORD-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID()
    .replace(/-/g, '')
    .slice(0, 10)
    .toUpperCase()}`;
  const nowIso = new Date().toISOString();

  const initialHistory = [
    {
      status: 'pending',
      changed_at: nowIso,
      actor: user.email || 'Merchant',
      notes: input.notes || 'Sample order placed',
    },
  ];

  const { data: order, error: orderErr } = await supabase
    .from('orders')
    .insert({
      store_id: storeId,
      order_number: orderNumber,
      customer_name: input.customer_name,
      customer_phone: input.customer_phone,
      customer_email: input.customer_email,
      shipping_address: input.shipping_address,
      city: input.city,
      payment_method: input.payment_method,
      payment_status: 'pending',
      fulfillment_status: 'unfulfilled',
      subtotal_pkr: priced.value.subtotal_pkr,
      shipping_fee_pkr: shippingFee,
      tax_pkr: 0,
      total_pkr: grandTotal,
      status: 'pending',
      status_history: initialHistory,
      notes: input.notes,
    })
    .select()
    .single();

  if (orderErr || !order) return serverError();

  const itemsToInsert = priced.value.items.map((item) => ({ order_id: order.id, ...item }));
  const { error: itemsErr } = await supabase.from('order_items').insert(itemsToInsert);
  if (itemsErr) {
    await rollbackOrder(supabase, order.id);
    return serverError();
  }

  const { data: existingCustomer, error: customerLookupError } = await supabase
    .from('customers')
    .select('id, total_orders, total_spend_pkr')
    .eq('store_id', storeId)
    .eq('phone', input.customer_phone)
    .maybeSingle();

  if (customerLookupError) {
    await rollbackOrder(supabase, order.id);
    return serverError();
  }

  if (existingCustomer) {
    const { error: customerUpdateError } = await supabase
      .from('customers')
      .update({
        full_name: input.customer_name,
        email: input.customer_email,
        city: input.city,
        address: input.shipping_address,
        total_orders: existingCustomer.total_orders + 1,
        total_spend_pkr: existingCustomer.total_spend_pkr + grandTotal,
        last_order_at: nowIso,
      })
      .eq('id', existingCustomer.id);
    if (customerUpdateError) {
      await rollbackOrder(supabase, order.id);
      return serverError();
    }
  } else {
    const { error: customerInsertError } = await supabase.from('customers').insert({
      store_id: storeId,
      full_name: input.customer_name,
      phone: input.customer_phone,
      email: input.customer_email,
      city: input.city,
      address: input.shipping_address,
      total_orders: 1,
      total_spend_pkr: grandTotal,
      last_order_at: nowIso,
    });
    if (customerInsertError) {
      await rollbackOrder(supabase, order.id);
      return serverError();
    }
  }

  return NextResponse.json({ order, order_number: orderNumber }, { status: 201 });
}

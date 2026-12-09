import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { handleMerchantOrderPost } from '@/lib/store-management/merchant-order-route';
import type { OrderStatus } from '@/types/store-management';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  const { id: storeId } = await context.params;
  const supabase = await createClient();

  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();

  if (authErr || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data: store } = await supabase.from('stores').select('id, owner_id').eq('id', storeId).single();
  if (!store) return NextResponse.json({ error: 'Store not found' }, { status: 404 });

  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single();
  if (store.owner_id !== user.id && profile?.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const url = new URL(request.url);
  const status = url.searchParams.get('status') as OrderStatus | null;
  const search = url.searchParams.get('search')?.toLowerCase() || '';

  let query = supabase.from('orders').select('*, items:order_items(*)').eq('store_id', storeId);

  if (status) {
    query = query.eq('status', status);
  }

  const { data: orders, error: ordersErr } = await query.order('created_at', { ascending: false });

  if (ordersErr) return NextResponse.json({ error: 'Order storage is unavailable.' }, { status: 500 });

  let filtered = orders || [];
  if (search) {
    filtered = filtered.filter(
      (o) =>
        o.order_number.toLowerCase().includes(search) ||
        o.customer_name.toLowerCase().includes(search) ||
        o.customer_phone.includes(search) ||
        (o.customer_email && o.customer_email.toLowerCase().includes(search))
    );
  }

  return NextResponse.json({ orders: filtered, count: filtered.length });
}

export async function POST(request: Request, context: RouteContext) {
  return handleMerchantOrderPost(request, context, { createClient });
}

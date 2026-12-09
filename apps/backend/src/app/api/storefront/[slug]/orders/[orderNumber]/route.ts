import { NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { handleGuestOrderLookup } from '@/lib/store-management/guest-order-lookup-route';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string; orderNumber: string }> }
) {
  return handleGuestOrderLookup(req, context, { createClient });
}

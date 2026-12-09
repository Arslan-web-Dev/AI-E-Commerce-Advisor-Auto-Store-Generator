import { NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { handleGuestOrderPost } from '@/lib/store-management/guest-order-route';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, context: { params: Promise<{ slug: string }> }) {
  return handleGuestOrderPost(req, context, { createClient });
}

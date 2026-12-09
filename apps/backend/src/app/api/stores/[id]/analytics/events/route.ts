import { handleAnalyticsEventPost } from '@/lib/analytics/events-route';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  return handleAnalyticsEventPost(request, context);
}

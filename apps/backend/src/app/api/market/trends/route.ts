import { handleMarketTrendsGet } from '@/lib/market/trends-route';

export async function GET(request: Request) {
  return handleMarketTrendsGet(request);
}

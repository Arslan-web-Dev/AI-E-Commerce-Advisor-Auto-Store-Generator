import { generateProductDescription } from '@/lib/store-management/product-description';

export async function POST(request: Request, context: { params: Promise<{ id: string; productId: string }> }) {
  return generateProductDescription(request, context);
}

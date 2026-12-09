import { handleAdminSyncPost } from '@/lib/store-management/admin-sync';

export async function POST(request: Request) {
  return handleAdminSyncPost(request);
}

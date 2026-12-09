import { headers } from 'next/headers';
import type { MetadataRoute } from 'next';
import { createClient } from '@/lib/supabase/server';
import { getPublicStore, type PublicStore } from '@/lib/store-management/public-store';
import { buildStorePath } from '@/lib/store-management/tenant';
import { tenantConfigFromEnv, type TenantConfig } from '@/lib/store-management/tenant';

export const dynamic = 'force-dynamic';

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;
type SitemapStore = Pick<PublicStore, 'status' | 'baseUrl'>;

export interface SitemapProductRow {
  id: string;
  updated_at?: string | null;
  // The query filters these columns; they are optional here so already-filtered
  // rows can still be validated defensively by the URL builder.
  is_active?: boolean | null;
  is_archived?: boolean | null;
}

// The schema has no product `status` or `published` column. Public visibility
// is represented by is_active = true and is_archived = false.
export const SITEMAP_PRODUCT_COLUMNS = 'id, updated_at';
export const MAX_SITEMAP_PRODUCTS = 1000;

export async function getSitemapProducts(
  client: SupabaseClient,
  storeId: string,
): Promise<SitemapProductRow[]> {
  const { data, error } = await client
    .from('products')
    .select(SITEMAP_PRODUCT_COLUMNS)
    .eq('store_id', storeId)
    .eq('is_active', true)
    .eq('is_archived', false)
    .order('created_at', { ascending: false })
    .limit(MAX_SITEMAP_PRODUCTS);

  if (error || !data) return [];
  return (data as unknown as SitemapProductRow[]).filter(
    (product) => product && typeof product.id === 'string' && Boolean(product.id),
  );
}

export function buildStorefrontSitemap(
  store: SitemapStore | null,
  products: readonly SitemapProductRow[] = [],
): MetadataRoute.Sitemap {
  if (!store || store.status !== 'published') return [];

  const now = new Date().toISOString();
  const routes: MetadataRoute.Sitemap = [];
  const seen = new Set<string>();
  const add = (entry: MetadataRoute.Sitemap[number]) => {
    if (seen.has(entry.url)) return;
    seen.add(entry.url);
    routes.push(entry);
  };

  add({ url: store.baseUrl, lastModified: now, changeFrequency: 'daily', priority: 1 });
  add({ url: buildStorePath(store.baseUrl, 'catalogue'), lastModified: now, changeFrequency: 'daily', priority: 0.9 });
  add({ url: buildStorePath(store.baseUrl, 'about'), lastModified: now, changeFrequency: 'monthly', priority: 0.5 });
  add({ url: buildStorePath(store.baseUrl, 'contact'), lastModified: now, changeFrequency: 'monthly', priority: 0.5 });

  for (const product of products) {
    if (!product || typeof product.id !== 'string' || !product.id) continue;
    if (product.is_active === false || product.is_archived === true) continue;
    add({
      url: buildStorePath(store.baseUrl, `products/${product.id}`),
      lastModified: product.updated_at || now,
      changeFrequency: 'weekly',
      priority: 0.8,
    });
  }
  return routes;
}

export async function getStorefrontSitemap(
  { slug, host }: { slug: string; host?: string | null },
  deps: { client?: SupabaseClient; config?: TenantConfig } = {},
): Promise<MetadataRoute.Sitemap> {
  const config = deps.config ?? tenantConfigFromEnv();
  const store = await getPublicStore(slug, { host, config, client: deps.client });
  if (!store) return [];

  const client = deps.client ?? await createClient();
  const products = await getSitemapProducts(client, store.id);
  return buildStorefrontSitemap(store, products);
}

export default async function sitemap({ params }: { params: Promise<{ slug: string }> }): Promise<MetadataRoute.Sitemap> {
  const { slug } = await params;
  const headerList = await headers();
  const host = headerList.get('x-forwarded-host') || headerList.get('host');
  return getStorefrontSitemap({ slug, host });
}

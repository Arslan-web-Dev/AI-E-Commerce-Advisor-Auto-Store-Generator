import { headers } from 'next/headers';
import type { MetadataRoute } from 'next';
import type { createClient } from '@/lib/supabase/server';
import { getPublicStore, type PublicStore } from '@/lib/store-management/public-store';
import { buildRobotsDocument } from '@/lib/store-management/seo';
import { tenantConfigFromEnv, type TenantConfig } from '@/lib/store-management/tenant';

export const dynamic = 'force-dynamic';

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;
type RobotsStore = Pick<PublicStore, 'slug' | 'status' | 'baseUrl' | 'verifiedHost'>;

const DISALLOW_ALL: MetadataRoute.Robots = {
  rules: [{ userAgent: '*', disallow: '/' }],
};

export function buildStorefrontRobots(
  slug: string,
  store: RobotsStore | null,
  config: TenantConfig = tenantConfigFromEnv(),
): MetadataRoute.Robots {
  if (!store || store.status !== 'published' || store.slug !== slug) return DISALLOW_ALL;

  // store.baseUrl was derived from verified server-side state. Passing it
  // directly prevents an arbitrary request Host header from becoming canonical.
  const document = buildRobotsDocument({
    slug,
    baseUrl: store.baseUrl,
    host: store.verifiedHost,
    verifiedCustomHost: store.verifiedHost,
    config,
  });
  return { rules: document.rules, sitemap: document.sitemap };
}

export async function getStorefrontRobots(
  { slug, host }: { slug: string; host?: string | null },
  deps: { client?: SupabaseClient; config?: TenantConfig } = {},
): Promise<MetadataRoute.Robots> {
  const config = deps.config ?? tenantConfigFromEnv();
  const store = await getPublicStore(slug, { host, config, client: deps.client });
  return buildStorefrontRobots(slug, store, config);
}

export default async function robots({ params }: { params: Promise<{ slug: string }> }): Promise<MetadataRoute.Robots> {
  const { slug } = await params;
  const headerList = await headers();
  const host = headerList.get('x-forwarded-host') || headerList.get('host');
  return getStorefrontRobots({ slug, host });
}

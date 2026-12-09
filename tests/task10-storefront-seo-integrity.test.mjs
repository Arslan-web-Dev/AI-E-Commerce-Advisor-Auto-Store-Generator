/**
 * Task 10 — storefront SEO and public data integrity.
 *
 * Run: node --test tests/task10-storefront-seo-integrity.test.mjs
 *
 * Real TypeScript helpers and route handlers are exercised with injected fake
 * clients. No live Supabase, DNS, custom domain or production request is used.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import './helpers/ts-loader.mjs';

const {
  SEO_LIMITS,
  buildCanonicalUrl,
  buildGeneratedSeoTitle,
  buildRobotsDocument,
  validateSeoDescription,
  validateSeoMetadata,
  validateSeoTitle,
} = await import('../apps/backend/src/lib/store-management/seo.ts');
const { getPublicStore } = await import('../apps/backend/src/lib/store-management/public-store.ts');
const {
  buildStorefrontRobots,
  getStorefrontRobots,
} = await import('../apps/frontend/src/app/[slug]/robots.ts');
const {
  MAX_SITEMAP_PRODUCTS,
  SITEMAP_PRODUCT_COLUMNS,
  buildStorefrontSitemap,
  getSitemapProducts,
  getStorefrontSitemap,
} = await import('../apps/frontend/src/app/[slug]/sitemap.ts');
const { generateProductDescription } =
  await import('../apps/backend/src/lib/store-management/product-description.ts');

const CONFIG = {
  appUrl: 'https://app.example.com',
  rootDomain: 'stores.example.com',
  additionalAppHosts: [],
};
const STORE_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_ID = '22222222-2222-4222-8222-222222222222';
const PRODUCT_ID = '33333333-3333-4333-8333-333333333333';

function storeRow(overrides = {}) {
  return {
    id: STORE_ID,
    slug: 'boutique',
    status: 'published',
    is_banned: false,
    name: 'Boutique',
    theme_config: {},
    seo_config: {},
    custom_domain: null,
    domain_status: 'not_configured',
    project_id: PROJECT_ID,
    projects: {
      title: 'Boutique Project',
      product_description: 'Handmade goods delivered across Punjab',
    },
    ...overrides,
  };
}

function createStoreQuery(row, calls, table = 'stores') {
  const entry = { table, selects: [], filters: [], mode: null };
  calls.push(entry);
  const query = {
    select(columns) {
      entry.selects.push(columns);
      return query;
    },
    eq(column, value) {
      entry.filters.push({ column, value });
      return query;
    },
    maybeSingle: async () => {
      entry.mode = 'maybeSingle';
      const matches = entry.filters.every(({ column, value }) => row?.[column] === value);
      return { data: matches ? row : null, error: null };
    },
    single: async () => {
      entry.mode = 'single';
      const matches = entry.filters.every(({ column, value }) => row?.[column] === value);
      return { data: matches ? row : null, error: null };
    },
  };
  return query;
}

function createProductsQuery(products, calls) {
  const entry = { table: 'products', selects: [], filters: [], orders: [], limits: [] };
  calls.push(entry);
  const query = {
    select(columns) {
      entry.selects.push(columns);
      return query;
    },
    eq(column, value) {
      entry.filters.push({ column, value });
      return query;
    },
    order(column, options) {
      entry.orders.push({ column, options });
      return query;
    },
    limit(value) {
      entry.limits.push(value);
      return query;
    },
    then(resolve, reject) {
      return Promise.resolve({ data: products, error: null }).then(resolve, reject);
    },
  };
  return query;
}

function createPublicClient(row, products = []) {
  const calls = [];
  const client = {
    from(table) {
      return table === 'products'
        ? createProductsQuery(products, calls)
        : createStoreQuery(row, calls, table);
    },
  };
  return { client, calls };
}

function createDescriptionClient(options = {}) {
  const calls = [];
  const user = options.user === undefined ? { id: 'user-1' } : options.user;
  const store = options.store === undefined
    ? { id: STORE_ID, owner_id: 'user-1' }
    : options.store;
  const profile = options.profile === undefined ? { role: 'owner' } : options.profile;
  const product = options.product === undefined
    ? { id: PRODUCT_ID, store_id: STORE_ID, name: 'Cotton Shirt', category: 'Apparel', description: 'Soft cotton shirt.' }
    : options.product;

  const client = {
    auth: {
      getUser: async () => ({ data: { user }, error: options.authError ?? null }),
    },
    from(table) {
      const row = table === 'stores' ? store : table === 'profiles' ? profile : product;
      return createStoreQuery(row, calls, table);
    },
  };
  return { client, calls };
}

function descriptionRequest(body = {}) {
  return new Request('https://app.example.com/api/description', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const descriptionContext = {
  params: Promise.resolve({ id: STORE_ID, productId: PRODUCT_ID }),
};

function generated(content, overrides = {}) {
  return { content, provider: 'test-provider', fallback: false, ...overrides };
}

function hasFilter(calls, table, column, value) {
  return calls.some((entry) => entry.table === table
    && entry.filters.some((filter) => filter.column === column && filter.value === value));
}

// ---------------------------------------------------------------------------
// Public store data
// ---------------------------------------------------------------------------

test('public store selects the canonical project field and no private fields', async () => {
  const { client, calls } = createPublicClient(storeRow());
  const store = await getPublicStore('boutique', { host: null, config: CONFIG, client });

  assert.ok(store, 'public storefront must still load');
  assert.equal(store.description, 'Handmade goods delivered across Punjab');
  assert.equal(store.baseUrl, 'https://boutique.stores.example.com');
  assert.equal(calls[0].selects[0].includes('projects(title, product_description)'), true);
  assert.equal(calls[0].selects[0].includes('projects(title, description)'), false);
  for (const privateColumn of ['owner_id', 'domain_verification_token', 'domain_challenges', 'contact_email']) {
    assert.equal(calls[0].selects[0].includes(privateColumn), false);
  }
});

test('public store handles missing optional project and theme data safely', async () => {
  const { client } = createPublicClient(storeRow({
    name: null,
    theme_config: null,
    seo_config: null,
    project_id: null,
    projects: null,
  }));
  const store = await getPublicStore('boutique', { host: null, config: CONFIG, client });

  assert.ok(store);
  assert.ok(store.name.length > 0);
  assert.ok(store.description.length > 0);
  assert.deepEqual(store.seo.keywords, []);
  assert.equal(store.projectId, null);
});

test('public store rejects malformed slugs and unpublished or banned stores', async () => {
  const draft = createPublicClient(storeRow({ status: 'draft' }));
  assert.equal(await getPublicStore('boutique', { client: draft.client, config: CONFIG }), null);

  const banned = createPublicClient(storeRow({ is_banned: true }));
  assert.equal(await getPublicStore('boutique', { client: banned.client, config: CONFIG }), null);

  const malformed = createPublicClient(storeRow());
  assert.equal(await getPublicStore('../admin', { client: malformed.client, config: CONFIG }), null);
  assert.equal(malformed.calls.length, 0, 'malformed slugs must not query the database');
});

// ---------------------------------------------------------------------------
// Robots.txt
// ---------------------------------------------------------------------------

test('robots uses a verified custom domain as canonical host', async () => {
  const row = storeRow({ custom_domain: 'shop.example.pk', domain_status: 'verified' });
  const { client } = createPublicClient(row);
  const robots = await getStorefrontRobots(
    { slug: 'boutique', host: 'shop.example.pk' },
    { client, config: CONFIG },
  );

  assert.equal(robots.sitemap, 'https://shop.example.pk/sitemap.xml');
  assert.deepEqual(robots.rules[0].disallow, ['/cart', '/checkout', '/checkout/*', '/api']);
});

test('robots disallows all for an unverified custom domain', async () => {
  const row = storeRow({ custom_domain: 'shop.example.pk', domain_status: 'pending' });
  const { client } = createPublicClient(row);
  const robots = await getStorefrontRobots(
    { slug: 'boutique', host: 'shop.example.pk' },
    { client, config: CONFIG },
  );

  assert.deepEqual(robots, { rules: [{ userAgent: '*', disallow: '/' }] });
  assert.equal('sitemap' in robots, false);
});

test('robots uses platform fallback with missing or malformed hosts', async () => {
  const row = storeRow();
  const missing = createPublicClient(row);
  const missingRobots = await getStorefrontRobots(
    { slug: 'boutique', host: null },
    { client: missing.client, config: CONFIG },
  );
  assert.equal(missingRobots.sitemap, 'https://boutique.stores.example.com/sitemap.xml');

  const malformed = createPublicClient(row);
  const malformedRobots = await getStorefrontRobots(
    { slug: 'boutique', host: 'bad host!!' },
    { client: malformed.client, config: CONFIG },
  );
  assert.equal(malformedRobots.sitemap, 'https://boutique.stores.example.com/sitemap.xml');

  const unsafeBase = buildRobotsDocument({
    slug: 'boutique',
    baseUrl: 'javascript:alert(1)',
    host: 'attacker.example.com',
    config: CONFIG,
  });
  assert.equal(unsafeBase.sitemap, 'https://boutique.stores.example.com/sitemap.xml');
});

test('robots does not advertise unpublished stores and keeps app path prefixes', async () => {
  const draft = createPublicClient(storeRow({ status: 'draft' }));
  const draftRobots = await getStorefrontRobots(
    { slug: 'boutique', host: null },
    { client: draft.client, config: CONFIG },
  );
  assert.deepEqual(draftRobots, { rules: [{ userAgent: '*', disallow: '/' }] });

  const appPath = buildStorefrontRobots('boutique', {
    slug: 'boutique',
    status: 'published',
    baseUrl: 'https://app.example.com/boutique',
    verifiedHost: null,
  }, CONFIG);
  assert.equal(appPath.sitemap, 'https://app.example.com/boutique/sitemap.xml');
  assert.ok(appPath.rules[0].disallow.includes('/boutique/checkout'));
  assert.equal(appPath.rules[0].disallow.includes('/checkout'), false);
});

// ---------------------------------------------------------------------------
// Sitemap
// ---------------------------------------------------------------------------

test('sitemap query selects only public product fields and visibility filters', async () => {
  const { client, calls } = createPublicClient(storeRow(), [
    { id: PRODUCT_ID, updated_at: '2026-11-30T00:00:00.000Z' },
  ]);
  await getSitemapProducts(client, STORE_ID);

  const productCall = calls.find((entry) => entry.table === 'products');
  assert.ok(productCall);
  assert.equal(productCall.selects[0], SITEMAP_PRODUCT_COLUMNS);
  assert.equal(productCall.selects[0].includes('description'), false);
  assert.equal(productCall.selects[0].includes('cost_price_pkr'), false);
  assert.equal(hasFilter(calls, 'products', 'store_id', STORE_ID), true);
  assert.equal(hasFilter(calls, 'products', 'is_active', true), true);
  assert.equal(hasFilter(calls, 'products', 'is_archived', false), true);
  assert.equal(productCall.limits[0], MAX_SITEMAP_PRODUCTS);
});

test('sitemap includes published products and canonical custom-domain URLs', () => {
  const store = {
    status: 'published',
    baseUrl: 'https://shop.example.pk',
  };
  const entries = buildStorefrontSitemap(store, [
    { id: PRODUCT_ID, updated_at: '2026-11-29T00:00:00.000Z' },
  ]);
  const urls = entries.map((entry) => entry.url);

  assert.ok(urls.includes('https://shop.example.pk'));
  assert.ok(urls.includes('https://shop.example.pk/catalogue'));
  assert.ok(urls.includes(`https://shop.example.pk/products/${PRODUCT_ID}`));
  assert.equal(entries.find((entry) => entry.url.endsWith(`products/${PRODUCT_ID}`)).lastModified, '2026-11-29T00:00:00.000Z');
});

test('sitemap excludes inactive, archived and deleted product rows', () => {
  const store = { status: 'published', baseUrl: 'https://boutique.stores.example.com' };
  const entries = buildStorefrontSitemap(store, [
    { id: 'active', is_active: true, is_archived: false },
    { id: 'draft', is_active: false, is_archived: false },
    { id: 'archived', is_active: true, is_archived: true },
    { id: '', is_active: true, is_archived: false },
  ]);
  const urls = entries.map((entry) => entry.url);

  assert.ok(urls.includes('https://boutique.stores.example.com/products/active'));
  assert.equal(urls.some((url) => url.endsWith('/products/draft')), false);
  assert.equal(urls.some((url) => url.endsWith('/products/archived')), false);
  assert.equal(urls.some((url) => url.endsWith('/products/')), false);
});

test('sitemap excludes unpublished stores and handles empty stores', async () => {
  const draft = createPublicClient(storeRow({ status: 'draft' }), [{ id: PRODUCT_ID }]);
  assert.deepEqual(await getStorefrontSitemap(
    { slug: 'boutique', host: null },
    { client: draft.client, config: CONFIG },
  ), []);

  const empty = createPublicClient(storeRow(), []);
  const entries = await getStorefrontSitemap(
    { slug: 'boutique', host: null },
    { client: empty.client, config: CONFIG },
  );
  assert.equal(entries.length, 4);
  assert.equal(new Set(entries.map((entry) => entry.url)).size, 4);
});

test('sitemap avoids duplicate entries and exposes no private project data', () => {
  const entries = buildStorefrontSitemap(
    { status: 'published', baseUrl: 'https://boutique.stores.example.com' },
    [
      { id: PRODUCT_ID, updated_at: '2026-11-30T00:00:00.000Z' },
      { id: PRODUCT_ID, updated_at: '2026-11-29T00:00:00.000Z' },
    ],
  );
  const urls = entries.map((entry) => entry.url);
  assert.equal(new Set(urls).size, urls.length);
  assert.equal(urls.some((url) => url.includes(PROJECT_ID)), false);
  assert.equal(urls.some((url) => url.includes('admin')), false);
});

// ---------------------------------------------------------------------------
// SEO metadata validation
// ---------------------------------------------------------------------------

test('title and description validators enforce their own limits independently', () => {
  const validTitle = 'Boutique Store Pakistan';
  const validDescription = 'Handmade goods delivered across Punjab with cash on delivery.';

  assert.equal(SEO_LIMITS.title.min, 15);
  assert.equal(SEO_LIMITS.title.max, 60);
  assert.equal(SEO_LIMITS.description.min, 50);
  assert.equal(SEO_LIMITS.description.max, 160);
  assert.equal(validateSeoTitle(validTitle).valid, true);
  assert.equal(validateSeoDescription(validDescription).valid, true);
  assert.equal(validateSeoMetadata(validTitle, validDescription).valid, true);

  assert.equal(validateSeoTitle('').valid, false);
  assert.equal(validateSeoTitle('Short').valid, false);
  assert.equal(validateSeoTitle('X'.repeat(61)).valid, false);
  assert.equal(validateSeoDescription('').valid, false);
  assert.equal(validateSeoDescription('x'.repeat(49)).valid, false);
  assert.equal(validateSeoDescription('x'.repeat(161)).valid, false);
  assert.equal(validateSeoTitle('</title>').valid, false);
  assert.equal(validateSeoDescription('</script>').valid, false);
  assert.equal(validateSeoTitle(validTitle).issues.some((issue) => issue.startsWith('Description')), false);
  assert.equal(validateSeoDescription(validDescription).issues.some((issue) => issue.startsWith('Title')), false);
});

test('description route validates a generated title and description separately', async () => {
  const description = 'A handcrafted cotton shirt for everyday wear, available with cash on delivery across Punjab, Pakistan.';
  const { client } = createDescriptionClient();
  const response = await generateProductDescription(
    descriptionRequest({ tone: 'professional', language: 'en', keywords: ['cotton'] }),
    descriptionContext,
    { client, generate: async () => generated(description) },
  );
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.title, 'Cotton Shirt — Apparel');
  assert.equal(body.description, description);
  assert.equal(body.checks.title.valid, true);
  assert.equal(body.checks.length.valid, true);
  assert.equal(body.requiresReview, true);
  assert.equal(body.checks.keywords.missing.length, 0);
});

test('description route reports empty and oversized descriptions without truncation', async () => {
  const emptyClient = createDescriptionClient();
  const emptyResponse = await generateProductDescription(
    descriptionRequest({}),
    descriptionContext,
    { client: emptyClient.client, generate: async () => generated('') },
  );
  const emptyBody = await emptyResponse.json();
  assert.equal(emptyBody.description, '');
  assert.equal(emptyBody.checks.length.valid, false);
  assert.ok(emptyBody.checks.length.issues.includes('Description must be at least 50 characters.'));

  const oversized = 'x'.repeat(200);
  const oversizedClient = createDescriptionClient();
  const oversizedResponse = await generateProductDescription(
    descriptionRequest({}),
    descriptionContext,
    { client: oversizedClient.client, generate: async () => generated(oversized) },
  );
  const oversizedBody = await oversizedResponse.json();
  assert.equal(oversizedBody.description.length, 200, 'validation must not silently truncate');
  assert.equal(oversizedBody.checks.title.valid, true, 'a description error must not become a title error');
  assert.ok(oversizedBody.checks.length.issues.includes('Description must be at most 160 characters.'));

  const routeSource = fs.readFileSync(path.join(process.cwd(), 'apps/backend/src/app/api/stores/[id]/products/[productId]/description/route.ts'), 'utf8');
  assert.equal(routeSource.includes('validateSeoMetadata(description.slice'), false);
});

test('description route sanitizes unsafe content and handles an empty product name', async () => {
  const unsafe = '</script><script>alert(1)</script> Handmade cotton shirts with cash on delivery across Punjab, Pakistan.';
  const { client } = createDescriptionClient({ product: { id: PRODUCT_ID, store_id: STORE_ID, name: '', category: null, description: null } });
  const response = await generateProductDescription(
    descriptionRequest({ instructions: '<b>loud</b>' }),
    descriptionContext,
    { client, generate: async () => generated(unsafe) },
  );
  const body = await response.json();

  assert.equal(body.title, 'Product — Product Details');
  assert.equal(body.checks.title.valid, true);
  assert.equal(/[<>\u0000-\u001F\u007F]/.test(body.description), false);
  assert.equal(body.description.includes('<script>'), false);
  assert.equal(validateSeoTitle('').valid, false);
  assert.equal(validateSeoDescription(unsafe).valid, false);
  assert.equal(buildGeneratedSeoTitle('', null), 'Product — Product Details');
});

test('description route preserves product ownership and store authorization', async () => {
  const unauthenticated = createDescriptionClient({ user: null });
  const unauthorizedResponse = await generateProductDescription(
    descriptionRequest({}),
    descriptionContext,
    { client: unauthenticated.client, generate: async () => generated('unused') },
  );
  assert.equal(unauthorizedResponse.status, 401);

  const forbidden = createDescriptionClient({ store: { id: STORE_ID, owner_id: 'another-user' } });
  const forbiddenResponse = await generateProductDescription(
    descriptionRequest({}),
    descriptionContext,
    { client: forbidden.client, generate: async () => generated('unused') },
  );
  assert.equal(forbiddenResponse.status, 403);

  const foreignProduct = createDescriptionClient({ product: null });
  const productResponse = await generateProductDescription(
    descriptionRequest({}),
    descriptionContext,
    { client: foreignProduct.client, generate: async () => generated('unused') },
  );
  assert.equal(productResponse.status, 404);
  assert.equal(hasFilter(foreignProduct.calls, 'products', 'store_id', STORE_ID), true);
});

test('canonical URLs use the server-computed verified store base', () => {
  const canonicalConfig = CONFIG;
  assert.equal(
    buildCanonicalUrl({
      slug: 'boutique',
      baseUrl: 'https://shop.example.pk',
      host: 'attacker.example.com',
      path: 'products/42',
      config: canonicalConfig,
    }),
    'https://shop.example.pk/products/42',
  );
  assert.equal(
    buildCanonicalUrl({
      slug: 'boutique',
      baseUrl: 'not-a-url',
      host: 'boutique.stores.example.com',
      config: canonicalConfig,
    }),
    'https://boutique.stores.example.com',
  );
});

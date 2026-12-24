/**
 * Phase B6 / D-07, D-08, D-09 — hardening verification.
 *
 * Run: node --test tests/phase-b6-hardening.test.mjs
 *
 * Covers shared-library consolidation (D-07), guest-order POST rate limiting
 * and product-description authorization (D-08), and the feasibility page's
 * parallel loading + retained UI behavior (D-09). No live database, provider or
 * production request is made; Supabase interactions are injected test doubles.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import './helpers/ts-loader.mjs';

const { NextRequest } = await import('next/server.js');
const {
  GUEST_ORDER_RATE_LIMIT,
  handleGuestOrderPost,
} = await import('../apps/backend/src/lib/store-management/guest-order-route.ts');
const {
  symbolicRpcCode,
} = await import('../apps/backend/src/lib/store-management/guest-checkout.ts');
const { resetRateLimits } = await import('../apps/backend/src/lib/security/rate-limit.ts');
const { generateProductDescription } = await import(
  '../apps/backend/src/lib/store-management/product-description.ts'
);

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(root, rel));
const stripCr = (value) => value.split(String.fromCharCode(13)).join('');
const assertIncludes = (haystack, needle, message) =>
  assert.ok(stripCr(haystack).includes(stripCr(needle)), message);

const PRODUCT_ID = '33333333-3333-4333-8333-333333333333';
const STORE_ID = '11111111-1111-4111-8111-111111111111';

function walkTs(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTs(full));
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

// ---------------------------------------------------------------------------
// D-07 — shared library consolidation.
// ---------------------------------------------------------------------------

test('D-07 consolidated modules live once in packages/shared with thin app shims', async () => {
  const sharedLib = path.join(root, 'packages', 'shared', 'src', 'lib');
  const sharedFiles = walkTs(sharedLib);
  assert.ok(sharedFiles.length >= 27, 'expected the consolidated shared modules');

  for (const file of sharedFiles) {
    const rel = path.relative(sharedLib, file).split(path.sep).join('/');
    const relNoExt = rel.replace(/\.ts$/, '');
    const expectedReexport = `export * from '@shared/lib/${relNoExt}';`;

    const backendPath = path.join(root, 'apps', 'backend', 'src', 'lib', rel);
    assert.ok(fs.existsSync(backendPath), `backend shim missing for ${rel}`);
    const backendSrc = stripCr(fs.readFileSync(backendPath, 'utf8'));
    const backendExports = backendSrc
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('export '));
    assert.deepEqual(
      backendExports,
      [expectedReexport],
      `backend file ${rel} must be a pure re-export shim, not a duplicate implementation`,
    );

    const frontendPath = path.join(root, 'apps', 'frontend', 'src', 'lib', rel);
    if (fs.existsSync(frontendPath)) {
      const frontendSrc = stripCr(fs.readFileSync(frontendPath, 'utf8'));
      const frontendExports = frontendSrc
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith('export '));
      assert.deepEqual(
        frontendExports,
        [expectedReexport],
        `frontend file ${rel} must be a pure re-export shim when present`,
      );
    }
  }

  const sharedPkg = JSON.parse(read('packages/shared/package.json'));
  assert.equal(sharedPkg.name, '@app/shared');
  assert.equal(sharedPkg.private, true);
  assert.ok(sharedPkg.exports && sharedPkg.exports['./*']);

  for (const app of ['frontend', 'backend']) {
    const tsconfig = JSON.parse(read(`apps/${app}/tsconfig.json`));
    assert.ok(
      tsconfig.compilerOptions?.paths?.['@shared/*'],
      `${app} tsconfig must map @shared/* to packages/shared`,
    );
  }
  assertIncludes(read('tests/helpers/ts-loader.mjs'), "'@shared/'", 'test loader must resolve @shared/');

  // Dead frontend server duplicates removed while backend/test-referenced paths stay.
  for (const dead of [
    'apps/frontend/src/lib/finance/engine.ts',
    'apps/frontend/src/lib/ai/gateway/index.ts',
    'apps/frontend/src/lib/store-management/guest-order-route.ts',
    'apps/frontend/src/lib/visualization/access.ts',
  ]) {
    assert.equal(exists(dead), false, `${dead} should not remain as a duplicate frontend lib`);
  }

  // Existing app paths keep working through the shared canonical implementation.
  const sharedGeo = await import('../packages/shared/src/lib/geo/distance.ts');
  const backendGeo = await import('../apps/backend/src/lib/geo/distance.ts');
  const frontendGeo = await import('../apps/frontend/src/lib/geo/distance.ts');
  const expected = sharedGeo.haversineDistanceKm(31.5204, 74.3587, 31.582, 74.3294);
  assert.ok(expected > 0);
  assert.equal(backendGeo.haversineDistanceKm(31.5204, 74.3587, 31.582, 74.3294), expected);
  assert.equal(frontendGeo.haversineDistanceKm(31.5204, 74.3587, 31.582, 74.3294), expected);
  assert.equal(backendGeo.isValidCoordinate(0, 0), false);
});

// ---------------------------------------------------------------------------
// D-08 — guest order rate limiting and product-description authorization.
// ---------------------------------------------------------------------------

function guestBody(overrides = {}) {
  return {
    customer_name: 'Ayesha Khan',
    phone: '03001234567',
    shipping_address: '12 Main Boulevard',
    city: 'Lahore',
    items: [{ product_id: PRODUCT_ID, quantity: 1 }],
    ...overrides,
  };
}

function guestRequest(slug, body, headers = {}) {
  return new NextRequest(`https://app.example/api/storefront/${slug}/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function okPlaceOrder() {
  return async () => ({
    ok: true,
    result: {
      order_id: 'order-1',
      order_number: 'ORD-1',
      status: 'pending',
      subtotal_pkr: 1000,
      shipping_fee_pkr: 0,
      total_pkr: 1000,
      idempotent: false,
    },
  });
}

test('D-08 guest-order POST is rate limited per IP + store and surfaces 429', async () => {
  assert.deepEqual(GUEST_ORDER_RATE_LIMIT, { limit: 10, windowMs: 60_000 });
  resetRateLimits();
  try {
    const ip = '203.0.113.10';
    const post = (index, { slug = 'boutique', headers = {} } = {}) =>
      handleGuestOrderPost(
        guestRequest(slug, guestBody(), {
          'x-forwarded-for': ip,
          'idempotency-key': `rate-key-${index}-abcdef`,
          ...headers,
        }),
        { params: Promise.resolve({ slug }) },
        { createClient: async () => ({}), placeOrder: okPlaceOrder() },
      );

    for (let index = 0; index < 10; index += 1) {
      const response = await post(index);
      assert.equal(response.status, 201, `request ${index + 1} must be allowed`);
    }

    const blocked = await post(10);
    assert.equal(blocked.status, 429);
    const retryAfter = Number(blocked.headers.get('retry-after'));
    assert.ok(Number.isFinite(retryAfter) && retryAfter >= 1, 'Retry-After must be present');
    assert.match((await blocked.json()).error, /too many orders/i);

    const otherIp = await post(11, { headers: { 'x-forwarded-for': '203.0.113.11' } });
    assert.equal(otherIp.status, 201, 'a different client IP has an independent bucket');

    const otherStore = await post(12, { slug: 'other-store' });
    assert.equal(otherStore.status, 201, 'a different store slug has an independent bucket');
  } finally {
    resetRateLimits();
  }
});

test('D-08 DB RPC rate-limit error maps to 429 through the guest order route', async () => {
  resetRateLimits();
  try {
    const supabase = {
      from(table) {
        const query = {
          select() {
            return query;
          },
          eq() {
            return query;
          },
          maybeSingle: async () => ({
            data: table === 'stores'
              ? { id: STORE_ID, status: 'published', is_banned: false }
              : null,
            error: null,
          }),
          in: async () => ({
            data: table === 'products'
              ? [{ id: PRODUCT_ID, name: 'Cotton Shirt', stock: 10, is_active: true, is_archived: false }]
              : [],
            error: null,
          }),
        };
        return query;
      },
      rpc: async (name) => {
        assert.equal(name, 'place_store_order');
        return {
          data: null,
          error: { message: 'RATE_LIMITED: Too many orders. Please try again later.', code: 'RATEL' },
        };
      },
    };

    const response = await handleGuestOrderPost(
      guestRequest('boutique', guestBody(), {
        'x-forwarded-for': '198.51.100.50',
        'idempotency-key': 'rpc-rate-key-12345',
      }),
      { params: Promise.resolve({ slug: 'boutique' }) },
      { createClient: async () => supabase },
    );
    assert.equal(response.status, 429);
    assert.match((await response.json()).error, /too many orders/i);

    assert.equal(symbolicRpcCode(undefined, 'RATEL'), 'RATE_LIMITED');
    assert.equal(symbolicRpcCode('RATE_LIMITED: Too many orders.', 'XX'), 'RATE_LIMITED');
  } finally {
    resetRateLimits();
  }
});

test('D-08 migration enforces the per-IP + store order budget with forced RLS', () => {
  const sql = read('supabase/migrations/20261127020000_module8_secure_order_rpcs.sql');
  for (const needle of [
    'create table if not exists public.store_order_rate_limits',
    'enable row level security',
    'force row level security',
    'revoke all on public.store_order_rate_limits from anon',
    'revoke all on public.store_order_rate_limits from authenticated',
    "current_setting('request.headers', true)",
    "'x-forwarded-for'",
    "md5(",
    'on conflict (store_id, ip_hash, window_start)',
    'if v_hits > 10 then',
    "store_rpc_error('RATE_LIMITED'",
  ]) {
    assertIncludes(sql, needle, `order RPC migration must include: ${needle}`);
  }

  const lookup = read('apps/backend/src/lib/store-management/guest-order-lookup-route.ts');
  assertIncludes(lookup, 'checkRateLimit(`order-lookup:${getClientIp(req)}`');
  assertIncludes(lookup, 'limit: 30');
  assertIncludes(lookup, 'status: 429');
  assertIncludes(lookup, "'Retry-After'");
});

function createDescriptionClient(options = {}) {
  const pick = (key, fallback) => (
    Object.hasOwn(options, key) && options[key] !== undefined ? options[key] : fallback()
  );
  const user = pick('user', () => ({ id: 'owner-1' }));
  const store = pick('store', () => ({ id: STORE_ID, owner_id: 'owner-1' }));
  const profile = pick('profile', () => ({ id: user?.id ?? 'owner-1', role: 'owner' }));
  const product = pick('product', () => ({
    id: PRODUCT_ID,
    store_id: STORE_ID,
    name: 'Cotton Shirt',
    category: 'Clothing',
    description: 'Soft cotton.',
  }));
  const rows = { stores: store, profiles: profile, products: product };
  const calls = [];
  const client = {
    auth: {
      getUser: async () => ({ data: { user }, error: null }),
    },
    from(table) {
      const entry = { table, filters: [] };
      calls.push(entry);
      const query = {
        select() {
          return query;
        },
        eq(column, value) {
          entry.filters.push([column, value]);
          return query;
        },
        single: async () => {
          const row = rows[table] ?? null;
          const matches = row && entry.filters.every(([column, value]) => row[column] === value);
          return { data: matches ? row : null, error: null };
        },
      };
      return query;
    },
  };
  return { client, calls };
}

const descriptionContext = { params: Promise.resolve({ id: STORE_ID, productId: PRODUCT_ID }) };
const descriptionRequest = (body = {}) =>
  new Request('https://app.example/api/stores/x/products/y/description', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

test('D-08 product-description denies unauthorized callers before any AI generation', async () => {
  const cases = [
    {
      label: 'anonymous',
      options: { user: null },
      status: 401,
    },
    {
      label: 'non-owner non-admin',
      options: {
        store: { id: STORE_ID, owner_id: 'someone-else' },
        profile: { id: 'owner-1', role: 'owner' },
      },
      status: 403,
    },
    {
      label: 'missing store',
      options: { store: null },
      status: 404,
    },
    {
      label: 'product from another store',
      options: {
        product: {
          id: PRODUCT_ID,
          store_id: '99999999-9999-4999-8999-999999999999',
          name: 'Foreign Shirt',
          category: 'Clothing',
          description: '',
        },
      },
      status: 404,
    },
  ];

  for (const scenario of cases) {
    const { client } = createDescriptionClient(scenario.options);
    let generateCalls = 0;
    const response = await generateProductDescription(
      descriptionRequest({ tone: 'friendly' }),
      descriptionContext,
      {
        client,
        generate: async () => {
          generateCalls += 1;
          return { content: 'unused', provider: 'test', fallback: false };
        },
      },
    );
    assert.equal(response.status, scenario.status, `${scenario.label} must return ${scenario.status}`);
    assert.equal(generateCalls, 0, `${scenario.label} must never invoke AI generation`);
  }
});

test('D-08 product-description allows owner and admin and scopes products by store_id', async () => {
  for (const scenario of [
    { label: 'owner', user: { id: 'owner-1' }, profile: { id: 'owner-1', role: 'owner' } },
    {
      label: 'admin',
      user: { id: 'admin-1' },
      store: { id: STORE_ID, owner_id: 'owner-1' },
      profile: { id: 'admin-1', role: 'admin' },
    },
  ]) {
    const { client, calls } = createDescriptionClient({
      user: scenario.user,
      store: scenario.store,
      profile: scenario.profile,
    });
    let generateCalls = 0;
    const response = await generateProductDescription(
      descriptionRequest({ keywords: ['cotton'] }),
      descriptionContext,
      {
        client,
        generate: async () => {
          generateCalls += 1;
          return {
            content:
              'Soft breathable cotton shirt tailored for daily wear with reliable cash on delivery across Punjab, Pakistan.',
            provider: 'test',
            fallback: false,
          };
        },
      },
    );
    assert.equal(response.status, 200, `${scenario.label} must be authorized`);
    const body = await response.json();
    assert.equal(body.requiresReview, true);
    assert.equal(generateCalls, 1);
    const productCall = calls.find((call) => call.table === 'products');
    assert.ok(productCall, 'product lookup must happen');
    assert.ok(
      productCall.filters.some(([column, value]) => column === 'store_id' && value === STORE_ID),
      'product lookup must be scoped to the authorized store_id',
    );
  }

  // Route file delegates directly to the authorized helper; helper checks auth
  // before it reaches either the injected or default AI generator.
  const routeSrc = read('apps/backend/src/app/api/stores/[id]/products/[productId]/description/route.ts');
  assertIncludes(routeSrc, 'return generateProductDescription(request, context)');
  assertIncludes(routeSrc, 'from \'@/lib/store-management/product-description\'');
  assert.equal(/getUser|createClient|admin/i.test(routeSrc), false, 'route must not perform auth itself');

  const helperSrc = read('apps/backend/src/lib/store-management/product-description.ts');
  const authIndex = helperSrc.indexOf('.auth.getUser()');
  const defaultGenIndex = helperSrc.indexOf('executeAIGateway({');
  const injectedGenIndex = helperSrc.indexOf('deps.generate');
  assert.ok(authIndex > 0 && authIndex < defaultGenIndex && authIndex < injectedGenIndex);
  assertIncludes(helperSrc, "if (store.owner_id !== user.id && profile?.role !== 'admin')");
  assertIncludes(helperSrc, '.eq(' + String.fromCharCode(39) + 'store_id' + String.fromCharCode(39) + ', storeId)');
});

// ---------------------------------------------------------------------------
// D-09 — feasibility page parallel fetch + UI/markup hardening.
// ---------------------------------------------------------------------------

test('D-09 feasibility page loads independent reads concurrently while preserving disclosures', () => {
  const page = read('apps/frontend/src/app/projects/[id]/feasibility/page.tsx');
  assertIncludes(page, 'await Promise.all([');

  const start = page.indexOf('await Promise.all([');
  const end = page.indexOf('        ]);', start);
  assert.ok(start > 0 && end > start, 'Promise.all block must be present');
  const block = stripCr(page.slice(start, end));
  for (const endpoint of [
    '/api/projects/${projectId}`',
    '/preliminary`',
    '/feasibility`',
    '/features`',
    '/market-data`',
    '/competitors?page=${page}&limit=${pageSize}',
    '/rent-map`',
  ]) {
    assertIncludes(block, endpoint, `parallel load block must include ${endpoint}`);
  }
  assertIncludes(block, 'loadCompetitorPages<FeasibilityCompetitor>');
  assert.equal(/Promise\.all\(\s*Array\.from/.test(page), false);

  for (const preserved of [
    'loadCompetitorPages',
    'totalCount={competitorTotal}',
    'rentAreas={rentMap?.areas ?? []}',
    'PreliminaryAssessmentPanel',
    'ReportExportButtons',
    'Attempt History',
    'PRELIMINARY or DETAILED report',
  ]) {
    assertIncludes(page, preserved, `feasibility page must preserve: ${preserved}`);
  }
});

test('D-09 storefront/admin pages use next/image instead of raw img warnings', () => {
  for (const rel of [
    'apps/frontend/src/app/[slug]/page.tsx',
    'apps/frontend/src/app/[slug]/catalogue/page.tsx',
    'apps/frontend/src/app/[slug]/cart/page.tsx',
    'apps/frontend/src/app/[slug]/checkout/page.tsx',
    'apps/frontend/src/app/[slug]/layout.tsx',
    'apps/frontend/src/app/[slug]/products/[id]/page.tsx',
    'apps/frontend/src/app/projects/[id]/store/page.tsx',
  ]) {
    const source = read(rel);
    assert.equal(/<img[\s>]/.test(source), false, `${rel} must not use a raw <img> element`);
    assertIncludes(source, "from 'next/image'", `${rel} must import next/image`);
  }

  const rootLayout = read('apps/frontend/src/app/layout.tsx');
  assertIncludes(rootLayout, '&display=swap');
  assertIncludes(rootLayout, 'no-page-custom-font');
});

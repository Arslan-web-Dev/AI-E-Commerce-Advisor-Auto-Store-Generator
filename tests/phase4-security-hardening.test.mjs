/**
 * Phase 4 Security & Store Workflow Hardening Regression Suite.
 *
 * Covers:
 *   4.1 Frontend & Backend Security Headers / CSP
 *   4.2 Custom-Domain Dynamic CORS Validation (all 10 required scenarios)
 *   4.3 Cart, Checkout & Inventory Stock Integrity (all 11 required scenarios)
 *   4.4 Server-Only Module Boundary Enforcement
 *   4.5 Analytics Rate Limiting (local + distributed session/store caps)
 *   4.6 Auth, Authorization & Cross-Store Isolation Negative Tests (9 scenarios)
 *
 * Run: node --test tests/phase4-security-hardening.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import './helpers/ts-loader.mjs';

const { buildFrontendSecurityHeaders } = await import(
  '../apps/frontend/src/lib/security/headers.ts'
);
const { buildBackendSecurityHeaders } = await import(
  '../apps/backend/src/lib/security/headers.ts'
);
const { evaluateCorsOrigin, parseStrictOrigin } = await import(
  '../apps/backend/src/lib/security/cors.ts'
);
const {
  addCartItemWithStockLimit,
  reconcileCartWithProducts,
  updateCartItemQty,
} = await import('../apps/frontend/src/lib/store-management/cart.ts');
const {
  placeGuestOrder,
  validateGuestCheckout,
} = await import('../apps/backend/src/lib/store-management/guest-checkout.ts');
const { handleGuestOrderPost } = await import(
  '../apps/backend/src/lib/store-management/guest-order-route.ts'
);
const { handleMerchantOrderPost } = await import(
  '../apps/backend/src/lib/store-management/merchant-order-route.ts'
);
const { transitionStoreOrder } = await import(
  '../apps/backend/src/lib/store-management/order-operations.ts'
);
const { handleAnalyticsEventPost } = await import(
  '../apps/backend/src/lib/analytics/events-route.ts'
);
const { resetRateLimits } = await import(
  '../apps/backend/src/lib/security/rate-limit.ts'
);
const { canManageStore, authorizationFailure } = await import(
  '../apps/backend/src/lib/store-management/authorization.ts'
);

const root = process.cwd();
const PRODUCT_A = '123e4567-e89b-42d3-a456-426614174000';
const PRODUCT_B = '223e4567-e89b-42d3-a456-426614174000';
const STORE_ID = '323e4567-e89b-42d3-a456-426614174000';

// ---------------------------------------------------------------------------
// 4.1 Security Headers (Frontend + Backend)
// ---------------------------------------------------------------------------
test('4.1 frontend security headers enforce CSP, HSTS, frame denial and configured API origin', () => {
  const headers = buildFrontendSecurityHeaders({
    NODE_ENV: 'production',
    NEXT_PUBLIC_API_BASE_URL: 'https://api.storegen.example/v1',
  });
  const byKey = Object.fromEntries(headers.map((h) => [h.key, h.value]));

  assert.equal(byKey['X-Frame-Options'], 'DENY');
  assert.equal(byKey['X-Content-Type-Options'], 'nosniff');
  assert.equal(byKey['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(byKey['Permissions-Policy'], 'camera=(), microphone=(), geolocation=()');
  assert.match(byKey['Strict-Transport-Security'], /max-age=31536000/);

  const csp = byKey['Content-Security-Policy'];
  assert.ok(csp.includes("default-src 'self'"));
  assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.ok(csp.includes("object-src 'none'"));
  assert.ok(csp.includes('https://api.storegen.example'));
  assert.ok(csp.includes('https://*.supabase.co'));
  assert.equal(csp.includes('http://localhost:3001'), false, 'prod CSP must not include localhost');
  assert.equal(csp.includes('connect-src *'), false, 'must avoid insecure wildcard connect-src');

  const feConfig = fs.readFileSync(path.join(root, 'apps/frontend/next.config.ts'), 'utf8');
  assert.ok(feConfig.includes('buildFrontendSecurityHeaders'));
});

test('4.1 backend security headers apply strict API-only CSP', () => {
  const headers = buildBackendSecurityHeaders();
  const byKey = Object.fromEntries(headers.map((h) => [h.key, h.value]));
  assert.equal(byKey['X-Frame-Options'], 'DENY');
  assert.equal(byKey['X-Content-Type-Options'], 'nosniff');
  assert.match(byKey['Strict-Transport-Security'], /max-age=31536000/);
  assert.equal(
    byKey['Content-Security-Policy'],
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  );

  const beConfig = fs.readFileSync(path.join(root, 'apps/backend/next.config.ts'), 'utf8');
  assert.ok(beConfig.includes('buildBackendSecurityHeaders'));
});

// ---------------------------------------------------------------------------
// 4.2 Custom-Domain CORS Validation (10 required scenarios)
// ---------------------------------------------------------------------------
test('4.2 custom-domain CORS enforces strict verified-domain lookup across all 10 scenarios', async () => {
  const prodEnv = {
    NODE_ENV: 'production',
    FRONTEND_ORIGIN: 'https://app.storegen.example',
  };

  let domainDb = new Map([
    [
      'shop.verified.pk',
      {
        id: 'store-1',
        owner_id: 'owner-1',
        slug: 'verified-shop',
        status: 'published',
        is_banned: false,
        custom_domain: 'shop.verified.pk',
        domain_status: 'verified',
      },
    ],
    [
      'shop.pending.pk',
      {
        id: 'store-2',
        owner_id: 'owner-2',
        slug: 'pending-shop',
        status: 'published',
        is_banned: false,
        custom_domain: 'shop.pending.pk',
        domain_status: 'pending',
      },
    ],
    [
      'shop.disabled.pk',
      {
        id: 'store-3',
        owner_id: 'owner-3',
        slug: 'disabled-shop',
        status: 'draft',
        is_banned: true,
        custom_domain: 'shop.disabled.pk',
        domain_status: 'verified',
      },
    ],
  ]);

  const lookup = async (hostname) => domainDb.get(hostname) ?? null;

  // 1. Valid verified domain
  const valid = await evaluateCorsOrigin('https://shop.verified.pk', { env: prodEnv, lookupCustomDomain: lookup });
  assert.equal(valid.allowed, true);
  assert.equal(valid.headers['Access-Control-Allow-Origin'], 'https://shop.verified.pk');
  assert.equal(valid.headers['Access-Control-Allow-Credentials'], 'true');

  // 2. Unverified domain
  const unverified = await evaluateCorsOrigin('https://shop.pending.pk', { env: prodEnv, lookupCustomDomain: lookup });
  assert.equal(unverified.allowed, false);
  assert.equal(unverified.headers['Access-Control-Allow-Origin'], undefined);

  // 3. Unknown domain
  const unknown = await evaluateCorsOrigin('https://evil.example.com', { env: prodEnv, lookupCustomDomain: lookup });
  assert.equal(unknown.allowed, false);
  assert.equal(unknown.headers['Access-Control-Allow-Origin'], undefined);

  // 4. Malformed origin (trailing slash, path, credentials, substring spoof)
  for (const bad of [
    'not-a-url',
    'https://shop.verified.pk/',
    'https://shop.verified.pk/api',
    'https://user:pass@shop.verified.pk',
    'https://shop.verified.pk.evil.com',
    'null',
  ]) {
    const res = await evaluateCorsOrigin(bad, { env: prodEnv, lookupCustomDomain: lookup });
    assert.equal(res.allowed, false, `malformed/spoofed origin ${bad} must be rejected`);
    assert.equal(res.headers['Access-Control-Allow-Origin'], undefined);
  }
  assert.equal(parseStrictOrigin('https://shop.verified.pk/path'), null);

  // 5. Disabled / banned store
  const disabled = await evaluateCorsOrigin('https://shop.disabled.pk', { env: prodEnv, lookupCustomDomain: lookup });
  assert.equal(disabled.allowed, false);
  assert.equal(disabled.reason, 'disabled_or_banned_store');

  // 6. Reassigned domain (row returned for old query or moved to another domain)
  const mismatchedLookup = async () => ({
    id: 'store-1',
    owner_id: 'owner-1',
    slug: 'verified-shop',
    status: 'published',
    is_banned: false,
    custom_domain: 'other-domain.pk',
    domain_status: 'verified',
  });
  const reassigned = await evaluateCorsOrigin('https://shop.verified.pk', {
    env: prodEnv,
    lookupCustomDomain: mismatchedLookup,
  });
  assert.equal(reassigned.allowed, false);
  assert.equal(reassigned.reason, 'domain_mismatch');

  // 7. Unexpected port
  const oddPort = await evaluateCorsOrigin('https://shop.verified.pk:8443', { env: prodEnv, lookupCustomDomain: lookup });
  assert.equal(oddPort.allowed, false);
  assert.equal(oddPort.reason, 'unexpected_port');

  // 8. HTTP vs HTTPS
  const plainHttp = await evaluateCorsOrigin('http://shop.verified.pk', { env: prodEnv, lookupCustomDomain: lookup });
  assert.equal(plainHttp.allowed, false);
  assert.equal(plainHttp.reason, 'disallowed_protocol');

  // Production must also reject hardcoded localhost when not configured
  const prodLocal = await evaluateCorsOrigin('http://localhost:3000', { env: prodEnv, lookupCustomDomain: lookup });
  assert.equal(prodLocal.allowed, false);

  // 9. Domain ownership / status changes take effect immediately
  domainDb.set('shop.verified.pk', {
    id: 'store-99',
    owner_id: 'new-owner',
    slug: 'new-shop',
    status: 'draft',
    is_banned: false,
    custom_domain: 'shop.verified.pk',
    domain_status: 'pending',
  });
  const afterOwnershipChange = await evaluateCorsOrigin('https://shop.verified.pk', {
    env: prodEnv,
    lookupCustomDomain: lookup,
  });
  assert.equal(afterOwnershipChange.allowed, false);

  // 10. Requests without an Origin header (non-CORS / server-to-server)
  const noOrigin = await evaluateCorsOrigin(null, { env: prodEnv, lookupCustomDomain: lookup });
  assert.equal(noOrigin.hasOrigin, false);
  assert.equal(noOrigin.allowed, true);
  assert.equal(noOrigin.headers['Access-Control-Allow-Origin'], undefined);
  assert.equal(noOrigin.headers.Vary, 'Origin');
});

// ---------------------------------------------------------------------------
// 4.3 Cart, Checkout & Inventory Integrity (11 required scenarios)
// ---------------------------------------------------------------------------
function makeCheckoutSupabase({
  stockById = new Map([[PRODUCT_A, 5]]),
  activeById = new Map([[PRODUCT_A, true]]),
  archivedById = new Map([[PRODUCT_A, false]]),
  priceById = new Map([[PRODUCT_A, 1200]]),
  failOrderCreate = false,
} = {}) {
  const seenKeys = new Map();
  let nextStock = new Map(stockById);

  return {
    getStock: (id) => nextStock.get(id),
    from(table) {
      if (table === 'stores') {
        return {
          select() {
            return {
              eq() {
                return {
                  maybeSingle: async () => ({
                    data: { id: STORE_ID, status: 'published', is_banned: false },
                    error: null,
                  }),
                };
              },
            };
          },
        };
      }
      if (table === 'products') {
        return {
          select() {
            return {
              eq() {
                return {
                  in: async (_col, ids) => ({
                    data: ids
                      .filter((id) => nextStock.has(id))
                      .map((id) => ({
                        id,
                        name: id === PRODUCT_A ? 'Cotton Kurta' : 'Leather Bag',
                        stock: nextStock.get(id),
                        is_active: activeById.get(id) ?? true,
                        is_archived: archivedById.get(id) ?? false,
                      })),
                    error: null,
                  }),
                };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
    async rpc(fn, args) {
      if (fn === 'place_store_order') {
        if (failOrderCreate) {
          return { data: null, error: { message: 'Database write failed' } };
        }
        const key = args.p_idempotency_key;
        if (seenKeys.has(key)) {
          return { data: { ...seenKeys.get(key), idempotent: true }, error: null };
        }
        for (const item of args.p_items) {
          if (!activeById.get(item.product_id) || archivedById.get(item.product_id)) {
            return { data: null, error: { message: 'PRODUCT_UNAVAILABLE: Product unavailable.', code: 'PRDCT' } };
          }
          const avail = nextStock.get(item.product_id) ?? 0;
          if (avail < item.quantity) {
            return { data: null, error: { message: 'INSUFFICIENT_STOCK: Insufficient stock.', code: 'STOCK' } };
          }
        }
        const subtotal = args.p_items.reduce(
          (sum, item) => sum + (priceById.get(item.product_id) ?? 0) * item.quantity,
          0,
        );
        const created = {
          order_id: `ord-${seenKeys.size + 1}`,
          order_number: `ORD-20261209-00${seenKeys.size + 1}`,
          status: 'pending',
          subtotal_pkr: subtotal,
          shipping_fee_pkr: 0,
          total_pkr: subtotal,
          idempotent: false,
        };
        seenKeys.set(key, created);
        return { data: created, error: null };
      }

      if (fn === 'transition_store_order_status') {
        if (args.p_target_status === 'confirmed') {
          const avail = nextStock.get(PRODUCT_A) ?? 0;
          if (avail < 1) {
            return { data: null, error: { message: 'INSUFFICIENT_STOCK: Insufficient stock.', code: 'STOCK' } };
          }
          nextStock.set(PRODUCT_A, avail - 1);
          return { data: { success: true, status: 'confirmed', remaining_stock: avail - 1 }, error: null };
        }
        if (args.p_target_status === 'cancelled') {
          const avail = nextStock.get(PRODUCT_A) ?? 0;
          nextStock.set(PRODUCT_A, avail + 1);
          return { data: { success: true, status: 'cancelled', remaining_stock: avail + 1 }, error: null };
        }
        return { data: { success: true, status: args.p_target_status }, error: null };
      }

      throw new Error(`Unexpected rpc ${fn}`);
    },
  };
}

test('4.3 cart client enforces stock bounds, live availability, and price refresh', () => {
  // Adding respects maxStock across repeated clicks
  const first = addCartItemWithStockLimit(
    [],
    { id: PRODUCT_A, name: 'Kurta', price_pkr: 1500, images: [] },
    2,
    3,
  );
  assert.equal(first.addedQty, 2);
  assert.equal(first.limitReached, false);

  const second = addCartItemWithStockLimit(
    first.cart,
    { id: PRODUCT_A, name: 'Kurta', price_pkr: 1500, images: [] },
    2,
    3,
  );
  assert.equal(second.addedQty, 1);
  assert.equal(second.limitReached, true);
  assert.equal(second.cart[0].qty, 3);

  // Zero-stock item cannot be added
  const zeroAdd = addCartItemWithStockLimit(
    [],
    { id: PRODUCT_B, name: 'Bag', price_pkr: 2000, images: [] },
    1,
    0,
  );
  assert.equal(zeroAdd.addedQty, 0);
  assert.equal(zeroAdd.cart.length, 0);

  // updateCartItemQty clamps above stock
  const clamped = updateCartItemQty(second.cart, PRODUCT_A, 10, 3);
  assert.equal(clamped.clamped, true);
  assert.equal(clamped.cart[0].qty, 3);

  // Reconcile flags quantity > live stock and refreshes server price
  const reconciled = reconcileCartWithProducts(
    [{ id: PRODUCT_A, name: 'Old Name', price_pkr: 1, images: [], qty: 5 }],
    [{ id: PRODUCT_A, name: 'Kurta', price_pkr: 1999, images: [], stock: 3, is_active: true, is_archived: false }],
  );
  assert.equal(reconciled.hasBlockingIssues, true);
  assert.equal(reconciled.items[0].exceedsStock, true);
  assert.equal(reconciled.items[0].item.price_pkr, 1999, 'stale client price must be overwritten');
});

test('4.3 backend checkout & inventory cover all 11 purchase/stock scenarios', async () => {
  const baseInput = {
    customer_name: 'Ayesha Khan',
    phone: '+92 300 1234567',
    shipping_address: '12 Main Blvd, Lahore',
    city: 'Lahore',
    items: [{ product_id: PRODUCT_A, quantity: 2 }],
  };

  // 1. Product with sufficient stock
  const sbOk = makeCheckoutSupabase({ stockById: new Map([[PRODUCT_A, 5]]) });
  const okOrder = await placeGuestOrder(sbOk, 'boutique', baseInput, 'key-sufficient-1');
  assert.equal(okOrder.ok, true);
  if (okOrder.ok) assert.equal(okOrder.result.total_pkr, 2400);

  // 2. Product with zero stock
  const sbZero = makeCheckoutSupabase({ stockById: new Map([[PRODUCT_A, 0]]) });
  const zeroOrder = await placeGuestOrder(sbZero, 'boutique', baseInput, 'key-zero-1');
  assert.equal(zeroOrder.ok, false);
  if (!zeroOrder.ok) assert.equal(zeroOrder.status, 409);

  // 3. Quantity greater than available stock
  const sbLow = makeCheckoutSupabase({ stockById: new Map([[PRODUCT_A, 1]]) });
  const tooMany = await placeGuestOrder(sbLow, 'boutique', baseInput, 'key-low-1');
  assert.equal(tooMany.ok, false);
  if (!tooMany.ok) assert.equal(tooMany.status, 409);

  // 4. Product becomes unavailable during checkout (inactive between pre-check and RPC)
  const sbRaceUnavailable = makeCheckoutSupabase({
    stockById: new Map([[PRODUCT_A, 5]]),
    activeById: new Map([[PRODUCT_A, false]]),
  });
  const unavail = await placeGuestOrder(sbRaceUnavailable, 'boutique', baseInput, 'key-unavail-1');
  assert.equal(unavail.ok, false);
  if (!unavail.ok) assert.equal(unavail.status, 409);

  // 5. Two concurrent orders for the last 1 unit — confirmation RPC guarantees only 1 succeeds
  const sbConcurrent = makeCheckoutSupabase({ stockById: new Map([[PRODUCT_A, 1]]) });
  const confirm1 = await transitionStoreOrder(sbConcurrent, {
    storeId: STORE_ID,
    orderId: 'ord-1',
    currentStatus: 'pending',
    targetStatus: 'confirmed',
    actor: 'merchant',
  });
  const confirm2 = await transitionStoreOrder(sbConcurrent, {
    storeId: STORE_ID,
    orderId: 'ord-2',
    currentStatus: 'pending',
    targetStatus: 'confirmed',
    actor: 'merchant',
  });
  assert.equal(confirm1.ok, true);
  assert.equal(confirm2.ok, false);
  assert.equal(confirm2.status, 409);
  assert.equal(sbConcurrent.getStock(PRODUCT_A), 0);

  // 6. Duplicate checkout submission (same idempotency key)
  const dup1 = await placeGuestOrder(sbOk, 'boutique', baseInput, 'dup-key-123');
  const dup2 = await placeGuestOrder(sbOk, 'boutique', baseInput, 'dup-key-123');
  assert.equal(dup1.ok, true);
  assert.equal(dup2.ok, true);
  if (dup1.ok && dup2.ok) {
    assert.equal(dup2.result.idempotent, true);
    assert.equal(dup2.result.order_id, dup1.result.order_id);
  }

  // 7. Invalid product ID
  const invalidId = validateGuestCheckout({
    ...baseInput,
    items: [{ product_id: 'not-a-uuid', quantity: 1 }],
  });
  assert.equal(invalidId.ok, false);

  // 8. Invalid quantity (0, -5, 1.5, 101)
  for (const qty of [0, -5, 1.5, 101]) {
    assert.equal(
      validateGuestCheckout({ ...baseInput, items: [{ product_id: PRODUCT_A, quantity: qty }] }).ok,
      false,
    );
  }

  // 9 & 11. Cancelled confirmed order restores inventory
  const cancelRestore = await transitionStoreOrder(sbConcurrent, {
    storeId: STORE_ID,
    orderId: 'ord-1',
    currentStatus: 'confirmed',
    targetStatus: 'cancelled',
    actor: 'merchant',
  });
  assert.equal(cancelRestore.ok, true);
  assert.equal(sbConcurrent.getStock(PRODUCT_A), 1);

  // 10. Failed order creation surfaces safe 500 without throwing
  const sbFail = makeCheckoutSupabase({ failOrderCreate: true });
  const failedRes = await handleGuestOrderPost(
    new Request('https://api.example/api/storefront/boutique/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'fail-key-123' },
      body: JSON.stringify(baseInput),
    }),
    { params: Promise.resolve({ slug: 'boutique' }) },
    { createClient: async () => sbFail },
  );
  assert.equal(failedRes.status, 500);
});

// ---------------------------------------------------------------------------
// 4.4 Server-Only Module Boundaries
// ---------------------------------------------------------------------------
test('4.4 frontend UI/app/components/hooks do not import server-only privileged modules', () => {
  const feSrc = path.join(root, 'apps/frontend/src');
  const forbidden = ['supabase/admin', 'ml-client', 'ai/providers', 'ai/gateway', 'orchestrator', 'admin-sync'];
  const secretVars = ['SUPABASE_SERVICE_ROLE_KEY', 'ML_SERVICE_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GROQ_API_KEY'];

  const walk = (dir) => {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walk(full));
      else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
    }
    return out;
  };

  for (const file of walk(feSrc)) {
    const rel = path.relative(feSrc, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');
    const isUiSurface =
      rel.startsWith('app/') ||
      rel.startsWith('components/') ||
      rel.startsWith('hooks/') ||
      content.trimStart().startsWith("'use client'") ||
      content.trimStart().startsWith('"use client"');
    if (!isUiSurface) continue;

    for (const mod of forbidden) {
      const hasImport = content
        .split(/\r?\n/)
        .some((line) => (line.includes('import ') || line.includes('from ')) && line.includes(mod));
      assert.equal(hasImport, false, `${rel} must not import server-only module ${mod}`);
    }
    for (const secret of secretVars) {
      assert.equal(content.includes(secret), false, `${rel} must not reference ${secret}`);
    }
  }

  for (const guarded of [
    'apps/frontend/src/lib/supabase/admin.ts',
    'apps/frontend/src/lib/ml-client.ts',
    'apps/backend/src/lib/supabase/admin.ts',
    'apps/backend/src/lib/ml-client.ts',
  ]) {
    const code = fs.readFileSync(path.join(root, guarded), 'utf8');
    assert.ok(code.includes("typeof window !== 'undefined'"), `${guarded} must guard browser execution`);
  }
});

// ---------------------------------------------------------------------------
// 4.5 Analytics Rate Limiting (local + distributed caps)
// ---------------------------------------------------------------------------
test('4.5 analytics event ingestion enforces local burst and cross-instance distributed limits', async () => {
  resetRateLimits();
  const makeReq = (ip = '203.0.113.10', sessionId = 'sess_abc12345') =>
    new Request(`https://api.example/api/stores/${STORE_ID}/analytics/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-for': ip,
      },
      body: JSON.stringify({
        session_id: sessionId,
        event_type: 'page_view',
      }),
    });

  const okSupabase = () => ({
    from(table) {
      if (table === 'stores') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: STORE_ID, is_banned: false, status: 'published' },
                error: null,
              }),
            }),
          }),
        };
      }
      return {
        insert: async () => ({ error: null }),
      };
    },
  });

  // Distributed rate limiter blocks abuse even when local IP rotates across instances
  let distributedCalls = 0;
  const distributedRes = await Promise.all(
    Array.from({ length: 5 }, (_, idx) =>
      handleAnalyticsEventPost(
        makeReq(`203.0.113.${20 + idx}`, 'shared-abuse-session'),
        { params: Promise.resolve({ id: STORE_ID }) },
        {
          createClient: async () => okSupabase(),
          checkDistributedRateLimit: async () => {
            distributedCalls += 1;
            return distributedCalls > 2
              ? { allowed: false, retryAfterSeconds: 60, mode: 'supabase_events' }
              : { allowed: true, retryAfterSeconds: 0, mode: 'supabase_events' };
          },
        },
      ),
    ),
  );
  assert.deepEqual(
    distributedRes.map((r) => r.status),
    [201, 201, 429, 429, 429],
  );

  // Local burst limit (>100/min from same IP) also rejects with 429 + Retry-After
  resetRateLimits();
  let lastStatus = 201;
  for (let i = 0; i < 101; i += 1) {
    const res = await handleAnalyticsEventPost(
      makeReq('198.51.100.77', `sess_${i}`),
      { params: Promise.resolve({ id: STORE_ID }) },
      {
        createClient: async () => okSupabase(),
        checkDistributedRateLimit: async () => ({
          allowed: true,
          retryAfterSeconds: 0,
          mode: 'fallback_local_only',
        }),
      },
    );
    lastStatus = res.status;
  }
  assert.equal(lastStatus, 429);
});

// ---------------------------------------------------------------------------
// 4.6 Auth, Authorization & Store Isolation Negative Tests (9 required cases)
// ---------------------------------------------------------------------------
test('4.6 authorization & cross-store isolation reject all 9 negative access scenarios', async () => {
  const makeAuthClient = ({ user = null, authError = null, storeOwner = 'owner-1', role = 'user' } = {}) => ({
    auth: {
      getUser: async () => ({ data: { user }, error: authError }),
    },
    from(table) {
      if (table === 'stores') {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({ data: { id: STORE_ID, owner_id: storeOwner }, error: null }),
            }),
          }),
        };
      }
      if (table === 'profiles') {
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({ data: { role }, error: null }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected query on ${table}`);
    },
  });

  const postMerchantOrder = (client) =>
    handleMerchantOrderPost(
      new Request(`https://api.example/api/stores/${STORE_ID}/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_name: 'Buyer',
          phone: '03001234567',
          customer_phone: '03001234567',
          shipping_address: '12 Main Rd',
          items: [{ product_id: PRODUCT_A, quantity: 1 }],
        }),
      }),
      { params: Promise.resolve({ id: STORE_ID }) },
      { createClient: async () => client },
    );

  // 1. Unauthenticated user
  const unauth = await postMerchantOrder(makeAuthClient({ user: null }));
  assert.equal(unauth.status, 401);

  // 2. Invalid token
  const invalidTok = await postMerchantOrder(
    makeAuthClient({ user: null, authError: { message: 'invalid JWT' } }),
  );
  assert.equal(invalidTok.status, 401);

  // 3. Expired token
  const expiredTok = await postMerchantOrder(
    makeAuthClient({ user: null, authError: { message: 'JWT expired' } }),
  );
  assert.equal(expiredTok.status, 401);

  // 4. Unauthorized role (non-owner merchant user)
  const nonOwner = await postMerchantOrder(
    makeAuthClient({ user: { id: 'attacker-1' }, storeOwner: 'owner-1', role: 'merchant' }),
  );
  assert.equal(nonOwner.status, 403);

  // 5. User accessing another user's store
  assert.equal(canManageStore({ id: 'user-b' }, { owner_id: 'user-a' }, { role: 'user' }), false);
  assert.equal(authorizationFailure('forbidden').status, 403);

  // 6. User accessing another user's order (via transitionStoreOrder RPC isolation)
  const crossOrderRes = await transitionStoreOrder(
    {
      rpc: async () => ({ data: null, error: { message: 'FORBIDDEN: Not allowed.', code: 'FORBD' } }),
    },
    {
      storeId: STORE_ID,
      orderId: 'foreign-order',
      currentStatus: 'pending',
      targetStatus: 'confirmed',
      actor: 'user-b',
    },
  );
  assert.equal(crossOrderRes.ok, false);
  assert.equal(crossOrderRes.status, 403);

  // 7. Store merchant (non-system-admin) accessing unrelated store
  const storeAdminOther = await postMerchantOrder(
    makeAuthClient({ user: { id: 'store-owner-2' }, storeOwner: 'store-owner-1', role: 'merchant' }),
  );
  assert.equal(storeAdminOther.status, 403);

  // 8. Guest accessing protected store management endpoint
  const guestProtected = await postMerchantOrder(makeAuthClient({ user: null }));
  assert.equal(guestProtected.status, 401);

  // 9. Direct API access bypassing frontend checks (e.g. forged client price or banned guest checkout)
  const forgedCheckout = await handleGuestOrderPost(
    new Request('https://api.example/api/storefront/boutique/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'Buyer',
        phone: '+92 300 1234567',
        shipping_address: '12 Main Blvd, Lahore',
        city: 'Lahore',
        total_pkr: 1,
        items: [{ product_id: PRODUCT_A, quantity: 1, price_pkr: 1 }],
      }),
    }),
    { params: Promise.resolve({ slug: 'boutique' }) },
    {
      createClient: async () =>
        makeCheckoutSupabase({ priceById: new Map([[PRODUCT_A, 2500]]) }),
    },
  );
  assert.equal(forgedCheckout.status, 201);
  const forgedBody = await forgedCheckout.json();
  assert.equal(forgedBody.total_pkr, 2500, 'server must ignore forged client prices');
});

/**
 * Task 9 — storefront checkout, idempotency, authoritative pricing and
 * verified order confirmation.
 *
 * Run: node --test tests/task9-checkout-order-integrity.test.mjs
 *
 * Route handlers are imported directly and exercised with injected Supabase
 * clients. No live database or external service is contacted.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import './helpers/ts-loader.mjs';

const { NextRequest } = await import('next/server.js');
const {
  checkoutAttemptFingerprint,
  clearCheckoutAttemptKey,
  getCheckoutAttemptKey,
  readLastCheckoutPhone,
  rememberLastCheckoutPhone,
} = await import('../apps/backend/src/lib/store-management/checkout-attempt.ts');
const { createIdempotencyKey } =
  await import('../apps/backend/src/lib/store-management/guest-checkout.ts');
const {
  priceMerchantItems,
  validateMerchantOrderPayload,
  validateMerchantShippingFee,
} = await import('../apps/backend/src/lib/store-management/merchant-orders.ts');
const {
  buildOrderLookupUrl,
  confirmationState,
  normalizeOrderNumber,
  parseOrderLookupPayload,
} = await import('../apps/backend/src/lib/store-management/order-confirmation.ts');
const { handleGuestOrderPost } =
  await import('../apps/backend/src/lib/store-management/guest-order-route.ts');
const { handleGuestOrderLookup } =
  await import('../apps/backend/src/lib/store-management/guest-order-lookup-route.ts');
const { handleMerchantOrderPost } =
  await import('../apps/backend/src/lib/store-management/merchant-order-route.ts');

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const PRODUCT_ID = '123e4567-e89b-42d3-a456-426614174000';
const STORE_ID = '323e4567-e89b-42d3-a456-426614174000';
const PHONE = '+92 300 1234567';
const ORDER_NUMBER = 'ORD-TEST-1';

const VALID_GUEST_BODY = {
  customer_name: 'Ayesha Khan',
  phone: PHONE,
  shipping_address: '12 Main Boulevard, Lahore',
  city: 'Lahore',
  notes: 'Call before delivery',
  items: [{ product_id: PRODUCT_ID, quantity: 2 }],
};

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, String(value)),
    removeItem: (key) => void values.delete(key),
  };
}

function jsonRequest(url, body, headers = {}) {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function lookupRequest(url) {
  return new NextRequest(url, { method: 'GET' });
}

function createGuestRpc({ unavailable = false } = {}) {
  const calls = [];
  const created = [];
  let queue = Promise.resolve();

  const execute = (work) => {
    const result = queue.then(work, work);
    queue = result.then(() => undefined, () => undefined);
    return result;
  };

  const rpc = async (name, args) => execute(() => {
    calls.push({ name, args });
    if (name !== 'place_store_order') {
      return { data: null, error: { message: 'unexpected rpc', code: 'P0001' } };
    }
    if (unavailable) {
      return {
        data: null,
        error: { message: 'PRODUCT_UNAVAILABLE: A product in your cart is not available.', code: 'PRDCT' },
      };
    }

    const existing = created.find((entry) => entry.key === args.p_idempotency_key);
    if (existing) {
      return { data: { ...existing.result, idempotent: true }, error: null };
    }

    const result = {
      order_id: `order-${created.length + 1}`,
      order_number: `ORD-${created.length + 1}`,
      status: 'pending',
      subtotal_pkr: 1998,
      shipping_fee_pkr: 0,
      total_pkr: 1998,
      idempotent: false,
    };
    created.push({ key: args.p_idempotency_key, result, args });
    return { data: result, error: null };
  });

  return { rpc, calls, created };
}

async function postGuest(body, headers, rpcBundle) {
  return handleGuestOrderPost(
    jsonRequest('https://app.example/api/storefront/boutique/orders', body, headers),
    { params: Promise.resolve({ slug: 'boutique' }) },
    { createClient: async () => ({ rpc: rpcBundle.rpc }) }
  );
}

test('checkout attempt key is stable per attempt and new for a different checkout', () => {
  const storage = memoryStorage();
  const cart = [{ id: PRODUCT_ID, qty: 2 }];
  const form = { customer_name: 'Ayesha Khan', phone: PHONE, shipping_address: '12 Main Boulevard', city: 'Lahore' };

  const first = getCheckoutAttemptKey(storage, STORE_ID, cart, form);
  const retry = getCheckoutAttemptKey(storage, STORE_ID, cart, form);
  assert.equal(retry, first, 'retries must reuse the original key');

  const cartWithClientPrice = [{ ...cart[0], price_pkr: 999999 }];
  const ignoredPrice = getCheckoutAttemptKey(storage, STORE_ID, cartWithClientPrice, form);
  assert.equal(ignoredPrice, first, 'client price display fields must not create a new attempt');

  const edited = getCheckoutAttemptKey(storage, STORE_ID, [{ id: PRODUCT_ID, qty: 3 }], form);
  assert.notEqual(edited, first, 'a changed cart must be a new checkout attempt');

  const editedAddress = getCheckoutAttemptKey(storage, STORE_ID, cart, { ...form, city: 'Multan' });
  assert.notEqual(editedAddress, first, 'changed delivery details must be a new attempt');

  clearCheckoutAttemptKey(storage, STORE_ID);
  const afterSuccess = getCheckoutAttemptKey(storage, STORE_ID, cart, form);
  assert.notEqual(afterSuccess, first, 'a completed checkout must not reuse its old key');

  rememberLastCheckoutPhone(storage, STORE_ID, PHONE);
  assert.equal(readLastCheckoutPhone(storage, STORE_ID), PHONE);
  assert.match(checkoutAttemptFingerprint(STORE_ID, cart, form), /Ayesha Khan/);
});

test('guest route repeats one order for the same idempotency key and uses DB-only cart data', async () => {
  const rpcBundle = createGuestRpc();
  const tampered = {
    ...VALID_GUEST_BODY,
    price_pkr: 1,
    subtotal_pkr: 1,
    total_pkr: 1,
    status: 'delivered',
    items: [{ product_id: PRODUCT_ID, quantity: 2, unit_price_pkr: 1, name: 'Hacked' }],
  };

  const first = await postGuest(tampered, { 'Idempotency-Key': 'attempt-key-123' }, rpcBundle);
  const second = await postGuest(tampered, { 'Idempotency-Key': 'attempt-key-123' }, rpcBundle);

  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.equal((await first.json()).idempotent, false);
  assert.equal((await second.json()).idempotent, true);
  assert.equal(rpcBundle.created.length, 1, 'backend duplicate handling must keep one order');

  for (const call of rpcBundle.calls) {
    assert.equal(call.args.p_idempotency_key, 'attempt-key-123');
    assert.equal(call.args.p_store_slug, 'boutique');
    assert.deepEqual(call.args.p_items, [{ product_id: PRODUCT_ID, quantity: 2 }]);
    assert.equal(Object.hasOwn(call.args, 'price_pkr'), false);
    assert.equal(Object.hasOwn(call.args, 'status'), false);
  }
});

test('concurrent identical keys dedupe safely while a new attempt creates another order', async () => {
  const rpcBundle = createGuestRpc();
  const concurrent = await Promise.all([
    postGuest(VALID_GUEST_BODY, { 'Idempotency-Key': 'concurrent-key' }, rpcBundle),
    postGuest(VALID_GUEST_BODY, { 'Idempotency-Key': 'concurrent-key' }, rpcBundle),
  ]);
  assert.deepEqual(concurrent.map((response) => response.status), [201, 201]);
  assert.equal(rpcBundle.created.length, 1);

  await postGuest(VALID_GUEST_BODY, { 'Idempotency-Key': 'new-attempt-key' }, rpcBundle);
  assert.equal(rpcBundle.created.length, 2, 'a genuinely new attempt must be allowed');
});

test('missing or malformed keys use the established generated-key contract', async () => {
  const rpcBundle = createGuestRpc();
  const missing = await postGuest(VALID_GUEST_BODY, {}, rpcBundle);
  assert.equal(missing.status, 201);
  assert.match(rpcBundle.calls[0].args.p_idempotency_key, /^[0-9a-f-]{36}$/);

  const invalidKey = createIdempotencyKey('bad key');
  assert.match(invalidKey, /^[0-9a-f-]{36}$/);
});

test('guest route rejects invalid quantities and maps unavailable products safely', async () => {
  const rpcBundle = createGuestRpc();
  for (const quantity of ['2', 0, -1, 1.5, 101, Number.NaN]) {
    const response = await postGuest(
      { ...VALID_GUEST_BODY, items: [{ product_id: PRODUCT_ID, quantity }] },
      { 'Idempotency-Key': 'invalid-quantity' },
      rpcBundle
    );
    assert.equal(response.status, 400, `quantity ${String(quantity)} must be rejected`);
  }
  assert.equal(rpcBundle.calls.length, 0);

  const unavailable = await postGuest(
    VALID_GUEST_BODY,
    { 'Idempotency-Key': 'unavailable-key' },
    createGuestRpc({ unavailable: true })
  );
  assert.equal(unavailable.status, 409);
  assert.match((await unavailable.json()).error, /not available/i);
});

test('guest lookup verifies order plus phone and returns only the narrow projection', async () => {
  const fullRow = {
    id: 'order-1',
    order_number: ORDER_NUMBER,
    status: 'pending',
    payment_status: 'pending',
    fulfillment_status: 'unfulfilled',
    created_at: '2026-11-30T10:00:00.000Z',
    estimated_total_pkr: 1998,
    customer_name: 'A******n',
    customer_phone: PHONE,
    shipping_address: '12 Main Boulevard, Lahore',
    idempotency_key: 'attempt-key-123',
  };
  const calls = [];
  const supabase = {
    async rpc(name, args) {
      calls.push({ name, args });
      if (args.p_store_slug !== 'boutique') {
        return { data: null, error: { message: 'ORDER_NOT_FOUND: Order not found.', code: 'ORDNF' } };
      }
      if (
        args.p_order_number === ORDER_NUMBER &&
        args.p_phone === PHONE
      ) {
        return { data: fullRow, error: null };
      }
      return { data: null, error: { message: 'ORDER_NOT_FOUND: Order not found.', code: 'ORDNF' } };
    },
  };
  const deps = { createClient: async () => supabase };
  const contextFor = (slug, orderNumber) => ({ params: Promise.resolve({ slug, orderNumber }) });

  const ok = await handleGuestOrderLookup(
    lookupRequest(`https://app.example/api/storefront/boutique/orders/${ORDER_NUMBER}?phone=${encodeURIComponent(PHONE)}`),
    contextFor('boutique', 'ord-test-1'),
    deps
  );
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.order.order_number, ORDER_NUMBER);
  assert.equal(Object.hasOwn(body.order, 'customer_phone'), false);
  assert.equal(Object.hasOwn(body.order, 'shipping_address'), false);
  assert.equal(calls[0].args.p_order_number, ORDER_NUMBER, 'order number must be normalized');

  const wrongPhone = await handleGuestOrderLookup(
    lookupRequest(`https://app.example/api/storefront/boutique/orders/${ORDER_NUMBER}?phone=03009999999`),
    contextFor('boutique', ORDER_NUMBER),
    deps
  );
  assert.equal(wrongPhone.status, 404);

  const crossStore = await handleGuestOrderLookup(
    lookupRequest(`https://app.example/api/storefront/other-store/orders/${ORDER_NUMBER}?phone=${encodeURIComponent(PHONE)}`),
    contextFor('other-store', ORDER_NUMBER),
    deps
  );
  assert.equal(crossStore.status, 404);

  const unknown = await handleGuestOrderLookup(
    lookupRequest(`https://app.example/api/storefront/boutique/orders/ORD-NOPE?phone=${encodeURIComponent(PHONE)}`),
    contextFor('boutique', 'ORD-NOPE'),
    deps
  );
  assert.equal(unknown.status, 404);

  const malformed = await handleGuestOrderLookup(
    lookupRequest(`https://app.example/api/storefront/boutique/orders/../../admin?phone=${encodeURIComponent(PHONE)}`),
    contextFor('boutique', '../../admin'),
    deps
  );
  assert.equal(malformed.status, 400);

  const missingPhone = await handleGuestOrderLookup(
    lookupRequest(`https://app.example/api/storefront/boutique/orders/${ORDER_NUMBER}`),
    contextFor('boutique', ORDER_NUMBER),
    deps
  );
  assert.equal(missingPhone.status, 400);
});

test('confirmation verifies real lookup data and never renders success on failure', () => {
  assert.equal(normalizeOrderNumber(' ord-test-1 '), ORDER_NUMBER);
  assert.equal(normalizeOrderNumber('../admin'), null);

  const url = buildOrderLookupUrl('boutique', ORDER_NUMBER, PHONE);
  assert.ok(url.startsWith('/api/storefront/boutique/orders/ORD-TEST-1?phone='));

  const verifiedOrder = parseOrderLookupPayload({
    order: {
      id: 'order-1',
      order_number: ORDER_NUMBER,
      status: 'pending',
      payment_status: 'pending',
      fulfillment_status: 'unfulfilled',
      created_at: '2026-11-30T10:00:00.000Z',
      estimated_total_pkr: 1998,
      customer_name: 'A******n',
      customer_phone: PHONE,
      shipping_address: 'secret address',
    },
  });
  assert.ok(verifiedOrder);
  assert.equal(Object.hasOwn(verifiedOrder, 'customer_phone'), false);
  assert.equal(confirmationState(null, PHONE, { ok: false, status: 400 }).kind, 'missing_order');
  assert.equal(confirmationState(ORDER_NUMBER, '', { ok: false, status: 400 }).kind, 'awaiting_phone');
  assert.equal(confirmationState(ORDER_NUMBER, PHONE, { ok: false, status: 404 }).kind, 'not_found');
  assert.equal(confirmationState(ORDER_NUMBER, PHONE, { ok: false, status: 503 }).kind, 'error');

  const verified = confirmationState(ORDER_NUMBER, PHONE, { ok: true, order: verifiedOrder });
  assert.equal(verified.kind, 'verified');
  if (verified.kind === 'verified') assert.equal(verified.order.estimated_total_pkr, 1998);
});

test('merchant order pricing ignores client metadata and rejects foreign or invalid items', async () => {
  const validBody = {
    customer_name: 'Muhammad Usman',
    customer_phone: '+92 300 1234567',
    customer_email: 'buyer@example.pk',
    shipping_address: 'House #42, Street 7, Sector F-8/2',
    city: 'Islamabad',
    payment_method: 'cod',
    shipping_fee_pkr: 250,
    items: [{ product_id: PRODUCT_ID, quantity: 2, unit_price_pkr: 1, name: 'Hacked', sku: 'FAKE' }],
  };
  const parsed = validateMerchantOrderPayload(validBody);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.value.items, [{ product_id: PRODUCT_ID, quantity: 2 }]);
  assert.equal(validateMerchantShippingFee(-1).ok, false);
  assert.equal(validateMerchantShippingFee(1_000_001).ok, false);
  assert.equal(validateMerchantOrderPayload({ ...validBody, discount_pkr: 100 }).ok, false);

  const productRow = {
    id: PRODUCT_ID,
    store_id: STORE_ID,
    name: 'Database Product',
    sku: 'DB-SKU',
    price_pkr: 9999,
    is_active: true,
    is_archived: false,
  };
  const priced = priceMerchantItems(parsed.value.items, [productRow], STORE_ID);
  assert.equal(priced.ok, true);
  if (!priced.ok) return;
  assert.equal(priced.value.items[0].unit_price_pkr, 9999);
  assert.equal(priced.value.items[0].name, 'Database Product');
  assert.equal(priced.value.subtotal_pkr, 19998);

  const foreign = priceMerchantItems(parsed.value.items, [{ ...productRow, store_id: 'other-store' }], STORE_ID);
  assert.equal(foreign.ok, false);
  if (!foreign.ok) assert.equal(foreign.status, 403);
  const inactive = priceMerchantItems(parsed.value.items, [{ ...productRow, is_active: false }], STORE_ID);
  assert.equal(inactive.ok, false);
  const badQuantity = priceMerchantItems([{ product_id: PRODUCT_ID, quantity: 0 }], [productRow], STORE_ID);
  assert.equal(badQuantity.ok, false);
});

function createMerchantClient({
  price = 9999,
  productStoreId = STORE_ID,
  isActive = true,
  itemError = null,
} = {}) {
  const calls = [];
  const client = {
    auth: {
      async getUser() {
        return { data: { user: { id: 'owner-1', email: 'owner@example.com' } }, error: null };
      },
    },
    from(table) {
      const builder = {
        filters: [],
        select() {
          return builder;
        },
        eq(column, value) {
          builder.filters.push([column, value]);
          return builder;
        },
        single() {
          if (table === 'stores') {
            return Promise.resolve({ data: { id: STORE_ID, owner_id: 'owner-1' }, error: null });
          }
          if (table === 'profiles') {
            return Promise.resolve({ data: { role: 'user' }, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        maybeSingle() {
          if (table === 'products') {
            return Promise.resolve({
              data: {
                id: PRODUCT_ID,
                store_id: productStoreId,
                name: 'Database Product',
                sku: 'DB-SKU',
                price_pkr: price,
                is_active: isActive,
                is_archived: false,
              },
              error: null,
            });
          }
          if (table === 'customers') return Promise.resolve({ data: null, error: null });
          return Promise.resolve({ data: null, error: null });
        },
        insert(row) {
          calls.push({ table, op: 'insert', row, filters: builder.filters });
          if (table === 'orders') {
            return {
              select() {
                return {
                  async single() {
                    return { data: { id: 'server-order-1', ...row }, error: null };
                  },
                };
              },
            };
          }
          return Promise.resolve({ error: table === 'order_items' ? itemError : null });
        },
        update(patch) {
          calls.push({ table, op: 'update', patch });
          return {
            async eq() {
              return { error: null };
            },
          };
        },
        delete() {
          calls.push({ table, op: 'delete' });
          return {
            async eq() {
              return { error: null };
            },
          };
        },
        async order() {
          return { data: [], error: null };
        },
      };
      return builder;
    },
  };
  return { client, calls };
}

test('merchant route stores database prices and rolls back a partial order write', async () => {
  const body = {
    customer_name: 'Muhammad Usman',
    customer_phone: '+92 300 1234567',
    shipping_address: 'House #42, Street 7, Sector F-8/2',
    city: 'Islamabad',
    shipping_fee_pkr: 250,
    items: [{ product_id: PRODUCT_ID, quantity: 2, unit_price_pkr: 1, name: 'Hacked' }],
  };
  const context = { params: Promise.resolve({ id: STORE_ID }) };

  const good = createMerchantClient();
  const ok = await handleMerchantOrderPost(
    jsonRequest(`https://app.example/api/stores/${STORE_ID}/orders`, body),
    context,
    { createClient: async () => good.client }
  );
  assert.equal(ok.status, 201);
  const orderInsert = good.calls.find((call) => call.table === 'orders' && call.op === 'insert');
  const itemInsert = good.calls.find((call) => call.table === 'order_items' && call.op === 'insert');
  assert.equal(orderInsert.row.subtotal_pkr, 19998);
  assert.equal(orderInsert.row.total_pkr, 20248);
  assert.equal(itemInsert.row[0].unit_price_pkr, 9999);
  assert.equal(itemInsert.row[0].name, 'Database Product');

  const foreign = createMerchantClient({ productStoreId: 'other-store' });
  const denied = await handleMerchantOrderPost(
    jsonRequest(`https://app.example/api/stores/${STORE_ID}/orders`, body),
    context,
    { createClient: async () => foreign.client }
  );
  assert.equal(denied.status, 403);

  const broken = createMerchantClient({ itemError: { message: 'insert failed' } });
  const failed = await handleMerchantOrderPost(
    jsonRequest(`https://app.example/api/stores/${STORE_ID}/orders`, body),
    context,
    { createClient: async () => broken.client }
  );
  assert.equal(failed.status, 500);
  assert.ok(broken.calls.some((call) => call.table === 'orders' && call.op === 'delete'), 'partial order must be rolled back');
});

test('checkout SQL remains the authoritative atomic order path', () => {
  const integrity = read('supabase/migrations/20261127010000_module8_order_integrity.sql');
  assert.ok(integrity.includes('uq_orders_store_idempotency_key'));
  assert.ok(integrity.includes('uq_orders_store_order_number'));

  const sql = read('supabase/migrations/20261127020000_module8_secure_order_rpcs.sql');
  const placement = sql.slice(
    sql.indexOf('function public.place_store_order'),
    sql.indexOf('function public.transition_store_order_status')
  );
  assert.ok(placement.includes('security definer'));
  assert.ok(placement.includes('and p.store_id = v_store_id'));
  assert.ok(placement.includes('and p.is_active = true'));
  assert.ok(placement.includes('and p.is_archived = false'));
  assert.ok(placement.includes('on conflict (store_id, idempotency_key)'));
  assert.match(placement, /v_product\.price_pkr::bigint \* v_qty/);
  assert.equal(/p_price|p_unit_price|client_price/.test(placement), false);
  assert.ok(placement.includes('insert into public.order_items'));
  assert.ok(placement.includes('insert into public.customers'));
});

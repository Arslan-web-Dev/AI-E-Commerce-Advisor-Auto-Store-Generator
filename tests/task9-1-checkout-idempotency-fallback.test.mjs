/**
 * Task 9.1 — checkout idempotency fallback when browser storage is missing,
 * blocked or throwing.
 *
 * Run: node --test tests/task9-1-checkout-idempotency-fallback.test.mjs
 *
 * These tests exercise the real helper and guest route modules with fake
 * storage and an injected Supabase RPC. No live browser or database is used.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/ts-loader.mjs';

const { NextRequest } = await import('next/server.js');
const {
  clearCheckoutAttemptKey,
  clearCheckoutCart,
  getCheckoutAttemptKey,
  getCheckoutStorage,
} = await import('../apps/backend/src/lib/store-management/checkout-attempt.ts');
const { handleGuestOrderPost } =
  await import('../apps/backend/src/lib/store-management/guest-order-route.ts');

const PRODUCT_ID = '123e4567-e89b-42d3-a456-426614174000';
const KEY_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;
const CART = [{ id: PRODUCT_ID, qty: 2 }];
const FORM = {
  customer_name: 'Ayesha Khan',
  phone: '+92 300 1234567',
  shipping_address: '12 Main Boulevard, Lahore',
  city: 'Lahore',
};
const VALID_ORDER_BODY = {
  ...FORM,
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

function throwingStorage() {
  return {
    getItem() {
      throw new Error('SecurityError: sessionStorage is unavailable');
    },
    setItem() {
      throw new Error('SecurityError: sessionStorage is unavailable');
    },
    removeItem() {
      throw new Error('SecurityError: sessionStorage is unavailable');
    },
  };
}

function jsonRequest(url, body, headers = {}) {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function createGuestRpc() {
  const calls = [];
  const created = [];

  const rpc = async (name, args) => {
    calls.push({ name, args });
    assert.equal(name, 'place_store_order');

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
    created.push({ key: args.p_idempotency_key, result });
    return { data: result, error: null };
  };

  return { rpc, calls, created };
}

async function postGuest(key, rpcBundle) {
  return handleGuestOrderPost(
    jsonRequest('https://app.example/api/storefront/boutique/orders', VALID_ORDER_BODY, {
      'Idempotency-Key': key,
    }),
    { params: Promise.resolve({ slug: 'boutique' }) },
    { createClient: async () => ({ rpc: rpcBundle.rpc }) }
  );
}

test('sessionStorage available: stable key is reused', () => {
  const storeId = 'store-task91-storage';
  const storage = memoryStorage();

  const first = getCheckoutAttemptKey(storage, storeId, CART, FORM);
  const second = getCheckoutAttemptKey(storage, storeId, CART, FORM);

  assert.match(first, KEY_PATTERN);
  assert.equal(second, first);
  assert.ok(storage.getItem(`store_checkout_attempt_${storeId}`), 'key should be persisted');
});

test('sessionStorage unavailable: in-memory fallback key is reused', () => {
  const storeId = 'store-task91-no-storage';

  assert.equal(getCheckoutStorage(), null, 'Node has no browser sessionStorage');

  const first = getCheckoutAttemptKey(null, storeId, CART, FORM);
  const retry = getCheckoutAttemptKey(null, storeId, CART, FORM);

  assert.match(first, KEY_PATTERN);
  assert.equal(retry, first, 'missing storage must not generate a fresh key per retry');
});

test('sessionStorage throws: checkout helpers stay safe and do not throw', () => {
  const storeId = 'store-task91-throwing';
  const storage = throwingStorage();

  let first;
  let retry;
  assert.doesNotThrow(() => {
    first = getCheckoutAttemptKey(storage, storeId, CART, FORM);
    retry = getCheckoutAttemptKey(storage, storeId, CART, FORM);
    clearCheckoutAttemptKey(storage, storeId);
    clearCheckoutCart(storage, storeId);
  });
  assert.equal(retry, first);
  assert.match(first, KEY_PATTERN);

  const removalFails = memoryStorage();
  removalFails.removeItem = () => {
    throw new Error('SecurityError: removal denied');
  };
  const beforeClear = getCheckoutAttemptKey(removalFails, 'store-task91-bad-remove', CART, FORM);
  clearCheckoutAttemptKey(removalFails, 'store-task91-bad-remove');
  const afterClear = getCheckoutAttemptKey(removalFails, 'store-task91-bad-remove', CART, FORM);
  assert.notEqual(afterClear, beforeClear, 'a completed attempt must not be replayed');
});

test('repeated submission uses the same key', () => {
  const storeId = 'store-task91-repeat';
  const storage = memoryStorage();

  const keys = Array.from({ length: 5 }, () => getCheckoutAttemptKey(storage, storeId, CART, FORM));
  assert.equal(new Set(keys).size, 1, 'all clicks in one attempt must share one key');
});

test('network failure retry reuses the same key and backend dedupes', async () => {
  const storeId = 'store-task91-network';
  const rpcBundle = createGuestRpc();
  const sentKeys = [];

  let response;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const key = getCheckoutAttemptKey(null, storeId, CART, FORM);
    sentKeys.push(key);

    try {
      const result = await postGuest(key, rpcBundle);
      if (attempt === 0) throw new Error('simulated lost response after the order was stored');
      response = result;
    } catch {
      // The form stays mounted; the next click must reuse the same key.
    }
  }

  assert.equal(sentKeys.length, 2);
  assert.equal(sentKeys[0], sentKeys[1]);
  assert.equal(response.status, 201);
  assert.equal((await response.json()).idempotent, true, 'retry must return the stored order');
  assert.equal(rpcBundle.created.length, 1, 'retry must not create a second order');
});

test('successful checkout clears the key, and cart cleanup cannot mask success', () => {
  const storeId = 'store-task91-success';
  const storage = memoryStorage();

  const first = getCheckoutAttemptKey(storage, storeId, CART, FORM);
  clearCheckoutAttemptKey(storage, storeId);
  assert.equal(storage.getItem(`store_checkout_attempt_${storeId}`), null);

  const next = getCheckoutAttemptKey(storage, storeId, CART, FORM);
  assert.notEqual(next, first, 'a completed attempt must not be reused');
  assert.doesNotThrow(() => clearCheckoutCart(throwingStorage(), storeId));
});

test('new checkout with edited delivery details gets a new key', () => {
  const storeId = 'store-task91-new-attempt';
  const storage = memoryStorage();

  const first = getCheckoutAttemptKey(storage, storeId, CART, FORM);
  const edited = getCheckoutAttemptKey(storage, storeId, CART, { ...FORM, city: 'Multan' });
  assert.notEqual(edited, first);
});

test('different carts get different keys', () => {
  const storeId = 'store-task91-carts';
  const storage = null;

  const first = getCheckoutAttemptKey(storage, storeId, CART, FORM);
  const changed = getCheckoutAttemptKey(storage, storeId, [{ id: PRODUCT_ID, qty: 3 }], FORM);
  assert.notEqual(changed, first);
});

test('different stores get different keys', () => {
  const storage = memoryStorage();

  const firstStore = getCheckoutAttemptKey(storage, 'store-task91-a', CART, FORM);
  const secondStore = getCheckoutAttemptKey(storage, 'store-task91-b', CART, FORM);
  assert.notEqual(secondStore, firstStore);
});

test('existing guest order API idempotency remains authoritative', async () => {
  const rpcBundle = createGuestRpc();

  const first = await postGuest('task91-api-key', rpcBundle);
  const second = await postGuest('task91-api-key', rpcBundle);

  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.equal((await first.json()).idempotent, false);
  assert.equal((await second.json()).idempotent, true);
  assert.equal(rpcBundle.created.length, 1);
});

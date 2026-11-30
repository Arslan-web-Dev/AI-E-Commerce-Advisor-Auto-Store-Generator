/** Stable idempotency key lifecycle for one guest checkout attempt. */

export const CHECKOUT_ATTEMPT_KEY_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;

export interface CheckoutAttemptStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface CheckoutAttemptCartItem {
  id: string;
  qty: number;
}

export interface CheckoutAttemptForm {
  customer_name: string;
  phone: string;
  shipping_address: string;
  city: string;
  notes?: string | null;
}

interface StoredCheckoutAttempt {
  fingerprint: string;
  key: string;
}

export function checkoutAttemptFingerprint(
  storeId: string,
  cart: CheckoutAttemptCartItem[],
  form: CheckoutAttemptForm
): string {
  const items = cart
    .map((item) => ({ id: String(item.id), qty: Number(item.qty) }))
    .sort((a, b) => a.id.localeCompare(b.id));

  return JSON.stringify({
    storeId,
    items,
    customer_name: String(form.customer_name ?? '').trim(),
    phone: String(form.phone ?? '').trim(),
    shipping_address: String(form.shipping_address ?? '').trim(),
    city: String(form.city ?? '').trim(),
    notes: String(form.notes ?? '').trim(),
  });
}

export function generateCheckoutAttemptKey(): string {
  const cryptoImpl = globalThis.crypto;
  if (cryptoImpl?.randomUUID) return cryptoImpl.randomUUID();
  if (cryptoImpl?.getRandomValues) {
    const bytes = cryptoImpl.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  throw new Error('A secure random generator is required for checkout idempotency keys.');
}

/**
 * Reuse the key while the store, cart and delivery details are unchanged.
 * Any meaningful edit produces a new key so a genuinely new checkout cannot
 * replay an earlier order.
 */
export function getCheckoutAttemptKey(
  storage: CheckoutAttemptStorage,
  storeId: string,
  cart: CheckoutAttemptCartItem[],
  form: CheckoutAttemptForm
): string {
  const fingerprint = checkoutAttemptFingerprint(storeId, cart, form);
  const storageKey = `store_checkout_attempt_${storeId}`;

  try {
    const raw = storage.getItem(storageKey);
    if (raw) {
      const stored = JSON.parse(raw) as Partial<StoredCheckoutAttempt>;
      if (
        stored?.fingerprint === fingerprint &&
        typeof stored.key === 'string' &&
        CHECKOUT_ATTEMPT_KEY_PATTERN.test(stored.key)
      ) {
        return stored.key;
      }
    }
  } catch {
    // Treat unreadable or corrupt attempt state as a new attempt.
  }

  const key = generateCheckoutAttemptKey();
  try {
    const next: StoredCheckoutAttempt = { fingerprint, key };
    storage.setItem(storageKey, JSON.stringify(next));
  } catch {
    // The key is still returned; the request remains valid without persistence.
  }
  return key;
}

export function clearCheckoutAttemptKey(storage: CheckoutAttemptStorage, storeId: string): void {
  try {
    storage.removeItem(`store_checkout_attempt_${storeId}`);
  } catch {
    // Nothing else to do; the cart has already been cleared by the caller.
  }
}

export function readLastCheckoutPhone(storage: CheckoutAttemptStorage, storeId: string): string {
  try {
    return storage.getItem(`store_last_order_phone_${storeId}`)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function rememberLastCheckoutPhone(
  storage: CheckoutAttemptStorage,
  storeId: string,
  phone: string
): void {
  try {
    storage.setItem(`store_last_order_phone_${storeId}`, phone.trim());
  } catch {
    // Phone is re-entered by the shopper if session storage is unavailable.
  }
}

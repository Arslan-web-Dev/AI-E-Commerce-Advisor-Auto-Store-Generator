/** Stable idempotency key lifecycle for one guest checkout attempt. */

export const CHECKOUT_ATTEMPT_KEY_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;

export interface CheckoutAttemptStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type OptionalCheckoutStorage = CheckoutAttemptStorage | null | undefined;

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

/**
 * Per-page fallback. Module state is scoped to the current browser document,
 * so it survives failed requests and storage errors without becoming a
 * long-lived browser identifier like localStorage or a cookie.
 */
const CHECKOUT_ATTEMPT_MEMORY = new Map<string, StoredCheckoutAttempt>();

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

/** Access sessionStorage defensively; browsers may deny storage access. */
export function getCheckoutStorage(): CheckoutAttemptStorage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function parseStoredAttempt(raw: string | null, fingerprint: string): StoredCheckoutAttempt | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredCheckoutAttempt>;
    if (
      parsed?.fingerprint === fingerprint &&
      typeof parsed.key === 'string' &&
      CHECKOUT_ATTEMPT_KEY_PATTERN.test(parsed.key)
    ) {
      return { fingerprint, key: parsed.key };
    }
  } catch {
    // Corrupt storage is treated as no stored attempt.
  }
  return null;
}

function isValidMemoryAttempt(
  value: StoredCheckoutAttempt | undefined,
  fingerprint: string
): value is StoredCheckoutAttempt {
  return (
    value?.fingerprint === fingerprint &&
    typeof value.key === 'string' &&
    CHECKOUT_ATTEMPT_KEY_PATTERN.test(value.key)
  );
}

/**
 * Reuse the key while the store, cart and delivery details are unchanged.
 * sessionStorage is preferred, but the module-level fallback keeps one key for
 * retries in the current page lifecycle when storage is missing or throws.
 */
export function getCheckoutAttemptKey(
  storage: OptionalCheckoutStorage,
  storeId: string,
  cart: CheckoutAttemptCartItem[],
  form: CheckoutAttemptForm
): string {
  const fingerprint = checkoutAttemptFingerprint(storeId, cart, form);
  const storageKey = `store_checkout_attempt_${storeId}`;

  let attempt: StoredCheckoutAttempt | null = null;
  try {
    attempt = parseStoredAttempt(storage?.getItem(storageKey) ?? null, fingerprint);
  } catch {
    // Fall through to the in-memory attempt for this page lifecycle.
  }

  if (!attempt) {
    const remembered = CHECKOUT_ATTEMPT_MEMORY.get(storeId);
    if (isValidMemoryAttempt(remembered, fingerprint)) attempt = remembered;
  }

  if (attempt) {
    CHECKOUT_ATTEMPT_MEMORY.set(storeId, attempt);
    return attempt.key;
  }

  attempt = { fingerprint, key: generateCheckoutAttemptKey() };
  CHECKOUT_ATTEMPT_MEMORY.set(storeId, attempt);
  try {
    storage?.setItem(storageKey, JSON.stringify(attempt));
  } catch {
    // The in-memory fallback still holds the key for this page lifecycle.
  }
  return attempt.key;
}

export function clearCheckoutAttemptKey(
  storage: OptionalCheckoutStorage,
  storeId: string
): void {
  const storageKey = `store_checkout_attempt_${storeId}`;
  CHECKOUT_ATTEMPT_MEMORY.delete(storeId);

  try {
    storage?.removeItem(storageKey);
  } catch {
    // If removal is blocked, invalidate any stale stored value so the next
    // checkout cannot replay a completed attempt from persistent storage.
    try {
      storage?.setItem(storageKey, JSON.stringify({ fingerprint: '', key: '' }));
    } catch {
      // Memory has already been cleared; nothing else can be done safely.
    }
  }
}

/** Cart cleanup is part of checkout completion and must not mask a success. */
export function clearCheckoutCart(storage: OptionalCheckoutStorage, storeId: string): void {
  try {
    storage?.removeItem(`store_cart_${storeId}`);
  } catch {
    // The order is already placed; storage cleanup is best-effort.
  }
}

export function readLastCheckoutPhone(storage: OptionalCheckoutStorage, storeId: string): string {
  try {
    return storage?.getItem(`store_last_order_phone_${storeId}`)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function rememberLastCheckoutPhone(
  storage: OptionalCheckoutStorage,
  storeId: string,
  phone: string
): void {
  try {
    storage?.setItem(`store_last_order_phone_${storeId}`, phone.trim());
  } catch {
    // Phone is re-entered by the shopper if session storage is unavailable.
  }
}

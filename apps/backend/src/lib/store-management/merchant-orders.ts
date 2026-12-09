/** Validation and server-authoritative pricing for authenticated merchant orders. */

import { GUEST_PHONE_PATTERN, GUEST_PRODUCT_ID_PATTERN } from './guest-checkout';

export const MAX_MERCHANT_LINE_ITEMS = 50;
export const MAX_MERCHANT_QUANTITY = 100;
export const MAX_MERCHANT_UNIT_PRICE_PKR = 10_000_000_000;
export const MAX_MERCHANT_SHIPPING_FEE_PKR = 1_000_000;
export const DEFAULT_MERCHANT_SHIPPING_FEE_PKR = 250;

export interface MerchantOrderItemInput {
  product_id?: unknown;
  quantity?: unknown;
}

export interface MerchantOrderPayload {
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  shipping_address: string;
  city: string;
  payment_method: 'cod' | 'card_mock';
  shipping_fee_pkr: number;
  notes: string | null;
  items: MerchantOrderItemInput[];
}

export interface MerchantProductRow {
  id: string;
  store_id: string;
  name: string;
  sku: string | null;
  price_pkr: number | string;
  stock?: number | string | null;
  is_active: boolean;
  is_archived: boolean;
}

export interface PricedMerchantItem {
  product_id: string;
  name: string;
  sku: string | null;
  unit_price_pkr: number;
  quantity: number;
  total_price_pkr: number;
}

type ValidationResult<T, S extends number = 400> =
  | { ok: true; value: T }
  | { ok: false; status: S; error: string };

function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function parseBoundedInteger(
  value: unknown,
  min: number,
  max: number
): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    return null;
  }
  return value;
}

export function validateMerchantShippingFee(value: unknown): ValidationResult<number> {
  if (value === undefined || value === null || value === '') {
    return { ok: true, value: DEFAULT_MERCHANT_SHIPPING_FEE_PKR };
  }
  const fee = parseBoundedInteger(value, 0, MAX_MERCHANT_SHIPPING_FEE_PKR);
  if (fee === null) {
    return { ok: false, status: 400, error: 'Invalid shipping fee.' };
  }
  return { ok: true, value: fee };
}

/** Client price, name and SKU fields are deliberately ignored. */
export function validateMerchantOrderPayload(raw: unknown): ValidationResult<MerchantOrderPayload> {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, status: 400, error: 'Invalid order request.' };
  }
  const body = raw as Record<string, unknown>;

  if (body.discount_pkr !== undefined || body.discount_percent !== undefined) {
    return { ok: false, status: 400, error: 'Discounts are not supported for merchant orders.' };
  }

  const customerName = trimmed(body.customer_name);
  const customerPhone = trimmed(body.customer_phone);
  const customerEmail = trimmed(body.customer_email);
  const shippingAddress = trimmed(body.shipping_address);
  const city = trimmed(body.city) || 'Lahore';
  const notes = trimmed(body.notes);

  if (customerName.length < 2 || customerName.length > 120) {
    return { ok: false, status: 400, error: 'Customer name must be 2-120 characters.' };
  }
  if (!GUEST_PHONE_PATTERN.test(customerPhone)) {
    return { ok: false, status: 400, error: 'Enter a valid phone number.' };
  }
  if (shippingAddress.length < 5 || shippingAddress.length > 300) {
    return { ok: false, status: 400, error: 'Shipping address must be 5-300 characters.' };
  }
  if (city.length < 2 || city.length > 80) {
    return { ok: false, status: 400, error: 'City must be 2-80 characters.' };
  }
  if (notes.length > 500) {
    return { ok: false, status: 400, error: 'Order notes must be at most 500 characters.' };
  }

  const paymentMethod = body.payment_method === 'card_mock' ? 'card_mock' : 'cod';
  const shipping = validateMerchantShippingFee(body.shipping_fee_pkr);
  if (!shipping.ok) return shipping;

  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > MAX_MERCHANT_LINE_ITEMS) {
    return { ok: false, status: 400, error: 'Order must contain between 1 and 50 items.' };
  }

  const items: MerchantOrderItemInput[] = [];
  const seen = new Set<string>();
  for (const rawItem of body.items) {
    if (!rawItem || typeof rawItem !== 'object') {
      return { ok: false, status: 400, error: 'Invalid order item.' };
    }
    const item = rawItem as Record<string, unknown>;
    const productId = trimmed(item.product_id);
    if (!GUEST_PRODUCT_ID_PATTERN.test(productId)) {
      return { ok: false, status: 400, error: 'Each item must reference a valid store product.' };
    }
    const quantity = parseBoundedInteger(item.quantity, 1, MAX_MERCHANT_QUANTITY);
    if (quantity === null) {
      return { ok: false, status: 400, error: 'Each quantity must be an integer from 1 to 100.' };
    }
    if (seen.has(productId)) {
      return { ok: false, status: 400, error: 'Duplicate products must be combined before checkout.' };
    }
    seen.add(productId);
    items.push({ product_id: productId, quantity });
  }

  return {
    ok: true,
    value: {
      customer_name: customerName,
      customer_phone: customerPhone,
      customer_email: customerEmail || null,
      shipping_address: shippingAddress,
      city,
      payment_method: paymentMethod,
      shipping_fee_pkr: shipping.value,
      notes: notes || null,
      items,
    },
  };
}

/** Price every line from rows already fetched with a store_id filter. */
export function priceMerchantItems(
  items: MerchantOrderItemInput[],
  products: MerchantProductRow[],
  storeId: string
): ValidationResult<{ items: PricedMerchantItem[]; subtotal_pkr: number }, 400 | 403 | 409> {
  const productById = new Map(products.map((product) => [product.id, product]));
  const priced: PricedMerchantItem[] = [];
  let subtotalPkr = 0;

  for (const item of items) {
    const productId = trimmed(item.product_id);
    const quantity = parseBoundedInteger(item.quantity, 1, MAX_MERCHANT_QUANTITY);
    const product = productById.get(productId);

    if (quantity === null || !product) {
      return { ok: false, status: 400, error: 'An item is no longer available.' };
    }
    if (product.store_id !== storeId || !product.is_active || product.is_archived) {
      return { ok: false, status: 403, error: 'An item does not belong to this store or is unavailable.' };
    }
    if (product.stock !== undefined && product.stock !== null) {
      const available = Number(product.stock);
      if (!Number.isFinite(available) || available < quantity) {
        return { ok: false, status: 409, error: `Insufficient stock for ${product.name}.` };
      }
    }

    const unitPrice = parseBoundedInteger(
      typeof product.price_pkr === 'number' ? product.price_pkr : Number(product.price_pkr),
      0,
      MAX_MERCHANT_UNIT_PRICE_PKR
    );
    if (unitPrice === null) {
      return { ok: false, status: 400, error: 'An item has an invalid stored price.' };
    }

    const totalPricePkr = unitPrice * quantity;
    subtotalPkr += totalPricePkr;
    priced.push({
      product_id: product.id,
      name: product.name,
      sku: product.sku,
      unit_price_pkr: unitPrice,
      quantity,
      total_price_pkr: totalPricePkr,
    });
  }

  return { ok: true, value: { items: priced, subtotal_pkr: subtotalPkr } };
}

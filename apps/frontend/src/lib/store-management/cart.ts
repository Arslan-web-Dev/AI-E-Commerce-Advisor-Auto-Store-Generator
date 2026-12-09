export const MAX_CART_QUANTITY = 100;

export interface CartItem {
  id: string;
  name: string;
  price_pkr: number;
  images: string[];
  qty: number;
}

export interface LiveStoreProduct {
  id: string;
  name: string;
  price_pkr: number;
  images?: string[] | null;
  stock: number;
  is_active?: boolean;
  is_archived?: boolean;
}

export interface ReconciledCartItem {
  item: CartItem;
  liveStock: number | null;
  available: boolean;
  exceedsStock: boolean;
  outOfStock: boolean;
  issue: string | null;
}

export function clampQuantity(quantity: number, maxStock?: number | null): number {
  if (!Number.isFinite(quantity)) return 1;
  const floored = Math.floor(quantity);
  if (floored < 1) return 0;
  const cap =
    typeof maxStock === 'number' && Number.isFinite(maxStock)
      ? Math.max(0, Math.min(MAX_CART_QUANTITY, Math.floor(maxStock)))
      : MAX_CART_QUANTITY;
  return Math.min(floored, cap);
}

export function addCartItemWithStockLimit(
  cart: readonly CartItem[],
  product: { id: string; name: string; price_pkr: number; images: string[] },
  requestedQty: number,
  maxStock: number,
): {
  cart: CartItem[];
  addedQty: number;
  limitReached: boolean;
  message: string | null;
} {
  const safeMax = Math.max(0, Math.min(MAX_CART_QUANTITY, Math.floor(maxStock)));
  if (safeMax <= 0) {
    return {
      cart: [...cart],
      addedQty: 0,
      limitReached: true,
      message: `${product.name} is currently out of stock.`,
    };
  }

  const desired = Math.max(1, Math.floor(requestedQty || 1));
  const nextCart = cart.map((entry) => ({ ...entry }));
  const existing = nextCart.find((entry) => entry.id === product.id);
  const currentQty = existing ? Math.max(0, Math.floor(existing.qty || 0)) : 0;
  const remaining = Math.max(0, safeMax - currentQty);

  if (remaining <= 0) {
    return {
      cart: nextCart,
      addedQty: 0,
      limitReached: true,
      message: `Maximum available stock (${safeMax}) is already in your cart.`,
    };
  }

  const addedQty = Math.min(desired, remaining);
  if (existing) {
    existing.qty = currentQty + addedQty;
    existing.name = product.name;
    existing.price_pkr = product.price_pkr;
    existing.images = product.images;
  } else {
    nextCart.push({
      id: product.id,
      name: product.name,
      price_pkr: product.price_pkr,
      images: product.images,
      qty: addedQty,
    });
  }

  const limitReached = addedQty < desired;
  return {
    cart: nextCart,
    addedQty,
    limitReached,
    message: limitReached
      ? `Only ${safeMax} unit(s) available in stock; cart quantity adjusted to ${currentQty + addedQty}.`
      : null,
  };
}

export function updateCartItemQty(
  cart: readonly CartItem[],
  productId: string,
  nextQty: number,
  maxStock?: number | null,
): { cart: CartItem[]; clamped: boolean } {
  if (!Number.isFinite(nextQty) || Math.floor(nextQty) < 1) {
    return { cart: cart.filter((item) => item.id !== productId), clamped: false };
  }
  const desired = Math.floor(nextQty);
  const effectiveMax =
    typeof maxStock === 'number' && Number.isFinite(maxStock)
      ? Math.max(0, Math.min(MAX_CART_QUANTITY, Math.floor(maxStock)))
      : MAX_CART_QUANTITY;

  if (effectiveMax <= 0) {
    return { cart: [...cart], clamped: true };
  }

  const bounded = Math.min(desired, effectiveMax);
  return {
    cart: cart.map((item) => (item.id === productId ? { ...item, qty: bounded } : item)),
    clamped: bounded < desired,
  };
}

export function reconcileCartWithProducts(
  cart: readonly CartItem[],
  liveProducts: readonly LiveStoreProduct[],
): {
  items: ReconciledCartItem[];
  hasBlockingIssues: boolean;
} {
  const byId = new Map(liveProducts.map((product) => [product.id, product]));
  let hasBlockingIssues = false;

  const items: ReconciledCartItem[] = cart.map((item) => {
    const live = byId.get(item.id);
    if (!live || live.is_active === false || live.is_archived === true) {
      hasBlockingIssues = true;
      return {
        item,
        liveStock: 0,
        available: false,
        exceedsStock: true,
        outOfStock: true,
        issue: 'This product is no longer available. Remove it before checkout.',
      };
    }

    const stock = Math.max(0, Math.floor(Number(live.stock ?? 0)));
    const refreshedItem: CartItem = {
      ...item,
      name: live.name,
      price_pkr: Number(live.price_pkr),
      images: Array.isArray(live.images) ? live.images : item.images,
    };

    if (stock <= 0) {
      hasBlockingIssues = true;
      return {
        item: refreshedItem,
        liveStock: 0,
        available: false,
        exceedsStock: true,
        outOfStock: true,
        issue: 'Out of stock. Remove this item before checkout.',
      };
    }

    if (item.qty > stock) {
      hasBlockingIssues = true;
      return {
        item: refreshedItem,
        liveStock: stock,
        available: true,
        exceedsStock: true,
        outOfStock: false,
        issue: `Only ${stock} unit(s) currently in stock. Reduce quantity to proceed.`,
      };
    }

    if (item.qty > MAX_CART_QUANTITY) {
      hasBlockingIssues = true;
      return {
        item: refreshedItem,
        liveStock: stock,
        available: true,
        exceedsStock: true,
        outOfStock: false,
        issue: `Maximum ${MAX_CART_QUANTITY} units per item allowed.`,
      };
    }

    return {
      item: refreshedItem,
      liveStock: stock,
      available: true,
      exceedsStock: false,
      outOfStock: false,
      issue: null,
    };
  });

  return { items, hasBlockingIssues };
}

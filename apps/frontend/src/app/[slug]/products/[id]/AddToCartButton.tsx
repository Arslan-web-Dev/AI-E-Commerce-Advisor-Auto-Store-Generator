'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  addCartItemWithStockLimit,
  MAX_CART_QUANTITY,
  type CartItem,
} from '@/lib/store-management/cart';

interface ProductInfo {
  id: string;
  name: string;
  price_pkr: number;
  images: string[];
}

interface Props {
  product: ProductInfo;
  storeId: string;
  storeSlug: string;
  inStock: boolean;
  maxStock?: number;
  primary: string;
  bg: string;
  radius: string;
}

export default function AddToCartButton({
  product,
  storeId,
  storeSlug,
  inStock,
  maxStock = MAX_CART_QUANTITY,
  primary,
  bg,
  radius,
}: Props) {
  const router = useRouter();
  const safeMax = Math.max(0, Math.min(MAX_CART_QUANTITY, Math.floor(maxStock)));
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const addToCart = (): boolean => {
    try {
      const key = `store_cart_${storeId}`;
      const existingCart: CartItem[] = JSON.parse(sessionStorage.getItem(key) || '[]');
      const result = addCartItemWithStockLimit(existingCart, product, qty, safeMax);
      sessionStorage.setItem(key, JSON.stringify(result.cart));
      setNotice(result.message);
      if (result.addedQty > 0) {
        setAdded(true);
        setTimeout(() => setAdded(false), 2000);
      }
      const badge = document.getElementById('cart-count-badge');
      if (badge) {
        const total = result.cart.reduce((s, i) => s + (i.qty || 0), 0);
        badge.textContent = `(${total})`;
        badge.style.display = total > 0 ? 'inline' : 'none';
      }
      return result.addedQty > 0 || !result.limitReached;
    } catch (e) {
      console.error(e);
      return false;
    }
  };

  if (!inStock || safeMax <= 0) {
    return (
      <button disabled style={{ padding: '0.75rem 2rem', borderRadius: radius, backgroundColor: '#333', color: '#888', cursor: 'not-allowed', fontSize: '1rem', fontWeight: 700, border: 'none' }}>
        Out of Stock
      </button>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
      <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', border: `1px solid ${primary}`, borderRadius: radius, overflow: 'hidden' }}>
          <button
            type="button"
            onClick={() => setQty((q) => Math.max(1, q - 1))}
            style={{ padding: '0.5rem 0.875rem', backgroundColor: 'transparent', border: 'none', cursor: 'pointer', color: primary, fontSize: '1.25rem', fontWeight: 700 }}
          >
            −
          </button>
          <span style={{ padding: '0.5rem 1rem', fontSize: '1rem', fontWeight: 700, lineHeight: 2 }}>{qty}</span>
          <button
            type="button"
            disabled={qty >= safeMax}
            onClick={() => setQty((q) => Math.min(safeMax, q + 1))}
            style={{
              padding: '0.5rem 0.875rem',
              backgroundColor: 'transparent',
              border: 'none',
              cursor: qty >= safeMax ? 'not-allowed' : 'pointer',
              opacity: qty >= safeMax ? 0.4 : 1,
              color: primary,
              fontSize: '1.25rem',
              fontWeight: 700,
            }}
          >
            +
          </button>
        </div>
        <button
          type="button"
          onClick={addToCart}
          style={{
            padding: '0.75rem 2rem',
            borderRadius: radius,
            backgroundColor: added ? '#4edea3' : primary,
            color: bg,
            border: 'none',
            cursor: 'pointer',
            fontSize: '1rem',
            fontWeight: 700,
            transition: 'background-color 0.2s',
          }}
        >
          {added ? '✓ Added to Cart' : 'Add to Cart'}
        </button>
        <button
          type="button"
          onClick={() => {
            addToCart();
            router.push(`/${storeSlug}/cart`);
          }}
          style={{
            padding: '0.75rem 2rem',
            borderRadius: radius,
            backgroundColor: 'transparent',
            color: primary,
            border: `1px solid ${primary}`,
            cursor: 'pointer',
            fontSize: '1rem',
            fontWeight: 700,
          }}
        >
          Buy Now
        </button>
      </div>
      {notice && (
        <p style={{ fontSize: '0.8rem', color: '#fbbf24', margin: 0 }}>{notice}</p>
      )}
    </div>
  );
}

'use client';

import { useState, useEffect, useMemo } from 'react';
import Image from 'next/image';
import { useParams, useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/api/client';
import {
  reconcileCartWithProducts,
  updateCartItemQty,
  type CartItem,
  type LiveStoreProduct,
} from '@/lib/store-management/cart';

export default function CartPage() {
  const params = useParams();
  const router = useRouter();
  const slug = params?.slug as string;

  const [storeId, setStoreId] = useState<string | null>(null);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [liveProducts, setLiveProducts] = useState<LiveStoreProduct[] | null>(null);
  const [stockNotice, setStockNotice] = useState<string | null>(null);
  const [primary, setPrimary] = useState('#4edea3');
  const [bg, setBg] = useState('#0b1326');
  const [radius, setRadius] = useState('0.5rem');

  useEffect(() => {
    const timer = setTimeout(() => {
      const container = document.querySelector('[data-store-id]') as HTMLElement;
      if (container) {
        const id = container.dataset.storeId!;
        setStoreId(id);
        try {
          const stored = JSON.parse(sessionStorage.getItem(`store_cart_${id}`) || '[]');
          setCart(Array.isArray(stored) ? stored : []);
        } catch {}
      }
      const root = getComputedStyle(document.documentElement);
      setPrimary(root.getPropertyValue('--store-primary').trim() || '#4edea3');
      setBg(root.getPropertyValue('--store-bg').trim() || '#0b1326');
      setRadius(root.getPropertyValue('--store-radius').trim() || '0.5rem');
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!slug) return;
    let active = true;
    (async () => {
      try {
        const res = await apiFetch(`/api/storefront/${encodeURIComponent(slug)}/products?limit=100`, {
          auth: false,
        });
        if (!res.ok || !active) return;
        const data = await res.json();
        if (active && Array.isArray(data?.products)) {
          setLiveProducts(data.products as LiveStoreProduct[]);
        }
      } catch {
        // Server checkout still performs authoritative live stock/price validation.
      }
    })();
    return () => {
      active = false;
    };
  }, [slug]);

  const reconciled = useMemo(() => {
    if (!liveProducts) {
      return {
        items: cart.map((item) => ({
          item,
          liveStock: null,
          available: true,
          exceedsStock: false,
          outOfStock: false,
          issue: null,
        })),
        hasBlockingIssues: false,
      };
    }
    return reconcileCartWithProducts(cart, liveProducts);
  }, [cart, liveProducts]);

  const save = (newCart: CartItem[]) => {
    if (!storeId) return;
    setCart(newCart);
    sessionStorage.setItem(`store_cart_${storeId}`, JSON.stringify(newCart));
    const badge = document.getElementById('cart-count-badge');
    if (badge) {
      const total = newCart.reduce((s, i) => s + i.qty, 0);
      if (total > 0) { badge.textContent = `(${total})`; badge.style.display = 'inline'; }
      else badge.style.display = 'none';
    }
  };

  const updateQty = (id: string, qty: number, liveStock: number | null) => {
    const { cart: nextCart, clamped } = updateCartItemQty(cart, id, qty, liveStock);
    setStockNotice(
      clamped && typeof liveStock === 'number'
        ? `Maximum available stock (${liveStock}) reached for this item.`
        : null,
    );
    save(nextCart);
  };

  const removeItem = (id: string) => {
    setStockNotice(null);
    save(cart.filter((i) => i.id !== id));
  };

  const subtotal = reconciled.items.reduce((s, entry) => s + entry.item.price_pkr * entry.item.qty, 0);

  return (
    <div>
      <div className="relative overflow-hidden rounded-2xl border mb-8 min-h-[120px]" style={{ borderColor: 'var(--border, #2d3449)', background: 'var(--surface, #131b2e)' }}>
        <Image src="/images/store-ecommerce.jpg" alt="" fill sizes="100vw" className="object-cover opacity-15" />
        <div className="absolute inset-0" style={{ background: 'linear-gradient(90deg, rgba(11,19,38,0.92) 20%, rgba(11,19,38,0.55) 100%)' }} />
        <div className="relative p-6 md:p-8">
          <p className="text-[11px] uppercase tracking-widest font-semibold" style={{ color: 'var(--primary, #4edea3)' }}>Storefront</p>
          <h1 className="text-2xl md:text-3xl font-bold mt-1" style={{ color: 'var(--text, #dae2fd)' }}>Your Cart</h1>
          <p className="text-sm mt-2" style={{ color: 'var(--muted, #bbcabf)' }}>Review your selected items before checkout.</p>
        </div>
      </div>
      <h1 style={{ fontSize: '1.75rem', fontWeight: 800, marginBottom: '1.5rem' }}>Shopping Cart</h1>

      {stockNotice && (
        <div style={{ padding: '0.75rem 1rem', borderRadius: radius, border: '1px solid #f59e0b88', backgroundColor: '#f59e0b18', color: '#fbbf24', marginBottom: '1rem', fontSize: '0.875rem' }}>
          {stockNotice}
        </div>
      )}

      {cart.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '4rem' }}>
          <div style={{ fontSize: '4rem', marginBottom: '1rem' }}>🛒</div>
          <p style={{ opacity: 0.6, marginBottom: '1.5rem' }}>Your cart is empty.</p>
          <a href={`/${slug}/catalogue`} style={{ color: primary, textDecoration: 'underline', fontWeight: 600 }}>
            Continue Shopping
          </a>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '1.5rem' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {reconciled.items.map(({ item, liveStock, issue }) => {
              const atCap = typeof liveStock === 'number' && item.qty >= liveStock;
              return (
                <div
                  key={item.id}
                  style={{
                    display: 'flex',
                    gap: '1rem',
                    padding: '1rem',
                    border: `1px solid ${issue ? '#ef444488' : `${primary}22`}`,
                    borderRadius: radius,
                    backgroundColor: '#171f33',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ width: '72px', height: '72px', borderRadius: '0.375rem', overflow: 'hidden', backgroundColor: '#0d1829', flexShrink: 0, position: 'relative' }}>
                    {item.images?.[0] ? (
                      <Image src={item.images[0]} alt={item.name} fill unoptimized sizes="72px" style={{ objectFit: 'cover' }} />
                    ) : (
                      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: 0.4 }}>🛍️</div>
                    )}
                  </div>
                  <div style={{ flex: 1 }}>
                    <p style={{ fontWeight: 700, marginBottom: '0.25rem' }}>{item.name}</p>
                    <p style={{ color: primary, fontWeight: 800 }}>PKR {(item.price_pkr || 0).toLocaleString('en-PK')}</p>
                    {typeof liveStock === 'number' && liveStock > 0 && (
                      <p style={{ fontSize: '0.75rem', opacity: 0.7, marginTop: '0.25rem' }}>{liveStock} in stock</p>
                    )}
                    {issue && (
                      <p style={{ fontSize: '0.8rem', color: '#fca5a5', marginTop: '0.25rem' }}>{issue}</p>
                    )}
                  </div>
                  <div style={{ display: 'flex', border: `1px solid ${primary}`, borderRadius: radius, overflow: 'hidden' }}>
                    <button onClick={() => updateQty(item.id, item.qty - 1, liveStock)} style={{ padding: '0.3rem 0.6rem', backgroundColor: 'transparent', border: 'none', cursor: 'pointer', color: primary, fontWeight: 700 }}>−</button>
                    <span style={{ padding: '0.3rem 0.75rem', lineHeight: 1.8, fontWeight: 700 }}>{item.qty}</span>
                    <button
                      disabled={atCap}
                      onClick={() => updateQty(item.id, item.qty + 1, liveStock)}
                      style={{ padding: '0.3rem 0.6rem', backgroundColor: 'transparent', border: 'none', cursor: atCap ? 'not-allowed' : 'pointer', opacity: atCap ? 0.4 : 1, color: primary, fontWeight: 700 }}
                    >
                      +
                    </button>
                  </div>
                  <p style={{ fontWeight: 700, minWidth: '120px', textAlign: 'right' }}>
                    PKR {(item.price_pkr * item.qty).toLocaleString('en-PK')}
                  </p>
                  <button onClick={() => removeItem(item.id)} style={{ padding: '0.3rem 0.6rem', backgroundColor: 'transparent', border: `1px solid #ff444488`, borderRadius: '0.25rem', cursor: 'pointer', color: '#ff4444', fontSize: '0.75rem' }}>Remove</button>
                </div>
              );
            })}
          </div>

          <div style={{ padding: '1.5rem', border: `1px solid ${primary}22`, borderRadius: radius, backgroundColor: '#171f33', maxWidth: '400px', marginLeft: 'auto', width: '100%' }}>
            <h2 style={{ fontSize: '1.125rem', fontWeight: 700, marginBottom: '1rem' }}>Order Summary</h2>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
              <span>Subtotal ({reconciled.items.reduce((s, entry) => s + entry.item.qty, 0)} items)</span>
              <span style={{ fontWeight: 700 }}>PKR {subtotal.toLocaleString('en-PK')}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1rem', opacity: 0.7, fontSize: '0.875rem' }}>
              <span>Delivery</span>
              <span>COD (pay on arrival)</span>
            </div>
            <div style={{ borderTop: `1px solid ${primary}33`, paddingTop: '1rem', display: 'flex', justifyContent: 'space-between', marginBottom: '1.5rem' }}>
              <span style={{ fontWeight: 800, fontSize: '1.125rem' }}>Total</span>
              <span style={{ fontWeight: 800, fontSize: '1.125rem', color: primary }}>PKR {subtotal.toLocaleString('en-PK')}</span>
            </div>
            <button
              disabled={reconciled.hasBlockingIssues}
              onClick={() => router.push(`/${slug}/checkout`)}
              style={{
                width: '100%',
                padding: '0.875rem',
                backgroundColor: reconciled.hasBlockingIssues ? '#475569' : primary,
                color: reconciled.hasBlockingIssues ? '#cbd5e1' : bg,
                border: 'none',
                borderRadius: radius,
                fontSize: '1rem',
                fontWeight: 700,
                cursor: reconciled.hasBlockingIssues ? 'not-allowed' : 'pointer',
              }}
            >
              {reconciled.hasBlockingIssues ? 'Resolve Stock Issues to Checkout' : 'Proceed to Checkout →'}
            </button>
            <a href={`/${slug}/catalogue`} style={{ display: 'block', textAlign: 'center', marginTop: '0.75rem', color: primary, fontSize: '0.875rem' }}>
              Continue Shopping
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

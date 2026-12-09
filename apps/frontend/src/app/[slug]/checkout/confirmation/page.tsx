'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { apiFetch } from '@/lib/api/client';
import {
  buildOrderLookupUrl,
  confirmationState,
  normalizeOrderNumber,
  parseOrderLookupPayload,
  type ConfirmationState,
} from '@/lib/store-management/order-confirmation';
import { readLastCheckoutPhone } from '@/lib/store-management/checkout-attempt';

export default function OrderConfirmationPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const slug = params?.slug as string;
  const orderNumber = normalizeOrderNumber(searchParams?.get('order'));

  const [phone, setPhone] = useState('');
  const [state, setState] = useState<ConfirmationState>(
    orderNumber ? { kind: 'awaiting_phone' } : { kind: 'missing_order' }
  );

  const primary = 'var(--store-primary, #4edea3)';
  const radius = 'var(--store-radius, 0.5rem)';

  const verifyOrder = useCallback(
    async (targetOrder: string, targetPhone: string) => {
      if (!targetOrder || !targetPhone.trim()) {
        setState(confirmationState(targetOrder, targetPhone, { ok: false, status: 400 }));
        return;
      }

      setState({ kind: 'loading' });
      try {
        const res = await apiFetch(buildOrderLookupUrl(slug, targetOrder, targetPhone), { auth: false });
        if (!res.ok) {
          setState(confirmationState(targetOrder, targetPhone, { ok: false, status: res.status }));
          return;
        }
        const payload = await res.json().catch(() => null);
        const order = parseOrderLookupPayload(payload);
        setState(
          order
            ? confirmationState(targetOrder, targetPhone, { ok: true, order })
            : confirmationState(targetOrder, targetPhone, { ok: false, status: 500 })
        );
      } catch {
        setState(confirmationState(targetOrder, targetPhone, { ok: false, status: 503 }));
      }
    },
    [slug]
  );

  useEffect(() => {
    if (!orderNumber) return;

    const timer = setTimeout(() => {
      const container = document.querySelector('[data-store-id]') as HTMLElement | null;
      const storeId = container?.dataset.storeId ?? '';
      const savedPhone = storeId ? readLastCheckoutPhone(sessionStorage, storeId) : '';
      if (savedPhone) {
        setPhone(savedPhone);
        void verifyOrder(orderNumber, savedPhone);
      } else {
        setState({ kind: 'awaiting_phone' });
      }
    }, 0);

    return () => clearTimeout(timer);
  }, [orderNumber, verifyOrder]);

  const shell = (content: React.ReactNode) => (
    <div style={{ maxWidth: '600px', margin: '0 auto', textAlign: 'center', paddingTop: '3rem' }}>
      {content}
      <a
        href={`/${slug}`}
        style={{
          display: 'inline-block',
          marginTop: '2rem',
          padding: '0.75rem 2rem',
          backgroundColor: primary,
          color: 'var(--store-bg, #0b1326)',
          borderRadius: radius,
          textDecoration: 'none',
          fontWeight: 700,
          fontSize: '1rem',
        }}
      >
        Continue Shopping
      </a>
    </div>
  );

  if (!orderNumber || state.kind === 'missing_order') {
    return shell(
      <div>
        <h1 style={{ fontSize: '1.75rem', fontWeight: 800, marginBottom: '1rem' }}>Order verification</h1>
        <p style={{ opacity: 0.85 }}>No order was supplied. Create an order before opening confirmation.</p>
      </div>
    );
  }

  if (state.kind === 'not_found') {
    return shell(
      <div>
        <h1 style={{ fontSize: '1.75rem', fontWeight: 800, marginBottom: '1rem' }}>Order not verified</h1>
        <p style={{ opacity: 0.85 }}>
          We could not verify order #{orderNumber} with that phone number. Please check both values.
        </p>
      </div>
    );
  }

  if (state.kind === 'error') {
    return shell(
      <div>
        <h1 style={{ fontSize: '1.75rem', fontWeight: 800, marginBottom: '1rem' }}>Verification unavailable</h1>
        <p style={{ opacity: 0.85 }}>Order verification is temporarily unavailable. Please try again.</p>
      </div>
    );
  }

  if (state.kind === 'awaiting_phone' || state.kind === 'loading') {
    return shell(
      <div>
        <h1 style={{ fontSize: '1.75rem', fontWeight: 800, marginBottom: '1rem' }}>Verify your order</h1>
        <p style={{ fontSize: '1rem', opacity: 0.85, marginBottom: '1.5rem' }}>
          Enter the phone number used at checkout to confirm order #{orderNumber}.
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (orderNumber) void verifyOrder(orderNumber, phone);
          }}
          style={{ display: 'grid', gap: '0.75rem', maxWidth: '360px', margin: '0 auto', textAlign: 'left' }}
        >
          <input
            required
            type="tel"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            placeholder="03XX-XXXXXXX"
            pattern="[0-9+\-\s()]{7,20}"
            style={{
              width: '100%',
              padding: '0.75rem 1rem',
              border: `1px solid ${primary}44`,
              borderRadius: radius,
              backgroundColor: '#0d1829',
              color: 'inherit',
              fontSize: '1rem',
              boxSizing: 'border-box',
            }}
          />
          <button
            type="submit"
            disabled={state.kind === 'loading'}
            style={{
              padding: '0.75rem 1rem',
              backgroundColor: state.kind === 'loading' ? '#888' : primary,
              color: 'var(--store-bg, #0b1326)',
              border: 'none',
              borderRadius: radius,
              fontWeight: 700,
              cursor: state.kind === 'loading' ? 'not-allowed' : 'pointer',
            }}
          >
            {state.kind === 'loading' ? 'Verifying...' : 'Verify Order'}
          </button>
        </form>
      </div>
    );
  }

  const { order } = state;
  return shell(
    <div>
      <div style={{ fontSize: '5rem', marginBottom: '1.5rem' }}>✅</div>
      <h1 style={{ fontSize: '2rem', fontWeight: 800, color: primary, marginBottom: '1rem' }}>Order Placed!</h1>
      <p style={{ fontSize: '1.125rem', opacity: 0.85, marginBottom: '0.5rem' }}>
        Thank you. This order was verified with your phone number:
      </p>
      <div
        style={{
          display: 'inline-block',
          padding: '0.75rem 2rem',
          border: `2px solid ${primary}`,
          borderRadius: radius,
          fontSize: '1.5rem',
          fontWeight: 800,
          letterSpacing: '0.1em',
          margin: '1rem 0 2rem',
          color: primary,
        }}
      >
        #{order.order_number}
      </div>
      <div
        style={{
          padding: '1.25rem',
          borderRadius: radius,
          backgroundColor: `var(--store-primary, #4edea3)11`,
          border: '1px solid var(--store-primary, #4edea3)33',
          marginBottom: '2rem',
          textAlign: 'left',
          display: 'grid',
          gap: '0.5rem',
        }}
      >
        <div><strong>Status:</strong> {order.status}</div>
        <div><strong>Estimated total:</strong> PKR {Number(order.estimated_total_pkr).toLocaleString('en-PK')}</div>
        <div><strong>Customer:</strong> {order.customer_name}</div>
      </div>
      <p style={{ opacity: 0.75, fontSize: '0.875rem' }}>
        Refreshing this page only re-verifies the order; it never creates another one.
      </p>
    </div>
  );
}

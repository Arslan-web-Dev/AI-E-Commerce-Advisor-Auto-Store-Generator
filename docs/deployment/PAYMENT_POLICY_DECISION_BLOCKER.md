# Payment Policy Decision Blocker

- **Date:** 2026-12-09
- **Phase:** 3
- **User Decision:** `Store payment policy = UNDECIDED`
- **Status:** **BLOCKED — PRODUCT DECISION REQUIRED**
- **Code Change Statement:** **No payment behavior, checkout validation, database constraint, or payment provider setting was changed during Phase 3.**

---

## 1. Previous vs Newly Verified Findings

- **Previous finding (Phase 2):** Identified `supabase/migrations/20261123020000_enforce_cod_only_orders.sql` on unmerged branch `feat/complete-fyp-modules` as requiring an explicit policy decision before any port.
- **Newly verified finding (Phase 3):** Inspected frontend checkout (`apps/frontend/src/app/[slug]/checkout/page.tsx`), backend payment routes (`apps/backend/src/app/api/stores/[id]/payments/route.ts`, `apps/backend/src/lib/store-management/payments.ts`), guest order RPC (`supabase/migrations/20261127020000_module8_secure_order_rpcs.sql`), and base store schema (`supabase/migrations/20261006060000_module8_store_management_schema.sql`). Verified that the system currently exhibits a **split state** between schema/settings capability (multi-method flags) and guest checkout execution (COD only).

---

## 2. Current Payment Behavior (Code & Schema Evidence)

| Component | File / DB Object | Current Observed Behavior | Live Status |
|---|---|---|---|
| **Database `orders` schema** | `supabase/migrations/20261006060000_module8_store_management_schema.sql#L67` | `payment_method text not null default 'cod' check (payment_method in ('cod', 'stripe', 'paypal', 'card_mock'))` | Schema permits 4 values |
| **Database `store_payment_settings`** | `supabase/migrations/20261006060000_module8_store_management_schema.sql#L151-L162` | Columns: `cod_enabled` (default `true`), `stripe_enabled` (default `false`), `stripe_account_id`, `paypal_enabled` (default `false`), `paypal_email` | Persisted per store |
| **Guest checkout RPC (`place_store_order`)** | `supabase/migrations/20261127020000_module8_secure_order_rpcs.sql#L297-L315` | Hardcodes `payment_method = 'cod'` on guest order insert; does not accept a payment gateway token or redirect to an external payment gateway | Operational for COD in SQL (unverified live) |
| **Merchant order API** | `apps/backend/src/app/api/stores/[id]/orders/route.ts` | Uses `create_merchant_store_order` / server-priced COD checkout validation | COD path only |
| **Payment settings API** | `apps/backend/src/app/api/stores/[id]/payments/route.ts` | `GET` returns `settings` + `getStorePaymentProviders(settings)`. `PATCH` allows owners/admins to update `cod_enabled`, `stripe_enabled`, `stripe_account_id`, `notes` | Metadata/toggle persistence only |
| **Provider catalog helper** | `apps/backend/src/lib/store-management/payments.ts#L13-L68` | - `cod`: `active` when `settings?.cod_enabled !== false` (PKR)<br>- `stripe`: `not_configured` unless `process.env.STRIPE_SECRET_KEY && settings?.stripe_account_id`<br>- `paypal`: `unsupported` ("Unsupported for domestic Pakistani Rupee (PKR) transactions without international entity.")<br>- `easypaisa_jazzcash`: `not_configured` ("Planned for future local gateway module") | **No Stripe/PayPal/Wallet payment SDK, webhook handler, or checkout intent endpoint exists** |
| **Frontend checkout UI** | `apps/frontend/src/app/[slug]/checkout/page.tsx` | Submits customer details + cart items to `POST /api/storefront/[slug]/orders` with `Idempotency-Key`; no card form or online payment flow | COD UI only |

---

## 3. Exact Impact of Unported `20261123020000_enforce_cod_only_orders.sql`

On `feat/complete-fyp-modules`, commit `c2091d9` + `c3c6112` adds `supabase/migrations/20261123020000_enforce_cod_only_orders.sql`:
1. Drops any prior `orders_cod_only` constraint and adds `check (payment_method = 'cod' or created_at < timestamptz '2026-11-23 00:00:00+00') not valid`, prohibiting any new non-COD order at the PostgreSQL level.
2. Runs `update public.store_payment_settings set stripe_enabled = false, paypal_enabled = false, stripe_account_id = null, paypal_email = null, cod_enabled = true;`, wiping existing gateway fields across all stores.

**Phase 3 disposition:** **NOT PORTED / NOT APPLIED.** Kept unmerged per `Store payment policy = UNDECIDED`.

---

## 4. Architectural, Security & Testing Implications

### Option A — Formally Adopt COD-Only Policy (FYP Scope)
- **Implications:** Aligns database constraints and merchant settings UI with the actual implemented checkout flow (`place_store_order` + SRS GEO-5 Pakistan market focus). Eliminates misleading `stripe_enabled` / `stripe_account_id` toggles that have no live payment execution path.
- **Security/Testing:** Simplifies PCI-DSS scope (zero card data), allows strict DB `CHECK (payment_method = 'cod')` enforcement, and avoids unimplemented-gateway edge cases.

### Option B — Support Multiple Payment Methods (COD + Stripe / Local Pakistani Gateways)
- **Implications:** Requires building real payment-intent creation, server-side webhook signature verification, idempotent payment-state reconciliation (`pending -> paid / failed / refunded`), currency conversion or PKR gateway onboarding (JazzCash/EasyPaisa/PayFast/Stripe), and updating `place_store_order` so stock/payment transitions cannot be spoofed.
- **Security/Testing:** Requires sandbox credentials, webhook replay protection, and automated integration tests before enabling in UI.

---

## 5. Required Future Product Decision

Before production schema freeze or merging/closing `feat/complete-fyp-modules`, the project owner/supervisor must decide:
1. **Is MVP / FYP delivery strictly COD-only** (approve porting/applying a forward-only COD-only policy and hiding unimplemented gateway toggles), **OR**
2. **Are multiple payment methods required** (keep multi-method schema open and schedule real gateway + webhook implementation for a future milestone)?

---

## 6. Phase 4–6 Confirmation Update (2026-12-09)

- **Decision status:** Unchanged (`Store payment policy = UNDECIDED` / `BLOCKED — PRODUCT DECISION REQUIRED`).
- **Phase 4–6 verification:**
  - `supabase/migrations/20261123020000_enforce_cod_only_orders.sql` on `feat/complete-fyp-modules` remains **NOT PORTED** and **NOT APPLIED**.
  - Phase 4 checkout/inventory hardening (`apps/frontend/src/lib/store-management/cart.ts`, `apps/backend/src/lib/store-management/guest-checkout.ts`, `merchant-orders.ts`, `merchant-order-route.ts`) hardened stock and server-side price verification without modifying `payment_method`, Stripe/PayPal flags, or checkout payment behavior.
  - Phase 6 retirement of root `src/` preserved `apps/backend/src/lib/store-management/payments.ts`, `apps/backend/src/app/api/stores/[id]/payments/route.ts`, `apps/frontend/src/app/[slug]/checkout/page.tsx`, and all existing payment-settings migrations untouched.

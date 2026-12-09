# Phase 4 Store Workflow Integrity Report

- **Date:** 2026-12-09
- **Branch:** `integration/origin-main-reconcile` (`44bb957547cbbbca02070bc9ac89f86ec7a4b578`)
- **Status:** **PASS (Code + Unit/Mocked RPC Verification); Live DB/Browser E2E BLOCKED**

---

## 1. Cart, Checkout & Inventory Hardening (Section 1.3)

### Implemented Changes
1. **Shared Cart Stock Reconciliation ([cart.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/frontend/src/lib/store-management/cart.ts)):**
   - Added `addCartItemWithStockLimit()`, `updateCartItemQty()`, `reconcileCartWithProducts()`, and `MAX_CART_QUANTITY = 100`.
   - Clamps quantities to `min(100, liveStock)` across repeated adds and cart updates, refreshes unit prices from live storefront product data, and flags out-of-stock or discontinued items as blocking checkout.
2. **Product Detail & Cart/Checkout UI:**
   - [apps/frontend/src/app/[slug]/products/[id]/page.tsx](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/frontend/src/app/%5Bslug%5D/products/%5Bid%5D/page.tsx) passes `maxStock={product.stock}` to [AddToCartButton.tsx](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/frontend/src/app/%5Bslug%5D/products/%5Bid%5D/AddToCartButton.tsx), which enforces stock caps across existing cart items and renders stock-limit feedback.
   - [apps/frontend/src/app/[slug]/cart/page.tsx](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/frontend/src/app/%5Bslug%5D/cart/page.tsx) fetches live products via `apiFetch('/api/storefront/<slug>/products?limit=100', { auth: false })`, displays available stock and blocking issues, clamps increments, and disables checkout when stock issues exist.
   - [apps/frontend/src/app/[slug]/checkout/page.tsx](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/frontend/src/app/%5Bslug%5D/checkout/page.tsx) reconciles live availability/stock on load and disables submit if blocking stock issues exist.
3. **Authoritative Backend Stock Verification:**
   - [guest-checkout.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/backend/src/lib/store-management/guest-checkout.ts): Added `verifyGuestOrderStock()` inside `placeGuestOrder()` to check published/unbanned store status, active/non-archived products, and `stock >= item.quantity` (`409` on zero/insufficient stock) before invoking `place_store_order`.
   - [merchant-orders.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/backend/src/lib/store-management/merchant-orders.ts) & [merchant-order-route.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/backend/src/lib/store-management/merchant-order-route.ts): Select `stock` and enforce `stock >= quantity` (`409` on insufficient stock) inside `priceMerchantItems()`.
4. **Concurrency & Inventory Restoration:**
   - `place_store_order` RPC locks products `FOR SHARE` and deduplicates idempotency keys (`uq_orders_store_idempotency_key`), while `transition_store_order_status` RPC locks rows `FOR UPDATE` on `pending -> confirmed`, atomically verifies `stock >= quantity`, decrements stock, writes `inventory_logs`, and restores stock on cancellation (`confirmed/packed/shipped -> cancelled`) or return (`shipped/delivered -> returned`).

---

## 2. Verification Matrix Across All 11 Required Scenarios

| # | Scenario | Automated Test Evidence | Status |
|---|---|---|---|
| 1 | Product with sufficient stock | `tests/phase4-security-hardening.test.mjs` (`placeGuestOrder` creates order with server total `2400`) | **PASS (Mocked DB/RPC)** |
| 2 | Product with zero stock | `addCartItemWithStockLimit` blocks add; `placeGuestOrder` returns `409` | **PASS (Unit + Mocked DB)** |
| 3 | Quantity > available stock | `updateCartItemQty` clamps; `reconcileCartWithProducts` blocks; `placeGuestOrder` returns `409` | **PASS (Unit + Mocked DB)** |
| 4 | Product becomes unavailable during checkout | `placeGuestOrder` returns `409` when `is_active = false` or RPC raises `PRDCT` | **PASS (Mocked DB/RPC)** |
| 5 | Two concurrent orders for last unit | `transitionStoreOrder` (`confirmed`) succeeds once (`stock=0`) and fails second with `409` | **PASS (Mocked RPC)** |
| 6 | Duplicate checkout submission | `placeGuestOrder` + `handleGuestOrderPost` dedupe same `Idempotency-Key` (`idempotent: true`) | **PASS (Mocked RPC)** |
| 7 | Invalid product ID | `validateGuestCheckout` rejects non-UUID with `400` | **PASS (Unit)** |
| 8 | Invalid quantity (`0`, `-5`, `1.5`, `101`) | `validateGuestCheckout` rejects all with `400` | **PASS (Unit)** |
| 9 | Cancelled order | `transitionStoreOrder` (`confirmed -> cancelled`) restores stock (`0 -> 1`) | **PASS (Mocked RPC)** |
| 10 | Failed order creation | `handleGuestOrderPost` returns safe `500` on DB error without crashing | **PASS (Mocked RPC)** |
| 11 | Inventory restoration on cancel/return | `transitionStoreOrder` + `20261127020000_module8_secure_order_rpcs.sql` verified | **PASS (Static + Mocked RPC)** |

- **Known architectural note (preserved without schema modification):** Because `place_store_order` intentionally does not decrement `products.stock` until `pending -> confirmed` (per existing Module 8 contract), two simultaneous guest checkouts for the last 1 unit can both enter `pending`, and the `FOR UPDATE` lock in `transition_store_order_status` prevents overselling when confirming.
- **Payment policy untouched:** No COD-only constraint or gateway change introduced.

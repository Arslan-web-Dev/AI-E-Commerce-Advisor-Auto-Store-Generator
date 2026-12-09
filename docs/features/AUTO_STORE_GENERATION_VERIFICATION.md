# Auto Store Generation Behavioral Verification (Phase 3)

- **Date:** 2026-12-09
- **Phase:** 3
- **Worktree:** `D:\AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees\integration-origin-main-reconcile` (`integration/origin-main-reconcile`)
- **Notice:** Statuses below strictly distinguish static/unit/mocked verification from live database/browser execution. **No live Supabase, RLS, DNS, or browser E2E runtime verification was executed in Phase 3 (`BLOCKED` due to missing live credentials/runtime).**

---

## Summary Status Across All 16 Workflows

| # | Workflow | Code/Test Status | Live Runtime Status | Key Findings / Blockers |
|---|---|---|---|---|
| 1 | Store creation | **PASS (Static + Mocked/Unit)** | **BLOCKED** | One-store-per-project (`resolveProjectStore`) with owner/admin check |
| 2 | Store setup wizard | **PASS (Static + Unit)** | **BLOCKED** | 2-step MCQ + validation + draft save + theme generation |
| 3 | Store themes & customization | **PASS (Static + Unit)** | **BLOCKED** | Allowlisted variants, contrast checks, optimistic `theme_config_version` |
| 4 | Store slug & storefront rendering | **PASS (Static + Unit)** | **BLOCKED** | Server-side `getPublicStore`, unpublished stores `notFound()` |
| 5 | Product catalogue | **PASS (Static)** | **BLOCKED** | Search/category filtering + owner/public RLS; no pagination limit on merchant `GET` |
| 6 | Product creation & management | **PASS (Static + Unit)** | **BLOCKED** | `validateProductImages`, private-owner image upload bucket (`5 MB` cap) |
| 7 | Shopping cart | **PARTIAL (Static)** | **BLOCKED** | `sessionStorage` cart; client allows arbitrary positive qty (server validates at checkout) |
| 8 | Checkout | **PASS (Static + Mocked RPC)** | **BLOCKED** | **Phase 3 fix:** `[slug]/checkout/confirmation/page.tsx` raw `fetch` -> `apiFetch(..., { auth: false })`. Guest RPC checks `is_active`, not `stock >= qty` at order placement (deferred to `pending -> confirmed`) |
| 9 | Cash-on-delivery (COD) order flow | **PASS (Static + Mocked RPC)** | **BLOCKED** | `place_store_order` creates COD order; `transition_store_order_status` handles `returned -> refunded`; COD-only policy migration **not ported** |
| 10 | Order management | **PASS (Static + Mocked RPC)** | **BLOCKED** | Store-scoped ownership, allowlisted transitions, invoice generation |
| 11 | Inventory management | **PASS (Static + Mocked RPC)** | **BLOCKED** | Atomic row-locked RPC `transition_store_order_status` + `inventory_logs` audit trail |
| 12 | Store administration | **PASS (Static + Unit)** | **BLOCKED** | Role check (`admin`), explicit `set_store_admin_state` / `set_store_publication` RPCs |
| 13 | Store publishing | **PASS (Static + Unit)** | **BLOCKED** | Draft/published/banned checks (`assertPublishable`), `set_store_publication` RPC |
| 14 | SEO metadata | **PASS (Static + Unit)** | **BLOCKED** | Canonical URLs, JSON-LD, dynamic `sitemap.ts` & `robots.ts` |
| 15 | Custom domains | **PARTIAL (Static + Unit)** | **BLOCKED** | Tenant host resolution & Vercel domain API client; **CORS allowlist in `apps/backend/src/proxy.ts` does not dynamically allow custom storefront domains** |
| 16 | Store analytics | **PASS (Static + Unit)** | **BLOCKED** | Store-isolated `GET` endpoints, `POST /events` 16 KB cap + 100/min rate limit (in-memory) |

---

## Detailed Workflow Evidence

### 1. Store Creation
- **Frontend:** [apps/frontend/src/app/projects/[id]/store/page.tsx](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/frontend/src/app/projects/%5Bid%5D/store/page.tsx) calls `/api/projects/${id}/store` via `apiFetch`.
- **Backend/API:** [apps/backend/src/app/api/projects/[id]/store/route.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/backend/src/app/api/projects/%5Bid%5D/store/route.ts) delegates to `resolveProjectStore()` in [project-store.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/backend/src/lib/store-management/project-store.ts). Verifies `user`, `project.owner_id === actorId || isAdmin`, looks up existing `(project_id, owner_id)` store, or inserts draft store in `PKR` with candidate slug retry on `23505`.
- **Database:** `stores` table (`supabase/migrations/20261006050000_module7_storefront_configurator_schema.sql`, `20261127000000_module8_publication_domain_lifecycle.sql`) with unique `slug` and `project_id` link.
- **Tests:** `tests/module8-storefront-deployment.test.mjs`, `tests/task8-oauth-project-authorization.test.mjs`.
- **Runtime status:** **BLOCKED** (requires live Supabase session + project row).

### 2. Store Setup Wizard
- **Frontend:** [apps/frontend/src/app/projects/[id]/storefront-wizard/page.tsx](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/frontend/src/app/projects/%5Bid%5D/storefront-wizard/page.tsx) + `ThemeConfigurator.tsx` (uses `apiFetch`).
- **Backend/API:** [apps/backend/src/app/api/projects/[id]/storefront-wizard/route.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/backend/src/app/api/projects/%5Bid%5D/storefront-wizard/route.ts) & [theme-configurator/route.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/backend/src/app/api/projects/%5Bid%5D/theme-configurator/route.ts); validates strict property allowlists (`assertValidAnswerDraft`, `assertValidAnswers`), persists draft via `saveWizardDraft`.
- **Database:** `stores` (`theme_config`, `theme_config_version`) + append-only `store_draft_versions` (`supabase/migrations/20261126160000_module7_theme_configurator.sql`).
- **Tests:** `tests/module7-theme-configurator.test.mjs`, `scripts/verify-module7.mjs`.
- **Runtime status:** **BLOCKED** (no live DB).

### 3. Store Themes & Customization
- **Frontend:** `ThemeConfigurator.tsx`, `[slug]/layout.tsx` injects sanitized CSS variables (`themeCssVariables(t)`).
- **Backend/API:** `apps/backend/src/lib/theme/{generator.ts,contrast.ts,persistence.ts,schema.ts}`, `apps/backend/src/lib/storefront/{compiler.ts,variant-catalog.ts}`, `GET /api/storefront/variants` (authenticated).
- **Database:** `stores.theme_config` + `store_draft_versions` with optimistic concurrency (`theme_config_version`).
- **Tests:** `tests/module7-theme-configurator.test.mjs`.
- **Runtime status:** **BLOCKED** (no live DB).

### 4. Store Slug & Storefront Rendering
- **Frontend:** `apps/frontend/src/app/[slug]/{layout.tsx,page.tsx,about/page.tsx,contact/page.tsx}` call `getPublicStore(slug, { host, config })`. Returns `notFound()` if store does not exist, is not `published`, or is `is_banned`.
- **Backend/API:** Slug validation (`isValidStoreSlug`) and duplicate `23505` fallback suffixes (`-1..-4`) in `project-store.ts`.
- **Database:** `stores.slug` unique index; public `SELECT` RLS limited to `status = 'published' and is_banned = false` (`20261127000000_module8_publication_domain_lifecycle.sql`).
- **Tests:** `tests/module8-storefront-deployment.test.mjs`, `tests/task10-storefront-seo-integrity.test.mjs`.
- **Runtime status:** **BLOCKED** (no live Supabase URL/data in frontend runtime). Note: split `apps/frontend` `[slug]` SSR requires `NEXT_PUBLIC_SUPABASE_URL` & `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` configured on the frontend deployment.

### 5. Product Catalogue
- **Frontend:** `apps/frontend/src/app/[slug]/catalogue/page.tsx` (`'use client'` directive fixed in Phase 3 after removing unused `Image` import before `'use client'`) + `[slug]/products/[id]/page.tsx`. Calls `apiFetch('/api/storefront/${slug}/products...')`.
- **Backend/API:** `GET /api/storefront/[slug]/products` (public published store filter) and `GET /api/stores/[id]/products` (`search`, `category`, `archived` filters; checks `store.owner_id === user.id || admin`).
- **Database:** `products` table (`is_active`, `is_archived`, `store_id` RLS).
- **Tests:** `tests/module8-storefront-deployment.test.mjs`, `scripts/verify-catalog-20plus.mjs`.
- **Identified limitation:** Merchant `GET /api/stores/[id]/products` applies `search` in-memory without pagination (`limit`), suitable for modest catalogs only.
- **Runtime status:** **BLOCKED** (no live DB).

### 6. Product Creation & Management
- **Frontend:** `apps/frontend/src/app/projects/[id]/store/page.tsx` (`handleUploadProductImage` + product CRUD).
- **Backend/API:** `POST /api/stores/[id]/products` (`validateProductImages`, `normalizeStoredSeo`), `PATCH/DELETE /api/stores/[id]/products/[productId]`, `POST /api/stores/[id]/products/images` (5 MB max, `MIME_EXTENSION` allowlist), `POST /api/stores/[id]/products/[productId]/description` (AI description helper).
- **Database:** `products` table + `product-images` Supabase Storage bucket (`20261127030000_module8_product_image_storage.sql`, owner-scoped folder policy).
- **Tests:** `tests/module8-guest-checkout.test.mjs` (CRLF bug fixed in Phase 3; image URL XSS & count limits verified).
- **Runtime status:** **BLOCKED** (no live Storage bucket).

### 7. Shopping Cart
- **Frontend:** `apps/frontend/src/app/[slug]/cart/page.tsx` (`'use client'` directive fixed in Phase 3) and `[slug]/products/[id]/AddToCartButton.tsx`. Persists per-store cart in `sessionStorage.getItem('store_cart_' + storeId)`. `updateQty` removes item when `qty < 1`.
- **Backend/API:** Cart is client-side until checkout; server never trusts client cart prices.
- **Identified limitation:** Client cart allows incrementing quantity above available `stock` without pre-checkout warning; stock & quantity bounds (`1..100`) are enforced server-side during checkout/confirmation.
- **Runtime status:** **BLOCKED** (no browser E2E run).

### 8. Checkout
- **Frontend:** `apps/frontend/src/app/[slug]/checkout/page.tsx` uses `getCheckoutAttemptKey(storage, storeId, cart, form)` and `apiFetch('/api/storefront/${slug}/orders', { headers: { 'Idempotency-Key': ... } })`, clearing cart/key only after verified `res.ok`.
- **Phase 3 Defect Fixed:** `apps/frontend/src/app/[slug]/checkout/confirmation/page.tsx#L38` previously used raw `fetch(buildOrderLookupUrl(...))` instead of `apiFetch(..., { auth: false })`, which would hit the frontend origin (`/api/...` -> 404) in split FE/BE deployments. Fixed in Phase 3.
- **Backend/API & Database:** `POST /api/storefront/[slug]/orders` -> `handleGuestOrderPost` -> PostgreSQL `place_store_order` RPC (`20261127020000_module8_secure_order_rpcs.sql`). Validates store is published & unbanned, prices items solely from `products.price_pkr` (`FOR SHARE`), enforces per-IP+store rate limit (`10/min` via `store_order_rate_limits`), deduplicates via `(store_id, idempotency_key)` unique index (`20261127010000_module8_order_integrity.sql`).
- **Identified limitation:** `place_store_order` checks `is_active = true and is_archived = false`, not `p.stock >= v_qty`; stock verification and deduction occur on `pending -> confirmed` inside `transition_store_order_status`.
- **Tests:** `tests/module8-guest-checkout.test.mjs`, `tests/task9-checkout-order-integrity.test.mjs`, `tests/task9-1-checkout-idempotency-fallback.test.mjs` (all PASS with mocked RPC).
- **Runtime status:** **BLOCKED** (no live DB).

### 9. Cash-on-Delivery (COD) Order Flow
- **Frontend:** Checkout UI submits COD order; confirmation page verifies order via `GET /api/storefront/[slug]/orders/[orderNumber]?phone=...`.
- **Backend/API & Database:** `place_store_order` creates `payment_method = 'cod'`, `payment_status = 'pending'`, `status = 'pending'`. `transition_store_order_status` updates `payment_status = 'paid'` when `delivered` and `'refunded'` when `returned` (line 539 of `20261127020000_module8_secure_order_rpcs.sql`).
- **Payment Policy Guard:** Unapproved COD-only migration `20261123020000_enforce_cod_only_orders.sql` was **not** ported; `orders` schema & `store_payment_settings` remain unchanged (`docs/deployment/PAYMENT_POLICY_DECISION_BLOCKER.md`).
- **Tests:** `tests/module8-order-fulfilment.test.mjs`, `tests/task9-checkout-order-integrity.test.mjs`.
- **Runtime status:** **BLOCKED** (no live DB).

### 10. Order Management
- **Frontend:** `apps/frontend/src/app/projects/[id]/store/page.tsx` (merchant orders tab).
- **Backend/API:** `GET/POST /api/stores/[id]/orders`, `GET/PATCH /api/stores/[id]/orders/[orderId]` (`transitionStoreOrder`), `GET /api/stores/[id]/orders/[orderId]/invoice`. Every handler checks `user`, `store.owner_id === user.id || isAdmin`, and scopes queries by `store_id`.
- **Database:** `orders`, `order_items`, `customers`, `create_merchant_store_order`, `transition_store_order_status`.
- **Tests:** `tests/module8-order-fulfilment.test.mjs`, `tests/task9-checkout-order-integrity.test.mjs`.
- **Runtime status:** **BLOCKED** (no live DB).

### 11. Inventory Management
- **Frontend:** `apps/frontend/src/app/projects/[id]/store/page.tsx` (inventory tab & low-stock indicators).
- **Backend/API:** `GET/POST /api/stores/[id]/inventory` (`isLowStock`, `adjustStoreInventory` via `adjust_store_product_stock` RPC).
- **Database:** `products.stock` (`check (stock >= 0)`), `inventory_logs` audit trail, row-locked `FOR UPDATE` stock deduction/restoration in `transition_store_order_status` (`pending -> confirmed` deducts stock and fails with `INSUFFICIENT_STOCK` if `stock < quantity`; cancellation/return restores stock).
- **Tests:** `tests/module8-order-fulfilment.test.mjs`.
- **Runtime status:** **BLOCKED** (no live DB).

### 12. Store Administration
- **Frontend:** `apps/frontend/src/app/admin/page.tsx` (`apiFetch('/api/admin/stores')`, etc.).
- **Backend/API:** `GET /api/admin/stores`, `POST /api/admin/stores/[id]/publish`, `POST /api/admin/stores/[id]/suspend` — all verify `profile?.role === 'admin'` (401/403 otherwise).
- **Database:** `set_store_publication` and `set_store_admin_state` (`SECURITY DEFINER`, `can_manage_store` / `is_admin()`).
- **Tests:** `tests/module8-storefront-deployment.test.mjs`, `tests/task11-admin-sync-api-protection.test.mjs`.
- **Runtime status:** **BLOCKED** (no live DB).

### 13. Store Publishing
- **Frontend:** Store console publish/unpublish action via `apiFetch('/api/stores/${id}/publish')`.
- **Backend/API:** `POST /api/stores/[id]/publish` validates `canManageStore`, checks `assertPublishable()` (blocks publishing banned stores), invokes `set_store_publication` RPC, returns canonical public URL.
- **Database:** `stores.status`, `published_at`, `unpublished_at`, `store_lifecycle_events` audit table (`20261127000000`).
- **Tests:** `tests/module8-storefront-deployment.test.mjs`.
- **Runtime status:** **BLOCKED** (no live DB).

### 14. SEO Metadata
- **Frontend:** `apps/frontend/src/app/[slug]/layout.tsx` (`generateMetadata` with canonical URL, OG, Twitter, `robots`, JSON-LD `storeJsonLd`), `[slug]/products/[id]/page.tsx`, `[slug]/sitemap.ts` (`getSitemapProducts` + `buildStorefrontSitemap`), `[slug]/robots.ts` (`buildStorefrontRobots`), root `robots.ts` & `sitemap.ts`.
- **Backend/API:** `apps/backend/src/lib/store-management/seo.ts` (`computeStoreSeoScore`, `safeSeoKeywords`, `serializeJsonLd`).
- **Tests:** `tests/module8-seo.test.mjs`, `tests/task10-storefront-seo-integrity.test.mjs`.
- **Runtime status:** **BLOCKED** (no live crawl/DB check).

### 15. Custom Domains
- **Frontend:** `apps/frontend/src/proxy.ts` (`rewriteVerifiedCustomDomain` rewrites verified, published, unbanned custom domains to `/${store.slug}${pathname}`).
- **Backend/API:** `GET/POST/DELETE /api/stores/[id]/domain` (`normalizeStoreDomain`, `addProjectDomain`, `verifyProjectDomain`, `removeProjectDomain` via Vercel Domains API when configured).
- **Database:** `stores.custom_domain`, `domain_status`, `domain_verification_token`, `domain_challenges`, `domain_verified_at`.
- **Identified defect / gap:** In split FE/BE mode, `apps/backend/src/proxy.ts` checks CORS against static `ALLOWED_ORIGINS` (`FRONTEND_ORIGIN`, `NEXT_PUBLIC_APP_URL`, localhost). Client-side `apiFetch` calls initiated from a merchant's custom domain will fail CORS preflight unless that origin is in `ALLOWED_ORIGINS` or dynamically matched against verified `stores.custom_domain`.
- **Tests:** `tests/module8-storefront-deployment.test.mjs`.
- **Runtime status:** **BLOCKED** (no live DNS, Vercel domain tokens, or custom domain routing).

### 16. Store Analytics
- **Frontend:** `apps/frontend/src/components/store-management/AnalyticsPanel.tsx` (uses `apiFetch`).
- **Backend/API:** `POST /api/stores/[id]/analytics/events` (`handleAnalyticsEventPost`: UUID check, 16 KB body cap, JSON content-type, payload sanitization, `100 req/min` rate limit per IP+store) and authenticated owner/admin endpoints `GET /api/stores/[id]/analytics/{overview,products,trends,behavior,reports}`.
- **Database:** `store_analytics_events` (`20261006070000_module9_analytics_schema.sql`), store-scoped queries (`eq('store_id', storeId)`).
- **Identified limitation:** Analytics rate limit uses in-memory `checkRateLimit()` (resets per serverless instance), unlike guest checkout's durable DB rate-limit ledger.
- **Tests:** `scripts/verify-module9.mjs` (static); unit tests for `analytics` metrics if present.
- **Runtime status:** **BLOCKED** (no live DB).

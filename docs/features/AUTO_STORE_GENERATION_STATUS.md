# Auto Store Generation Status

## Preserved modules (canonical)
- Frontend pages: `apps/frontend/src/app/projects/[id]/store/page.tsx`, `apps/frontend/src/app/projects/[id]/storefront-wizard/page.tsx`, `apps/frontend/src/app/[slug]/*` (home/about/catalogue/cart/checkout/confirmation/contact/products/robots/sitemap/layout).
- Frontend components/libs: `components/store-management/*`, `components/theme-configurator/*`, `lib/storefront/*`, `lib/store-management/*`, `lib/theme/*`.
- Backend APIs: `api/projects/[id]/store`, `storefront-wizard`, `theme-configurator`; `api/storefront/[slug]/{products,orders,orders/[orderNumber]}`; `api/stores/[id]/{overview,products,images,description,inventory,orders,invoice,customers,payments,analytics/*,domain,publish}`; `api/admin/stores/*`.
- DB: existing Supabase store migrations preserved.

## Verified
- API handlers/pages present and wired by code audit.
- Frontend endpoint mapping: 72 calls mapped; no missing backend handler.
- Theme configurator fixed to use centralized `apiFetch` (base URL + bearer token).
- Node contract tests PASS (118/118) including checkout/order idempotency, pricing integrity, rollback, guest lookup, confirmation safety.

## Not verified (blocked by missing live env/creds)
- Real end-to-end create->configure->publish->public slug->cart->checkout in browser against live Supabase.
- Real domain verification/publish with provider credentials.
- Real payment provider flow (depends on configured Stripe/provider env).

## Incomplete / external
- Custom domain workflow exists in code but requires real Vercel/domain/provider configuration and credentials.

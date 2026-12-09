# Phase 4 Security Hardening Report

- **Date:** 2026-12-09
- **Branch:** `integration/origin-main-reconcile` (`44bb957547cbbbca02070bc9ac89f86ec7a4b578`)
- **Worktree:** `D:\AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees\integration-origin-main-reconcile`
- **Overall Status:** **PARTIAL (Static & Unit/Mocked Hardening PASS; Live Supabase/RLS/Staging Runtime BLOCKED)**

---

## 1. Security Headers (Section 1.1) — **PASS**

### Frontend (`apps/frontend`)
- **Files:** [headers.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/frontend/src/lib/security/headers.ts), [apps/frontend/next.config.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/frontend/next.config.ts)
- **Headers configured on `/(.*)`:**
  - `X-Frame-Options: DENY`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains`
  - `Content-Security-Policy` built by `buildFrontendCsp()`:
    - `default-src 'self'`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`, `object-src 'none'`, `worker-src blob: 'self'`
    - `connect-src`: `'self' https://*.supabase.co wss://*.supabase.co https://unpkg.com` + parsed `NEXT_PUBLIC_API_BASE_URL` & `NEXT_PUBLIC_APP_URL` origins (`localhost:3001`/`127.0.0.1:3001` allowed only when `NODE_ENV !== 'production'`).
- **Documented intentional relaxations:**
  - `script-src` includes `'unsafe-inline'` and `'unsafe-eval'` alongside `https://unpkg.com`, `https://cdnjs.cloudflare.com`, and `https://www.googletagmanager.com` to preserve Next.js App Router hydration/chunks and Leaflet/Three/GA4 runtime without per-request nonce injection.
  - `style-src` includes `'unsafe-inline'` and `https://fonts.googleapis.com` / `unpkg.com` / `cdnjs.cloudflare.com` for storefront CSS variable injection (`themeCssVariables`) and Material Symbols/Leaflet styling.
  - `img-src 'self' data: blob: https:` and `images.remotePatterns: [{ protocol: 'https', hostname: '**' }]` support arbitrary merchant product/logo URLs and OpenStreetMap tiles.

### Backend (`apps/backend`)
- **Files:** [headers.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/backend/src/lib/security/headers.ts), [apps/backend/next.config.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/backend/next.config.ts)
- **Headers configured on `/(.*)`:** Same baseline transport/frame/MIME headers plus strict API CSP: `default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`.

---

## 2. Dynamic Custom-Domain CORS Security (Section 1.2) — **PASS (Unit/Mocked DB); Live DB BLOCKED**

- **Files:** [cors.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/backend/src/lib/security/cors.ts), [proxy.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/backend/src/proxy.ts)
- **Behavior implemented:**
  - `parseStrictOrigin()` rejects paths, queries, hashes, credentials, trailing slashes, and `null` strings (prevents substring/prefix spoofing).
  - Production `buildStaticAllowedOrigins()` enforces `https:` and drops hardcoded `localhost:3000` / `127.0.0.1:3000`.
  - Non-static origins must use `https:` with default port (`port === ''`).
  - Dynamic verification queries `public.stores` (`custom_domain = hostname`, `domain_status = 'verified'`, `status = 'published'`, `is_banned = false`) and re-validates `store.custom_domain === normalizedHostname`, `domain_status === 'verified'`, `status === 'published'`, `is_banned === false` in TypeScript.
  - Disallowed `OPTIONS` preflights return HTTP `403` without `Access-Control-Allow-Origin`; requests with no `Origin` header do not emit `Access-Control-Allow-Origin`.
- **Tested scenarios (`tests/phase4-security-hardening.test.mjs`, test 4.2):** All 10 required scenarios verified (valid verified domain, unverified domain, unknown domain, malformed/spoofed origin, disabled/banned store, reassigned/mismatched domain, unexpected port `:8443`, plain HTTP, ownership/status change, missing `Origin` header).

---

## 3. Server-Only Module Boundaries (Section 1.4) — **PASS**

- **Guards added:** Runtime browser execution checks (`if (typeof window !== 'undefined') throw new Error(...)`) added to `apps/frontend/src/lib/{supabase/admin.ts,ml-client.ts}` and `apps/backend/src/lib/{supabase/admin.ts,ml-client.ts}`, complementing `import 'server-only'` in `ai/gateway/server-only.ts`.
- **Static boundary scan (`tests/phase4-security-hardening.test.mjs`, test 4.4):** Verified zero imports of `supabase/admin`, `ml-client`, `ai/providers`, `ai/gateway`, `orchestrator`, or `admin-sync`, and zero references to `SUPABASE_SERVICE_ROLE_KEY`, `ML_SERVICE_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, or `GROQ_API_KEY` across all `apps/frontend/src/{app,components,hooks}` and `'use client'` modules.

---

## 4. Analytics Rate Limiting (Section 1.5) — **PARTIAL (Two-Tier Guard Implemented; Per-IP Distributed Table Deferred)**

- **File:** [events-route.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/backend/src/lib/analytics/events-route.ts)
- **Implementation:**
  - **Tier 1 (in-memory per-process):** `ANALYTICS_RATE_LIMIT = { limit: 100, windowMs: 60_000 }` per `analytics:<ip>:<storeId>`.
  - **Tier 2 (distributed cross-instance via existing Supabase `store_analytics_events`):** `checkDistributedAnalyticsRateLimit()` queries `store_analytics_events` using `createAdminClient()` when `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are present, enforcing `60` events/min per `(store_id, session_id)` and `1000` events/min per `store_id`.
- **Documented limitations:**
  - `store_analytics_events` does not store client IP hashes (`session_id` is pseudonymous), so a rotating-`session_id` burst from multiple serverless instances is bounded by the `1000`/min per-store cap + Tier 1 per-IP cap rather than a cross-instance IP hash ledger.
  - When `SUPABASE_SERVICE_ROLE_KEY` is absent or the count query fails, Tier 2 falls back safely to Tier 1 in-memory rate limiting. Adding a dedicated `analytics_rate_limits` table/RPC (like `store_order_rate_limits`) would require an approved future schema migration.

---

## 5. Authentication, Authorization & RLS Negative Tests (Section 1.6) — **PARTIAL (App/Route Logic PASS; Live Supabase RLS BLOCKED)**

- **Tested scenarios (`tests/phase4-security-hardening.test.mjs`, test 4.6):** All 9 negative access scenarios pass against `handleMerchantOrderPost`, `handleGuestOrderPost`, `transitionStoreOrder`, and `canManageStore` (unauthenticated user, invalid token, expired token, unauthorized role, cross-user store access, cross-user order transition, unrelated merchant store access, guest on protected route, direct API price-forgery bypass).
- **Remaining blocker:** Live Supabase JWT verification and live PostgreSQL `FORCE ROW LEVEL SECURITY` cross-user isolation tests remain **BLOCKED** pending live Supabase test credentials and seeded accounts.

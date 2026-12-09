# Phase 3 Static Security Review

- **Date:** 2026-12-09
- **Phase:** 3
- **Scope:** Frontend (`apps/frontend`), Backend (`apps/backend`), Database migrations (`supabase/migrations/`), ML Service (`ml-service/`), Root config (`next.config.ts`).
- **Limitations:** Static code and migration inspection only. **Live Supabase Auth, live RLS negative cross-user tests, live CORS preflight against deployed origins, and live penetration testing are `BLOCKED` (no live credentials/runtime).**

---

## 1. Previous vs Newly Verified Findings

- **Previous findings (already implemented & preserved):** Fail-closed ML API key check (`DISALLOWED_DEFAULT_SECRETS`, constant-time compare), private `project-attachments` & owner-folder `product-images` buckets, non-recursive profile RLS + role-escalation trigger, server-priced `place_store_order` & atomic `transition_store_order_status` RPCs, OAuth `safe-redirect`, re-authentication gate on account deletion.
- **Newly verified Phase 3 findings:**
  1. **FIXED in Phase 3 (High — Split FE/BE Auth & Routing Bug):** `apps/frontend/src/app/projects/[id]/advisory/page.tsx#L257` and `apps/frontend/src/app/[slug]/checkout/confirmation/page.tsx#L38` used raw `fetch()` instead of `apiFetch()`, bypassing `NEXT_PUBLIC_API_BASE_URL` and (for advisory actions) the `Authorization: Bearer` token. Both were fixed to use `apiFetch`.
  2. **FIXED in Phase 3 (Medium — Broken `'use client'` Directives):** `apps/frontend/src/app/[slug]/{cart,catalogue,checkout}/page.tsx` had `import Image from 'next/image';` before `'use client';`. Removed the unused import so `'use client';` is line 1.
  3. **UNRESOLVED FINDING (High):** Root `next.config.ts` defines `CSP`, `HSTS`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`, whereas `apps/frontend/next.config.ts` and `apps/backend/next.config.ts` omit all security headers!

---

## 2. Security Findings Matrix

### Finding 1 — Missing Security Headers in Split `apps/frontend` & `apps/backend` Configs
- **Severity:** **HIGH**
- **File / Object:** [apps/frontend/next.config.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/frontend/next.config.ts), [apps/backend/next.config.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/backend/next.config.ts) vs root [next.config.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/next.config.ts#L3-L37).
- **Evidence:** Root `next.config.ts` attaches `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`. Both split app configs lack `headers()`.
- **Risk & Impact:** Independent Vercel deployments of `apps/frontend` and `apps/backend` lack clickjacking protection (`X-Frame-Options` / `frame-ancestors`), MIME-sniffing protection (`nosniff`), HSTS, and CSP.
- **Recommended Remediation:** Port `securityHeaders` into `apps/frontend/next.config.ts` (including `NEXT_PUBLIC_API_BASE_URL` in `connect-src`) and API hardening headers into `apps/backend/next.config.ts` before split deployment or root retirement.
- **Implemented in Phase 3:** No (deferred to deployment-config/root-retirement phase so split Next.js configs remain minimal pending `NEXT_PUBLIC_API_BASE_URL` CSP review).
- **Test Evidence:** Inspected directly; root `next.config.ts` headers checked in `tests/task2-security-remediation.test.mjs`.

### Finding 2 — Raw `fetch()` Calls Bypassing Split API Client & Bearer Auth (Remediated)
- **Severity:** **HIGH**
- **File / Object:** [advisory/page.tsx](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/frontend/src/app/projects/%5Bid%5D/advisory/page.tsx#L257), [confirmation/page.tsx](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/frontend/src/app/%5Bslug%5D/checkout/confirmation/page.tsx#L38).
- **Evidence:** Raw `fetch('/api/...')` lacked `NEXT_PUBLIC_API_BASE_URL` prefixing and Bearer token attachment (`advisory/page.tsx`).
- **Risk & Impact:** Broken auth/404 in independent FE/BE deployment; advisory checklist toggle failed unauthenticated.
- **Implemented in Phase 3:** **YES** — updated both to use `apiFetch` (`{ auth: false }` for public guest order lookup).
- **Test Evidence:** `apps/frontend` `tsc --noEmit` & `next build --webpack` pass after fix; runtime split-origin call requires live deployment.

### Finding 3 — Residual Server-Only / Admin Client Modules Inside `apps/frontend/src/lib/`
- **Severity:** **MEDIUM**
- **File / Object:** `apps/frontend/src/lib/supabase/admin.ts`, `apps/frontend/src/lib/ml-client.ts`, `apps/frontend/src/lib/ai/monitoring/log-attempt.ts`, `apps/frontend/src/lib/data-collection/orchestrator.ts`, `apps/frontend/src/lib/store-management/admin-sync.ts`.
- **Evidence:** Files importing `createAdminClient` (`SUPABASE_SERVICE_ROLE_KEY`) or `ML_SERVICE_API_KEY` exist in `apps/frontend/src/lib/`, though static scan shows no `'use client'` component or frontend route imports them (and `server-only` / server env vars aren't bundled unless imported by client components).
- **Risk & Impact:** Accidental future import by a frontend component could fail builds or risk secret-handling confusion.
- **Recommended Remediation:** Remove unused backend-only service modules from `apps/frontend/src/lib/` during post-consolidation cleanup.
- **Implemented in Phase 3:** No (cleanup deferred to avoid breaking shared type/helper imports without full dependency graph pruning).

### Finding 4 — Static CORS Allowlist Includes Localhost & Excludes Custom Storefront Domains
- **Severity:** **MEDIUM**
- **File / Object:** [apps/backend/src/proxy.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/backend/src/proxy.ts#L3-L22).
- **Evidence:** `ALLOWED_ORIGINS` always includes `'http://localhost:3000'` and `'http://127.0.0.1:3000'` regardless of `NODE_ENV`, and does not dynamically match verified `stores.custom_domain` origins.
- **Risk & Impact:** (a) Localhost origins remain CORS-allowed with `Access-Control-Allow-Credentials: true` in production; (b) browser `apiFetch` requests from custom storefront domains will fail CORS unless explicitly listed in `FRONTEND_ORIGIN`.
- **Recommended Remediation:** Gate localhost origins on `process.env.NODE_ENV !== 'production'`, and support verified custom domain origin checks if storefronts execute client-side `apiFetch` calls from custom domains.
- **Implemented in Phase 3:** No.

### Finding 5 — Guest Checkout Rate-Limiting vs Analytics Rate-Limiting & Stock Check Timing
- **Severity:** **LOW**
- **File / Object:** [20261127020000_module8_secure_order_rpcs.sql](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/supabase/migrations/20261127020000_module8_secure_order_rpcs.sql#L249-L290), [events-route.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/backend/src/lib/analytics/events-route.ts#L40-L49).
- **Evidence:**
  - `place_store_order` enforces durable DB-backed `10/min` per-IP+store rate limiting (`store_order_rate_limits`), locks products `FOR SHARE`, and verifies `is_active = true and is_archived = false`, but defers `stock >= qty` enforcement to `transition_store_order_status` (`pending -> confirmed`).
  - Analytics event ingestion uses in-memory `checkRateLimit()` (`100/min`), which is per-serverless-instance rather than shared across instances.
- **Risk & Impact:** Out-of-stock active products can create `pending` orders (caught before `confirmed`, never overselling stock); analytics rate limiting is best-effort per instance.
- **Implemented in Phase 3:** No (documented; preserves existing checkout contract).

### Finding 6 — Verified Controls (Informational / Baseline Confirmed)
- **Authentication & Bearer JWT Verification:** [apps/backend/src/lib/supabase/server.ts](file:///D:/AI-E-Commerce-Advisor-Auto-Store-Generator.worktrees/integration-origin-main-reconcile/apps/backend/src/lib/supabase/server.ts) creates per-request Supabase clients with `Authorization: Bearer <token>` (`persistSession: false`) or cookie fallback; routes call `supabase.auth.getUser()` rather than trusting unverified client headers.
- **RBAC & Store/Project Ownership:** Store/product/order/inventory/analytics/domain routes verify `store.owner_id === user.id || profile?.role === 'admin'` (`canManageStore`); admin routes require `profile?.role === 'admin'`; account deletion enforces re-authentication (`tests/module1-auth-rbac.test.mjs`).
- **Checkout & SQL Injection Protection:** Guest & merchant checkouts execute parameterized PostgreSQL `SECURITY DEFINER` RPCs with pinned `search_path = public, pg_temp` and revoked `PUBLIC` grants; client prices/totals/statuses are ignored.
- **File Uploads:** `project-attachments` is private with folder-owner RLS; `product-images` limits size (`5 MB`) and MIME types (`MIME_EXTENSION`) with owner folder isolation (`20261127030000`).
- **ML Service Security:** Fails closed at import if `ML_SERVICE_API_KEY` is missing or in `DISALLOWED_DEFAULT_SECRETS`; uses constant-time comparison; protected routes enforce `verify_api_key`; dataset provenance tampering fails closed (`tests` in `test_auth_security.py`, `test_task12_1_governance.py` — 38 pytest cases PASS).
- **Secret Hygiene:** `.env*` ignored in `.gitignore` (`!.env.example`); 0 `.env.local` files tracked or present in integration worktree; no secrets printed in logs or reports.

---

## 3. Live Verification Blockers (`BLOCKED`)

- **Supabase Auth & Cross-User RLS Negative Tests:** `BLOCKED` — requires live Supabase project credentials (`NEXT_PUBLIC_SUPABASE_URL`, publishable key, service role key) and seeded multi-tenant test users. Migration files (`FORCE ROW LEVEL SECURITY` + policies) are verified statically only.
- **Live Split CORS & HTTPS Redirect Tests:** `BLOCKED` — requires live frontend/backend deployments.
- **Live ML Service ↔ Backend Integration:** `BLOCKED` — requires running FastAPI instance and configured backend env.

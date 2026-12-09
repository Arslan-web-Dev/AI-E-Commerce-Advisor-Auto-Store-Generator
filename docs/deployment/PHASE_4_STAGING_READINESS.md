# Phase 4 Staging Readiness Report

- **Date:** 2026-12-09
- **Branch:** `integration/origin-main-reconcile` (`44bb957547cbbbca02070bc9ac89f86ec7a4b578`)
- **Staging Deployment Status:** **NOT RUN / BLOCKED (Deployment & Live Migrations Prohibited in Master Phase 4–6; Live Credentials Absent)**

---

## 1. Readiness Assessment by Layer

| Layer | Build / Static Readiness | Live Runtime Readiness | Missing Prerequisites / Blockers |
|---|---|---|---|
| **Frontend (`apps/frontend`)** | **PASS** (`lint` 0 errors, `tsc` pass, `next build --webpack` pass, security headers + CSP configured) | **BLOCKED** | Vercel project env vars (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_APP_URL`, `STORE_ROOT_DOMAIN`) and staging deployment |
| **Backend (`apps/backend`)** | **PASS** (`lint` 0 errors/0 warnings, `tsc` pass, `next build --webpack` pass, 126/126 tests pass, API CSP + dynamic custom-domain CORS configured) | **BLOCKED** | Vercel project env vars (`SUPABASE_SERVICE_ROLE_KEY`, `FRONTEND_ORIGIN`, `ML_SERVICE_URL`, `ML_SERVICE_API_KEY`, `VERCEL_TOKEN`, `VERCEL_PROJECT_ID`, `CRON_SECRET`) and staging deployment |
| **ML Service (`ml-service`)** | **PASS** (`compileall`, `pytest`, auth, finance, registry tests pass with test key) | **BLOCKED** | Hosted FastAPI runtime + real `ML_SERVICE_API_KEY`; **OI-6 remains BLOCKED (`UNAPPROVED`)** |
| **Database (`supabase/migrations/`)** | **PASS (Static SQL)** | **BLOCKED** | No production/staging DB migrations applied; live RLS cross-user verification requires real Supabase project |
| **Payment Policy** | **BLOCKED** | **BLOCKED** | `Store payment policy = UNDECIDED` (`docs/deployment/PAYMENT_POLICY_DECISION_BLOCKER.md`) |

---

## 2. Pre-Staging Checklist for Future Approved Deployment Phase

1. Configure separate Vercel projects (`apps/frontend` and `apps/backend`) with production/staging environment variables documented in `docs/deployment/ENVIRONMENT_VARIABLES.md`.
2. Ensure `NEXT_PUBLIC_API_BASE_URL` is set on `apps/frontend` before building so `buildFrontendCsp()` embeds the exact backend API origin into `connect-src`.
3. Ensure `FRONTEND_ORIGIN` and `NEXT_PUBLIC_APP_URL` use `https://` in production so `buildStaticAllowedOrigins()` accepts them.
4. Set `SUPABASE_SERVICE_ROLE_KEY` on `apps/backend` so Tier 2 distributed analytics rate limiting (`store_analytics_events`) activates alongside Tier 1 local rate limiting.
5. Execute live smoke tests: Auth login + Bearer API call, custom-domain CORS preflight, Auto Store guest checkout + confirmation + merchant confirmation stock decrement, RLS negative cross-user probe, and ML service health/policy check.

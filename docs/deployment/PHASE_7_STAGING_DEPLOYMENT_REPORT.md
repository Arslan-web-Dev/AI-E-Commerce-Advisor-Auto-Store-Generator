# Phase 7 Staging Deployment & Environment Preparation Report

- **Date:** 2026-12-09
- **Branch:** `integration/origin-main-reconcile` (`44bb957547cbbbca02070bc9ac89f86ec7a4b578`)
- **Staging Deployment Status:** **BLOCKED / NOT RUN — EXPLICIT DEPLOYMENT APPROVAL REQUIRED**
- **Configuration Preparation Status:** **PASS**

---

## 1. Environment Templates Verified / Created

| Application | Template Path | Status | Key Additions / Verification |
|---|---|---|---|
| **Frontend** | `apps/frontend/.env.example` | **UPDATED** | Documented `APP_BASE_URL` optional proxy origin alongside `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_APP_URL`, `STORE_ROOT_DOMAIN`, `APP_HOSTNAMES`, `NEXT_PUBLIC_GA_MEASUREMENT_ID` |
| **Backend** | `apps/backend/.env.example` | **VERIFIED** | Covers Supabase (`NEXT_PUBLIC_SUPABASE_*`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`), `FRONTEND_ORIGIN`, `ML_SERVICE_*`, AI keys, `STRIPE_SECRET_KEY`, `VERCEL_*`, `CRON_SECRET`, `STORE_ROOT_DOMAIN`, `APP_HOSTNAMES` |
| **ML Service** | `ml-service/.env.example` | **CREATED (Phase 7)** | Covers `ML_SERVICE_API_KEY`, `ML_SERVICE_HOST`, `ML_SERVICE_PORT`, `ENVIRONMENT`, `ALLOWED_ORIGINS`, and commented `OI6_APPROVER_ALLOWLIST` |
| **Root** | `.env.example` | **VERIFIED** | Retained for local unified reference; staging/production deployments must populate service-scoped env sets independently |

---

## 2. Deployment Dependency Map

```text
[Browser / Storefront Visitor]
        │  HTTPS
        ▼
┌─────────────────────────────────────────┐
│ Vercel Project 1: apps/frontend         │  NEXT_PUBLIC_API_BASE_URL
│ Root Dir: apps/frontend                 │─────────────────────────────┐
│ Public Supabase Anon + Host Routing     │                             │
└───────┬─────────────────────────────────┘                             ▼
        │ Supabase Auth / Public Reads              ┌───────────────────────────────────────┐
        ▼                                           │ Vercel Project 2: apps/backend        │
┌─────────────────────────────────────────┐         │ Root Dir: apps/backend                │
│ Staging Supabase Project (Separate DB!) │◀────────│ CORS Allowlist + API Routes + Admin   │
│ PostgreSQL + RLS + Storage + Auth       │         └───────────────────┬───────────────────┘
└─────────────────────────────────────────┘                             │ Server-to-Server HTTPS
                                                                        │ Header: X-API-Key / ML_SERVICE_API_KEY
                                                                        ▼
                                                    ┌───────────────────────────────────────┐
                                                    │ Python FastAPI Service: ml-service    │
                                                    │ Shared config/: category + finance    │
                                                    │ OI-6 Supervised Training: BLOCKED     │
                                                    └───────────────────────────────────────┘
```

---

## 3. Staging Environment Variable & Secret Checklist

- **Isolation Requirement:** Staging MUST use a **separate Supabase project**, separate API keys, separate `ML_SERVICE_API_KEY`, and separate Vercel preview/staging domains (`staging-*`) — **never** reuse production database URLs or production service-role secrets.

### Service 1: Frontend (`apps/frontend`, Vercel Root Directory = `apps/frontend`)
- [ ] `NEXT_PUBLIC_SUPABASE_URL` (Staging Supabase project URL)
- [ ] `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (Staging publishable/anon key)
- [ ] `NEXT_PUBLIC_API_BASE_URL` (`https://<staging-backend-domain>`)
- [ ] `NEXT_PUBLIC_APP_URL` (`https://<staging-frontend-domain>`)
- [ ] `APP_BASE_URL` (`https://<staging-frontend-domain>` — server proxy fallback)
- [ ] `STORE_ROOT_DOMAIN` (Staging wildcard domain if testing subdomain storefronts)
- [ ] `APP_HOSTNAMES` (Comma-separated non-custom-domain app hostnames)
- [ ] `NEXT_PUBLIC_GA_MEASUREMENT_ID` (Optional; loads only post-consent)
- [ ] **Check:** Confirm **ZERO** server secrets (`SUPABASE_SERVICE_ROLE_KEY`, `ML_SERVICE_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `STRIPE_SECRET_KEY`, `CRON_SECRET`, `VERCEL_TOKEN`) are configured on Vercel Project 1.

### Service 2: Backend (`apps/backend`, Vercel Root Directory = `apps/backend`)
- [ ] `NEXT_PUBLIC_SUPABASE_URL` & `SUPABASE_URL` (Staging Supabase URL)
- [ ] `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` & `SUPABASE_ANON_KEY` (Staging public key)
- [ ] `SUPABASE_SERVICE_ROLE_KEY` (**SECRET** — Staging Supabase service role)
- [ ] `FRONTEND_ORIGIN` & `NEXT_PUBLIC_APP_URL` (`https://<staging-frontend-domain>`)
- [ ] `APP_HOSTNAMES` & `STORE_ROOT_DOMAIN` (Staging hosts matching frontend)
- [ ] `ML_SERVICE_URL` (`https://<staging-ml-domain>`)
- [ ] `ML_SERVICE_API_KEY` (**SECRET**, >= 32 random bytes, matching ML Service staging secret)
- [ ] `CRON_SECRET` (**SECRET**, random secret for `/api/cron/rent-cache`)
- [ ] `GROQ_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY` (Optional staging AI provider keys, server-only)
- [ ] `VERCEL_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID` (Staging domain attachment project only, if testing Vercel custom domains)
- [ ] **Payment Policy Check:** Do NOT alter payment provider toggles or apply `20261123020000_enforce_cod_only_orders.sql` (`Store payment policy = UNDECIDED`).

### Service 3: ML Microservice (`ml-service/`)
- [ ] `ENVIRONMENT=staging`
- [ ] `ML_SERVICE_HOST=0.0.0.0`, `ML_SERVICE_PORT=8000`
- [ ] `ML_SERVICE_API_KEY` (**SECRET**, >= 32 chars, fail-closed, never a default placeholder)
- [ ] `ALLOWED_ORIGINS=https://<staging-backend-domain>`
- [ ] `OI6_APPROVER_ALLOWLIST` left unset (`OI-6: BLOCKED / UNAPPROVED`)

### Service 4: Staging Supabase Database
- [ ] Dedicated staging project created (isolated from production data/users)
- [ ] Approved repository migrations from `supabase/migrations/` applied **in timestamp order to staging only** (never production, never `20261123020000_enforce_cod_only_orders.sql`)
- [ ] Supabase Auth redirect URLs allow `https://<staging-frontend-domain>/**`
- [ ] Private `project-attachments` and `product-images` storage buckets initialized with RLS policies

---

## 4. Service-to-Service Authentication Checklist

- [ ] **Browser → Frontend:** Public anon Supabase session + cookie handling; zero service-role access.
- [ ] **Browser → Backend API:** Cross-origin HTTPS with Supabase Bearer JWT (`Authorization`) verified server-side (`apps/backend/src/lib/supabase/server.ts`); CORS enforced strictly in `apps/backend/src/proxy.ts` via `evaluateCorsOrigin`.
- [ ] **Backend → Supabase:** User-scoped Supabase client for RLS-governed operations; `createAdminClient()` strictly restricted to server routes that verify ownership/admin role or perform system rate-limit counting/guest order RPC orchestration.
- [ ] **Backend → ML Service:** Server-to-server HTTPS using constant-time checked `ML_SERVICE_API_KEY` (`apps/backend/src/lib/ml-client.ts` ↔ `ml-service/config.py`); both sides fail closed if empty or matching denylist placeholders.
- [ ] **Cron → Backend:** `Authorization: Bearer <CRON_SECRET>` or `x-cron-secret` header verified server-side.

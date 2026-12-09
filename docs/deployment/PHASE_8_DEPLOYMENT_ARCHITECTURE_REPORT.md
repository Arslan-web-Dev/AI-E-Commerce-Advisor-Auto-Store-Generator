# Phase 8 Deployment Architecture Report

- **Date:** 2026-12-09
- **Branch:** `integration/origin-main-reconcile` (`44bb957547cbbbca02070bc9ac89f86ec7a4b578`)
- **Configuration Status:** **PASS**
- **Live Cloud Deployment Status:** **NOT RUN — EXPLICIT DEPLOYMENT APPROVAL REQUIRED**

---

## 1. Independent Multi-Service Topology

```text
                        ┌───────────────────────────────────────┐
                        │ Vercel Project 1: Frontend            │
                        │ Root Dir: apps/frontend               │
                        │ Build: npm run build (Next 16)        │
                        │ Security Headers + Storefront Routing │
                        └───────────────────┬───────────────────┘
                                            │ NEXT_PUBLIC_API_BASE_URL
                                            ▼
┌───────────────────────────────┐   ┌───────────────────────────────────────┐
│ Supabase Managed PostgreSQL   │◀──│ Vercel Project 2: Backend API         │
│ Auth, Forced RLS, Storage,    │   │ Root Dir: apps/backend                │
│ Transactional Order/Proj RPCs │   │ Dynamic Verified-Domain CORS, /api/*  │
└───────────────────────────────┘   │ + /api/health, /api/v1/health         │
                                    └───────────────────┬───────────────────┘
                                                        │ x-api-key (ML_SERVICE_API_KEY)
                                                        ▼
                                    ┌───────────────────────────────────────┐
                                    │ Render / Docker Python Host           │
                                    │ Dockerfile: ml-service/Dockerfile     │
                                    │ Blueprint: render.yaml / Procfile     │
                                    │ FastAPI + Shared config/ + /health    │
                                    └───────────────────────────────────────┘
```

---

## 2. Service-by-Service Configuration Verification

### Frontend — Vercel (`apps/frontend`)
- **Root directory:** `apps/frontend` (`apps/frontend/vercel.json`: `"framework": "nextjs"`, `"buildCommand": "npm run build"`, `"outputDirectory": ".next"`)
- **Verified checks:** Independent `eslint` (`0` errors), `tsc --noEmit` (`0` errors), `npm test` (`80/80` pass), `npm run build` (`next build --webpack` passes).
- **Security headers:** `buildFrontendSecurityHeaders()` configured in `apps/frontend/next.config.ts`.
- **Template:** `apps/frontend/.env.example` (public Supabase URL/publishable key, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_APP_URL`, optional `APP_BASE_URL`, `STORE_ROOT_DOMAIN`, `APP_HOSTNAMES`, optional `NEXT_PUBLIC_GA_MEASUREMENT_ID`; **zero** service-role or AI secrets).

### Backend — Vercel (`apps/backend`)
- **Root directory:** `apps/backend` (`apps/backend/vercel.json`: `"framework": "nextjs"`, `"buildCommand": "npm run build"`, `"outputDirectory": ".next"`)
- **Health endpoints:** `GET /api/health` and `GET /api/v1/health` return `200` (`{ ok: true, service: "backend-api", version: "v1", timestamp }`).
- **Verified checks:** Independent `eslint` (`0` errors, `0` warnings), `tsc --noEmit` (`0` errors), `npm test` (`126/126` pass), `npm run build` (`next build --webpack` passes).
- **CORS & Security:** Dynamic custom-domain CORS (`apps/backend/src/lib/security/cors.ts` + `proxy.ts`), HTTPS enforcement (`x-forwarded-proto` 308 redirect), and `buildBackendSecurityHeaders()`.
- **Template:** `apps/backend/.env.example`.

### ML Microservice — Render / Docker (`ml-service`)
- **Why external Python host:** Vercel Serverless is unsuited for long-lived `xgboost`/`scikit-learn` FastAPI endpoints and `joblib` sandbox filesystem state; Render Web Service via Docker (`render.yaml` + `ml-service/Dockerfile`) + `ml-service/Procfile` runs `uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}` with `config/` mounted at container `/app/config` matching `REPO_ROOT / "config"` in `ml-service/config.py`.
- **Health endpoint:** `GET /health` (unauthenticated healthcheck path referenced by `ml-service/Dockerfile` and `render.yaml`).
- **Auth:** Fail-closed `x-api-key` constant-time verification (`ML_SERVICE_API_KEY`, min `32` chars enforced when `ENVIRONMENT == "production"`).
- **Template:** `ml-service/.env.example`.

### Database & Storage — Supabase
- **Migrations:** Forward-only migrations under `supabase/migrations/` (excluding unported `20261123020000_enforce_cod_only_orders.sql` per `Store payment policy = UNDECIDED`).
- **Isolation:** Staging and production MUST use separate Supabase projects, auth redirect URLs (`https://<domain>/**`), and private storage buckets (`project-attachments`, `product-images`).

# Phase 8 Staging Deployment & Live Validation Report

- **Date:** 2026-12-09
- **Branch:** `integration/origin-main-reconcile` (`44bb957547cbbbca02070bc9ac89f86ec7a4b578`)
- **Staging Configuration & Artifacts:** **PASS** (`apps/frontend/.env.example`, `apps/backend/.env.example`, `ml-service/.env.example`, `apps/frontend/vercel.json`, `apps/backend/vercel.json`, `ml-service/Dockerfile`, `ml-service/Procfile`, `render.yaml`)
- **Staging Deployment Execution:** **BLOCKED / NOT RUN — EXPLICIT STAGING APPROVAL & CREDENTIALS REQUIRED**
- **Live Staging URLs:** None (not fabricated; staging deploy not yet executed)

---

## 1. Live Validation Scope & Current Status

No live cloud environment or staging Supabase database was deployed or queried in this offline/local consolidation phase. Every live validation category remains explicitly **BLOCKED / NOT RUN**:

| Staging Test Area | Target Verification Scope | Current Status | Prerequisite to Unblock |
|---|---|---|---|
| **Authentication** | Signup, login, logout, session refresh, protected API routes, unauthorized `401/403` rejection | **BLOCKED / NOT RUN** | Staging deploy approval + staging Supabase Auth URL/keys |
| **Business Advisor** | Idea submission, category selection (`35` registry categories), Punjab locality selection, PKR finance math, missing-input reporting, grounded recommendations | **BLOCKED / NOT RUN** | Deployed Frontend + Backend + Supabase staging DB |
| **Store Generator** | Store creation, 4-step wizard, theme selection & WCAG AA preview, customization history, publishing, public `[slug]` storefront | **BLOCKED / NOT RUN** | Deployed Frontend + Backend + Supabase staging DB |
| **E-Commerce** | Product CRUD, catalogue pagination, cart stock clamping, guest/merchant checkout, order management, stock decrement & cancellation restore | **BLOCKED / NOT RUN** | Deployed staging stack + Supabase transactional RPCs applied to staging DB |
| **Security** | Live RLS cross-user/cross-store rejection, dynamic CORS `OPTIONS` preflight, HTTP security headers (`curl -I`), distributed rate limiting, invalid inputs | **BLOCKED / NOT RUN** | Deployed staging URLs + 2 isolated test accounts |
| **ML Service** | Live Render `/health`, authenticated `x-api-key` Backend→ML calls, 35-category registry, `punjab-scenario-v1` contract validation, finance parity | **BLOCKED / NOT RUN** | Deployed Render container + `ML_SERVICE_URL` / `ML_SERVICE_API_KEY` |

---

## 2. Immediate Pre-Staging Commands Once Approved

1. Apply approved `supabase/migrations/*.sql` (excluding COD-only migration) to the **isolated staging** Supabase project.
2. Deploy `ml-service` using `render.yaml` (`ml-service/Dockerfile`), configure `ENVIRONMENT=staging`, `ALLOWED_ORIGINS`, and `ML_SERVICE_API_KEY`, and verify `GET /health`.
3. Deploy Vercel Staging Project 2 (`apps/backend`) with staging Supabase + ML secrets and verify `GET /api/health`.
4. Deploy Vercel Staging Project 1 (`apps/frontend`) pointing `NEXT_PUBLIC_API_BASE_URL` to Staging Backend.
5. Run live E2E, two-user negative RLS, CORS, rate-limit, and ML health/parity checks against actual staging URLs and record results here.

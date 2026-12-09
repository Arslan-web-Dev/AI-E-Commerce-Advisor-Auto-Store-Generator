# Phase 7 Production Readiness Checklist

- **Date:** 2026-12-09
- **Branch:** `integration/origin-main-reconcile` (`44bb957547cbbbca02070bc9ac89f86ec7a4b578`)
- **Production Deployment Status:** **NOT APPROVED / PROHIBITED**

---

## Production Readiness Gate Matrix

| Area | Check / Requirement | Current Status | Notes / Action Before Go-Live |
|---|---|---|---|
| **Security** | Security headers, strict dynamic CORS, server-only guards, zero leaked secrets verified | **PARTIAL** | Automated checks **PASS**; live edge verification awaits staging |
| **Database** | Forward-only Supabase schema migrations & transactional RPCs (`place_store_order`, `transition_store_order_status`, `submit_project_for_feasibility`) | **PARTIAL** | SQL files reviewed; must first verify on isolated staging DB before any production apply |
| **RLS** | Row-Level Security enabled/forced across tables (`profiles`, `projects`, `stores`, `products`, `orders`, `store_analytics_events`, storage buckets) | **BLOCKED** | Requires live negative multi-user RLS tests on staging DB |
| **Authentication** | Supabase Auth JWT validation + Bearer-token API support + safe OAuth redirect policy | **PARTIAL** | Unit/contract tests **PASS**; live signup/login/refresh/CSRF/cookie flow awaits staging |
| **Secrets** | `.env.example` templates per service (`apps/frontend`, `apps/backend`, `ml-service`, root); fail-closed `ML_SERVICE_API_KEY` (>= 32 chars in prod) | **PASS (Prep) / BLOCKED (Live Vault)** | Zero secrets committed; production Vercel/host secret managers must be populated with unique random production keys |
| **Monitoring** | Health endpoints (`/health` in ML service, Next.js route telemetry, cron observability) | **PARTIAL** | Configure external uptime checks & log alerts on Vercel + FastAPI host |
| **Backups** | Automated daily PostgreSQL backups / Point-in-Time Recovery (PITR) + git recovery branch `backup/pre-consolidation-20260513` | **PARTIAL** | Verify Supabase plan PITR/backup schedule prior to launch |
| **Error Reporting** | Sanitized API error responses (no secret/stack leaks to clients) | **PASS (Code) / NOT RUN (Live)** | Add centralized error aggregation (e.g., Sentry or Vercel Log Drains) for production triage |
| **Rate Limiting** | Tier 1 in-memory IP limiter + Tier 2 `store_analytics_events` DB check on ingestion (`guest-order-lookup`, `demand-analysis`, `analytics/events`) | **PARTIAL** | Live load/concurrency probe on staging required; evaluate dedicated Redis/Upstash if high QPS expected |
| **Domain Configuration** | `STORE_ROOT_DOMAIN`, `APP_HOSTNAMES`, Vercel domain attachment APIs (`addProjectDomain`, `verifyProjectDomain`) | **BLOCKED** | Requires staging/production Vercel tokens, DNS wildcard CNAME/A setup, and live verification |
| **SSL** | HTTPS enforcement in `apps/backend/src/proxy.ts` (`x-forwarded-proto` 308 redirect) & HSTS (`max-age=31536000; includeSubDomains`) | **PARTIAL** | Managed TLS certificates must be verified active on Vercel & ML host |
| **CI/CD** | Split workflows (`frontend-ci.yml`, `backend-ci.yml`, `ml-service-ci.yml`, updated `ci.yml`) verified off retired root `src/` | **PASS (Local)** | GitHub Actions runner pass confirmation happens on first PR push after user approves commit/push |
| **Rollback Strategy** | Independent Vercel instant rollback per app (`apps/frontend`, `apps/backend`), git branch/backup snapshots, additive migrations | **PASS (Plan)** | Rehearse app-level rollback on staging before production release |
| **Data Migration Strategy** | Forward-only SQL migrations tracked in `supabase/migrations/`, separate staging DB verification | **BLOCKED** | Reconcile `Store payment policy = UNDECIDED` (`20261123020000_enforce_cod_only_orders.sql`) before production DB freeze |
| **Operational Documentation** | Phase 0–7 reports, `docs/architecture/`, `docs/deployment/`, `docs/archive/final_sdd/` | **PASS** | Update live staging/production URLs and runbooks post-staging verification |

### Blocking Business / Governance Gates Prior to Production Release
1. **Product Decision Required:** Resolve `Store payment policy = UNDECIDED` (`docs/deployment/PAYMENT_POLICY_DECISION_BLOCKER.md`).
2. **ML Governance Required:** Keep OI-6 supervised ML training `BLOCKED` until supervisor approval is recorded in `ml-service/config/label_approval.json`.
3. **Commit & Staging Gate:** Explicit user approval to execute commits (Phase 7 Section 5) and staging deployment (Phase 7 Section 7).

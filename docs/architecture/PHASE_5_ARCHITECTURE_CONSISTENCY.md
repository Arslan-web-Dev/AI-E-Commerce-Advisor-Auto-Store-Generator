# Phase 5 Architecture Consistency Report

- **Date:** 2026-12-09
- **Branch:** `integration/origin-main-reconcile` (`44bb957547cbbbca02070bc9ac89f86ec7a4b578`)
- **Status:** **PASS (Split Architecture Verified; Root Legacy Transition Evaluated in Phase 6)**

---

## 1. Independent Buildability & Service Boundaries (Section 2.4)

- **`apps/frontend` (Next.js 16.3.8 App Router UI):**
  - Independent `package.json`, `package-lock.json`, `tsconfig.json`, `next.config.ts` (security headers + CSP), `eslint.config.mjs`, `vercel.json`, `.env.example`.
  - Contains `0` `/api/*` backend route handlers (retains only `/auth/callback/route.ts` for OAuth code exchange).
  - Client mutations/queries route through `src/lib/api/client.ts` (`apiFetch`) with `NEXT_PUBLIC_API_BASE_URL` and Supabase Bearer tokens.
  - Confirmed zero imports of privileged server-only modules (`supabase/admin`, `ml-client`, `ai/*`, `orchestrator`, `admin-sync`) from UI/client surfaces (`tests/phase4-security-hardening.test.mjs`, test 4.4).
- **`apps/backend` (Next.js 16.3.8 API-Only Service):**
  - Independent `package.json`, `package-lock.json`, `tsconfig.json`, `next.config.ts` (strict API security headers + `/api/v1/*` rewrite), `eslint.config.mjs`, `vercel.json`, `.env.example`.
  - Hosts all 67 API route handlers, dynamic custom-domain CORS validation (`src/proxy.ts` + `src/lib/security/cors.ts`), Bearer + cookie Supabase auth (`src/lib/supabase/server.ts`), and `scripts/run-tests.mjs`.
- **`ml-service` (Python FastAPI):**
  - Independent `requirements.txt`, FastAPI service, dataset contract (`punjab-scenario-v1`), financial engine parity (`ml-service/finance/engine.py`), and OI-6 governance gate (`status: BLOCKED`, `rule_formula_status: UNAPPROVED`).
- **Shared configuration & schema:**
  - `config/category-registry/` and `config/financial-risk-rules-v1.json` are canonical; `apps/frontend/config/` and `apps/backend/config/` are byte-identical copies required by isolated Vercel root builds.
  - `supabase/migrations/` remains canonical at repo root.
  - `packages/` remains empty scaffolds in `D:\AI-E-Commerce-Advisor-Auto-Store-Generator` (not copied into integration worktree); no risky premature package extraction was performed.

---

## 2. Dependency & Script Audit (Section 2.5)

- **Root `package.json`:** `next@16.3.8`, `react@19.2.8`, `react-dom@19.2.8`, `@supabase/ssr@^0.5.2`, `@supabase/supabase-js@^2.49.1`, `three@^0.174.0`, `typescript@^5`, `eslint@^9`. Currently still provides `typescript` (`node_modules/typescript/bin/tsc`) for `tests/phase3-financial-engine.test.mjs` and root CI (`ci.yml`), so no root dependency was removed in Phase 5.
- **`apps/frontend/package.json` & `apps/backend/package.json`:** Same dependency versions with independent lockfiles (`npm ci` verified `377` packages each).
- **`ml-service/requirements.txt`:** `fastapi`, `uvicorn`, `pydantic`, `python-dotenv`, `scikit-learn`, `xgboost`, `numpy`, `pandas`, `joblib`, `openpyxl`, `python-multipart`, `httpx`, `pytrends` — verified against `.venv` (Python 3.14.7; CI targets Python 3.11).
- **`.env.example` & `apps/*/.env.example`:** Root `.env.example`, `apps/backend/.env.example`, and newly added `apps/frontend/.env.example` cover public vs server-only variables without exposing any secrets.

# Phase 6 Final Repository Structure

- **Date:** 2026-12-09
- **Branch:** `integration/origin-main-reconcile` (`44bb957547cbbbca02070bc9ac89f86ec7a4b578`)
- **Status:** Post-retirement isolated monorepo structure verified (`FE_BUILD=0`, `BE_BUILD=0`, `ML pytest: 38 passed`)

---

## Top-Level Layout

```text
AI-E-Commerce-Advisor-Auto-Store-Generator/
├── .github/
│   └── workflows/
│       ├── ci.yml                (updated: lint/typecheck/build split FE+BE, node-tests, ml-tests)
│       ├── frontend-ci.yml       (independent frontend lint/typecheck/build/test)
│       ├── backend-ci.yml        (independent backend lint/typecheck/build + contract tests)
│       └── ml-service-ci.yml     (independent Python ML pytest CI)
├── apps/
│   ├── frontend/                 (Next.js 16 App Router storefront, wizard, dashboard UI)
│   │   ├── config/
│   │   ├── public/               (static SVGs + generated assets)
│   │   ├── scripts/
│   │   │   └── run-tests.mjs     (frontend contract test runner)
│   │   ├── src/                  (app pages, components, client hooks, lib, types)
│   │   ├── .env.example
│   │   ├── eslint.config.mjs
│   │   ├── next.config.ts        (security headers via buildFrontendSecurityHeaders)
│   │   ├── package.json
│   │   ├── package-lock.json
│   │   ├── postcss.config.mjs
│   │   └── tsconfig.json
│   └── backend/                  (Next.js 16 API-only service)
│       ├── config/
│       ├── public/
│       ├── scripts/
│       │   └── run-tests.mjs     (backend contract test runner)
│       ├── src/                  (API routes, auth/RBAC, finance, analytics, CORS, proxy)
│       ├── .env.example
│       ├── eslint.config.mjs
│       ├── next.config.ts        (security headers via buildBackendSecurityHeaders + /api/v1 rewrite)
│       ├── package.json
│       ├── package-lock.json
│       └── tsconfig.json
├── config/
│   ├── category-registry/
│   │   ├── punjab-categories-v1.json
│   │   └── README.md
│   ├── financial-risk-rules-v1.json
│   ├── module4-scoring.json
│   └── module5-visualization.json
├── docs/                         (architecture, security, testing, git, features, deployment, archive/final_sdd)
├── ml-service/                   (Python FastAPI service, datasets, finance mirror, governance, pytest suite)
├── project-evidence/             (FYP evidence artifacts)
├── scripts/                      (seed-admin.mjs, generate_category_registry.py, verify-*.mjs)
├── supabase/                     (PostgreSQL migrations, manual scripts, combined_schema.sql)
├── tests/                        (27 Node test suites + fixtures + helpers/ts-loader.mjs)
├── .env.example
├── .gitignore
├── AGENTS.md
├── CLAUDE.md
├── eslint.config.mjs             (lints root tests/ and scripts/)
├── package.json                  (workspace delegation scripts + root node test runner)
├── package-lock.json
├── README.md
└── tsconfig.json                 (root TS config without legacy root src/ alias)
```

---

## Architectural Verification Post-Retirement

- **Frontend (`apps/frontend`)**: Independently lints (`eslint`), typechecks (`tsc --noEmit`), tests (`npm test`, 80 pass), and builds (`next build --webpack`) with zero reliance on root `src/`.
- **Backend (`apps/backend`)**: Independently lints (`eslint`, 0 warnings), typechecks (`tsc --noEmit`), tests (`npm test`, 126 pass), and builds (`next build --webpack`) with zero reliance on root `src/`.
- **ML Service (`ml-service`)**: Independently compiles and executes governance, category, finance parity, security, and pipeline tests (`pytest -q`: 38 passed) using shared `config/`.
- **Payment Policy**: Unchanged (`Store payment policy = UNDECIDED`; COD-only migration not ported).
- **ML Governance OI-6**: Unchanged (`status: BLOCKED`, `rule_formula_status: UNAPPROVED` in `ml-service/config/label_approval.json`).

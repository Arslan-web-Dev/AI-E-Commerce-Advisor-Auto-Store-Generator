# Architecture Compliance Audit

- Audit date: 2026-12-22
- Repository: `D:\AI-E-Commerce-Advisor-Auto-Store-Generator`
- Reference architecture docs: `docs/architecture/ATTEMPTS_REPORTS_ARCHITECTURE.md`, `docs/architecture/*`, `docs/security/ATTEMPTS_REPORTS_AUTHORIZATION_RLS.md`, `docs/api/*`, `docs/ai-gateway-architecture.md`

---

## 1. System architecture (as-built)

```
Browser (desktop / mobile)
   │  http://127.0.0.1:3000
   ▼
apps/frontend  (Next.js 16.3.8, App Router, Turbopack dev)
   │─ src/proxy.ts → lib/supabase/middleware.ts (server session check, route guards, redirectTo)
   │─ lib/api/client.ts (apiFetch: attaches Supabase bearer token, app:auth-expired on 401)
   ▼
apps/backend   (Next.js 16.3.8 route handlers, port 3001)
   │─ /api/projects/**  (wizard, preliminary, confirm, collection, processing, feasibility, advisory)
   │─ /api/projects/[id]/attempts/** (create/list/get/compare/preliminary/confirm)
   │─ /api/projects/[id]/reports/**  (list/detail/export)
   │─ /api/dashboard/metrics, /api/admin/feasibility/**
   │─ requireProjectAccess / owner-only / admin checks; no service-role in new routes
   ├──────────────► Supabase (PostgREST + RLS + RPCs)  [production read-only inspected / isolated PG verified]
   └──────────────► ml-service (FastAPI, port 8000, x-api-key protected)  [health/scoring/finance contracts]
packages/shared (D-07 consolidated domain modules: finance, scoring, data-collection, data-processing,
                 providers, security, store-management, storefront, theme, visualization, AI gateway,
                 analytics, currency, geo, types)
config/ (category-registry, scoring/risk/visualization configuration)
supabase/migrations (31 existing + 4 prepared B1-B4)
tests/ (Node test suite 229, phase B1-B6 suites, Playwright E2E mocked harness) + ml-service pytest (67)
```

---

## 2. Compliance matrix

| Area | Expected architecture / constraint | As-built evidence | Status |
| --- | --- | --- | --- |
| Monorepo boundaries | Separate frontend, backend, ML service, shared packages | `apps/frontend`, `apps/backend`, `ml-service`, `packages/{shared,constants,contracts,types,validators}`, `config/` | Compliant |
| Shared domain logic (D-07) | Single source of truth for finance/scoring/data/security/theme/visualization/AI helpers | `packages/shared` with `@shared/*` imports; duplicate frontend `lib/*` modules removed; typecheck + 229/229 tests + build pass | Compliant |
| Frontend/backend connectivity | Frontend calls backend through one API client with configured base URL | `lib/api/client.ts` `RAW_BASE` from `NEXT_PUBLIC_API_BASE_URL`; live dev chunks show `http://127.0.0.1:3001`; backend health 200; protected routes 401 | Compliant |
| Auth boundary (defense in depth) | Server-side session validation before rendering protected routes; backend re-validates; DB enforces RLS | L1 `middleware.ts updateSession` (`getUser()`); L2 route handlers `requireProjectAccess`/owner/admin checks; L3 RLS policies + security-definer RPC gates; fail-closed `configuration_missing`; no service-role in new routes | Compliant |
| Redirect safety | Open-redirect defense on `redirectTo` | `sanitizeRedirectPath` rejects `//`, `/\`, `\`, `://`; login page re-validates `rawRedirect`; live smoke confirmed encoded redirect path preservation | Compliant |
| Role model | Owner vs admin isolation | Middleware `/admin` guard (non-admin -> `/account/security?error=unauthorized_role`); `/api/admin/feasibility` admin-only; owner scoping on `/api/dashboard/metrics`; RLS admin visibility via `is_admin()` | Compliant (logic/route/isolated DB); live admin login not run |
| Project authorization | Owner may only access own project/attempt/report; admin read access where allowed | `requireProjectAccess`, owner-only POSTs, E2E owner-isolation test, isolated DB cross-owner denials | Compliant |
| Data pipeline architecture | Collect once → process/feature-engineer → feasibility/advisory; snapshot reuse (Option A) | Orchestrator + providers; `AGGREGATION_SNAPSHOT_TTL_HOURS=24`; `isSnapshotReusable`, `decideSnapshotActivation` (`activate`/`preserve_previous`/`fail`); `activate_aggregation_snapshot` RPC supersedes without deleting | Compliant |
| Entity separation (BR-07) | Account/profile, project container, attempt, aggregation run/snapshot, features, report, advisory, storefront as separate entities | `profiles`, `projects`, `feasibility_attempts`, `project_collection_runs`/`project_processing_runs`, `aggregation_snapshots`, `project_features`, `feasibility_reports` (versioned metadata/`report_version`), `project_advisory_reports`, `stores`; `attempt_id` FK columns on 7 artifact tables | Compliant |
| Immutability & history (BR-02) | Prior attempts never overwritten/deleted | `feasibility_attempts` immutable identity/input trigger; write-once result/timestamps; completed/failed locked; no DELETE policy; monotonic `attempt_number` under row lock; `retry_of_attempt_id` creates new attempt | Compliant (isolated DB verified) |
| Storefront uniqueness (BR-03) | One storefront per owner; existing duplicates audited read-only; no auto delete/merge/selection | B2 fail-closed preflight + `uq_stores_owner_id_one_storefront` + insert-only provisioning trigger; `scripts/audit-storefront-ownership.mjs` (refuses non-local DB) + manual SQL; 409 conflict responses with existing store reference | Implemented + isolated DB verified; production B2 pending & duplicate unresolved |
| Preliminary → confirm gate (BR-04) | No detailed work before explicit confirmation; known/missing inputs disclosed | `preliminary-v1` deterministic assessment; `/preliminary` and `/confirm` routes (project + attempt level); DB RPC gates; `PreliminaryAssessmentPanel`; submit produces preliminary only | Compliant |
| Category/locality scope + freshness (BR-05) | Aggregation scoped by category + Punjab locality; freshness/provenance disclosed | `buildAggregationScope`, `validateAggregationPayload`, `snapshotFreshnessState`; `aggregation_snapshots` scope/provenance/freshness/missing columns; disclosures in responses and report exports | Compliant |
| Failed-refresh preservation (BR-06) | Preserve previous valid snapshot if refresh fails/partial same scope | `decideSnapshotActivation` -> `preserve_previous`; staged/invalid snapshots cannot activate; previous marked superseded only on valid new activation | Compliant (isolated DB verified) |
| ML service contract & governance | ML service separate, API-key protected, fail-closed, experimental models not activated | FastAPI `main.py`, `security.py` fail-closed `ML_SERVICE_API_KEY`; `/health` public only; other routes 401 without key; `label_approval.json` BLOCKED; `active_model.json` `active_model_id: null`; pytest isolates state file | Compliant |
| AI gateway architecture | Single gateway with provider adapters, prompt hygiene, caching, resilience, monitoring | `packages/shared` AI gateway modules (`gateway/*`, `providers/*`, `cache`, `monitoring`, `prompt-hygiene`); module 6 tests pass; mocked E2E advisory step passes | Compliant (design/tests); live external provider calls not exercised |
| Secrets handling | No secrets in source/logs; server-only access | `.env.local` at repo root only, loaded to process env without printing; `.env.example` documents variables; service-role key not used in new routes; audit reports contain no secret values | Compliant |
| Migration discipline | Additive/fail-closed, no destructive data ops, production not touched | Four new migrations additive; B2 preflight fails closed; backfills non-destructive; production read-only only; all DDL run on isolated local PG | Compliant |
| Backward compatibility | Preserve existing storefront/theme/SEO/admin functionality; do not renumber legacy modules | Additive schema/routes; legacy module routes/libs intact; docs naming resolution in `docs/architecture/ATTEMPTS_REPORTS_ARCHITECTURE.md` §7; all legacy tests pass | Compliant |
| Observability / error handling | Explicit errors, retries, no silent failures | Structured error responses (401/403/404/409/429/503 `{unavailable:true}`), UI retry controls, E2E outage tests, logging in service routes | Compliant |
| Deferred scope isolation | AI Auto Store Generator not started | No generator code/UI added; documentation continues to scope it after acceptance | Compliant |
| Testing architecture | Unit + integration + E2E with honest environment labels | Node tests 229, frontend 80, backend 229, pytest 67, mocked Playwright E2E 4, isolated PG verification 124 + B2 preflight 11, live browser smoke 9 steps | Compliant |

---

## 3. Architecture decisions and trade-offs

| Decision | Rationale | Alternative rejected / note |
| --- | --- | --- |
| Next.js route handlers as backend API (port 3001) + separate FastAPI ML service (port 8000) | Existing repository architecture; keeps ML/financial engine in Python while web APIs use TS + Supabase | Consolidating into one service would be a large out-of-scope refactor |
| Supabase RLS + RPC gates as final authority, not service-role | Defense in depth; BR-01 and safe multi-tenant isolation | Service-role bypass in routes rejected (used only where existing design already required and audited) |
| Option A data reuse: TTL 24h + snapshot ledger with staged activation | Satisfies BR-06 reuse and preservation without losing history | Hard-delete/overwrite refresh rejected |
| `feasibility_attempts` as separate immutable entity with artifact FK linkage | Satisfies BR-02 and BR-07 without destructive migration of legacy rows | Mutating `projects`/`feasibility_reports` rejected |
| B2 unique index guarded by fail-closed preflight | Protects existing production data; forces human duplicate resolution per BR-03 | Auto-dedupe/auto-select rejected (forbidden) |
| Isolated embedded PostgreSQL 17.12 harness for migration/RLS verification | Only authorized executable database environment available; production migrations not authorized | Hosted dev branch unavailable (CLI/token/cost); production access forbidden |
| Labelled mock test double for browser E2E | Deterministic, credential-free coverage of full journey; mock responses tagged `mock: true` | Real external calls in CI rejected for determinism/secrets |
| Backend routes fail closed with 503 `{unavailable:true}` when new tables are absent on production | Safe degradation while B3/B4 pending | Crashing or falling back to service-role writes rejected |

---

## 4. Known architectural deviations / risks

| Risk | Impact | Mitigation / status |
| --- | --- | --- |
| Production schema is behind code (B3/B4 absent; B2 blocked by duplicate) | New attempts/reports features unavailable on production until migration approved | Fail-closed 503 responses; migration runbook in `SUPABASE_DATABASE_AUDIT.md`; requires authorization |
| Local PostgreSQL verification uses Supabase-compatible shims (`auth.users`, roles, `request.jwt.claim.sub`) rather than hosted PostgREST/GoTrue | Residual risk of hosted-specific behavior (schema cache, JWT claim format) | Repeated hosted smoke after approved migration; RLS tested with both `request.jwt.claim.sub` claim setting and role switching |
| AI provider live calls not executed during audit | Live integration unverified | Gateway adapter tests + mocked advisory pass; verify in staging with approved credentials |
| E2E mock double vs real providers | Browser journey proves UI/API contracts, not external data correctness | Labelled throughout; real provider validation requires staging |
| Dev-only hydration attribute warning on `/login?redirectTo=...` | Console noise for developers only | Not reproduced in targeted rerun; production build passes; P3 task in remediation plan |
| Root lint informational `Pages directory cannot be found` | None (App Router project) | Pre-existing benign info; exit 0 |

---

## 5. Conclusion

The implementation is architecturally compliant with the approved scope: clean monorepo boundaries, shared domain package consolidation, layered auth/authorization with RLS as authority, fail-closed behavior, additive migrations with immutability and snapshot-preservation design, preserved legacy storefront functionality, strict ML governance, no secrets exposure, and no work started on AI Auto Store Generator. The only material architectural blockers are operational/external: production migrations B2-B4 are not authorized/applied (with one real duplicate-storefront record to resolve first), and hosted Supabase runtime verification could not be run.

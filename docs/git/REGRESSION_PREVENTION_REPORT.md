# Regression Prevention Report

Audit date: 2026-12-09
Status: PARTIAL (audit only; no merge/fixes applied in this pass)

## Known risk areas to protect during reconciliation
- **Auth/session/CORS:** preserve bearer-token Supabase server auth, CORS allowlist, OPTIONS preflight, `/api/v1` routing, 401 handling. Regression test candidates: API client 401 event dispatch; unauthorized/invalid-token API responses.
- **FE/BE split:** keep `apps/frontend` UI-only and `apps/backend` API-only; do not reintroduce raw `fetch()` where `apiFetch` is required. Regression test: static scan for raw `fetch('/api...')` in frontend components.
- **Category registry consistency:** 35 canonical categories + legacy aliases must resolve consistently across frontend/backend/config/ML. Existing tests: `tests/phase2-category-registry.test.mjs` (present locally). Run on integration.
- **Finance engine determinism:** PKR calculations, invalid/missing inputs, rounding, risk indicators. Existing tests: `tests/phase3-financial-engine.test.mjs` (present locally). Run on integration.
- **Checkout/order integrity:** server-authoritative pricing, COD-only rules, atomic inventory/status transitions, idempotency, ownership/RLS. Candidate ports from `feat/complete-fyp-modules` require SQL/RPC/route contract review before merge.
- **ML governance gate (OI-6):** supervised serving remains CLOSED without documented approval; provisional MCDA fallback preserved. Do not activate model serving by default.
- **UI redesign regressions:** preserve business logic/forms/API calls when porting `feat/hybrid-ml-architecture` UI changes.

## Tests executed in this session (actual)
- `node --test "tests/*.test.mjs"` from repo root: **PASS** (118 tests, 0 fail, 0 skipped). 
- `ml-service` pytest: **NOT CONFIRMED IN THIS TURN** (started in background; no completion notification received before report). Previous session result was 38 passed, 9 warnings (historical, not current proof).

## Required before any merge to main
- Run frontend/backend lint + `tsc --noEmit` + build in canonical apps.
- Run full Node tests after each integration group.
- Run ML pytest + compileall after ML changes.
- Add/confirm regression tests for any recovered bug fix from historical branches.
- Never mark NOT RUN/BLOCKED as PASS.

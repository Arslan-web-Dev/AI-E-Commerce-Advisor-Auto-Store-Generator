# Final Test Report (actual)

## Passed
- `apps/frontend npm run build` — PASS
- `apps/backend npm run build` — PASS
- `apps/frontend npm run lint` — PASS (0 errors, 29 warnings, pre-existing)
- `apps/backend npm run lint` — PASS (0 errors, 5 warnings, pre-existing)
- `apps/frontend npx tsc --noEmit` — PASS
- `apps/backend npx tsc --noEmit` — PASS
- `node --test "tests/*.test.mjs"` — PASS (118 passed, 0 failed)
- `ml-service ..\.venv\Scripts\python.exe -m pytest -q` — PASS (38 passed, 9 warnings)
- `ml-service ..\.venv\Scripts\python.exe -m compileall -q .` — PASS
- ML pipeline script executed (`test_pipeline.py`) and printed "ALL MODULE 4 ML PIPELINE TESTS PASSED".

## Failed
- None.

## Not run / Blocked
- Live Supabase authenticated cross-origin E2E (no real credentials/session).
- Live RLS cross-user negative tests against real Supabase project.
- Live Auto Store browser E2E (create/configure/publish/slug/cart/checkout/domain) against real DB/providers.
- Live backend->hosted-ML integration.
- New DB-backed security integration tests (no safe test DB/credentials).

## Notes
- Node tests cover storefront/order contracts (idempotency, guest lookup, pricing integrity, rollback, atomic checkout SQL contract).
- Python warnings are dependency deprecations (Starlette/httpx testclient, pandas Timestamp.utcnow in sample generator, sklearn SVC probability); no test failures.

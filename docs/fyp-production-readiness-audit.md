# FYP Production Readiness Audit

**Date:** 2026-12-02  
**Branch:** `feat/fyp-production-readiness`  
**Audited commit:** `1d10547ef71fa2c76341896b726f979282de242e`  
**Base branch:** `main` (`5ea1ea6bfbdb628d79570d3b6670bedbf2fbda16`)

## Scope and method

This audit covers the current working tree only. It is based on source inspection and executed local checks. No production database, live Supabase project, Vercel deployment logs, browser E2E suite, DNS, or payment provider was exercised during this audit.

## Baseline verification

| Check | Command | Result |
|---|---|---|
| Dependency install | `npm install --no-audit --no-fund` | PASS |
| ESLint | `npm run lint` | PASS (0 errors, 24 warnings) |
| TypeScript | `npx tsc --noEmit` | PASS |
| Node test suite | `node --test tests/*.test.mjs` | PASS (108/108) |
| Module 3 verifier | `node scripts/verify-module3.mjs` | PASS (52/52) |
| ML pipeline | `python ml-service/test_pipeline.py` | PASS |
| ML auth/security | `python ml-service/test_auth_security.py` | PASS (6/6) |
| ML governance | `python ml-service/test_task12_1_governance.py` | PASS |
| Python compilation | `python -m compileall -q ml-service` | PASS |
| Next.js production build | `npm run build` | PASS |
| GitHub Actions | Public check-runs for `1d10547` | PASS (ESLint, TypeScript, Node tests, build, ML, GitGuardian) |
| Vercel deployment | Public commit status for `1d10547` | FAIL (deployment error; logs not available locally) |

## Findings

### High

1. **Vercel preview deployment is failing.** GitHub Actions are green, but the Vercel status reports a failed deployment. The public PR comment contains no preview URL, and no Vercel token/project link is configured locally. Logs must be inspected in the Vercel dashboard or by an authenticated CLI session.
2. **Root canonical metadata is inherited by every page.** `src/app/layout.tsx` sets `alternates: { canonical: '/' }`, which can cause private or secondary pages to advertise the home page as their canonical URL. Canonical URLs should be page-specific or removed from root metadata.
3. **ML governance remains intentionally blocked but has latent bypasses.** OI-6 is `BLOCKED`; no production model is active. Residual risks include a mutable local approval JSON, generic-target artifacts passing serving checks on self-asserted fields, and direct Python activation/prediction not being registry-gated.
4. **Public abuse surface.** `/api/market/demand-analysis` is unauthenticated and unrate-limited and invokes ML inference. Guest order lookup has no rate limit, enabling order/phone enumeration attempts.

### Medium

1. **Robots exclusions are incomplete.** `src/app/robots.ts` blocks `/login/`, `/reset-password/`, and `/update-password/` with trailing slashes, but not the exact route roots.
2. **Analytics measurement ID is interpolated without format validation.** A malformed `NEXT_PUBLIC_GA_MEASUREMENT_ID` would be inserted into inline script content.
3. **Cron secret comparison is not constant-time.** `src/lib/security/cron-auth.ts` uses direct string comparison.
4. **Auth callback reflects provider error text.** The login page receives raw Supabase error descriptions instead of stable application error codes.
5. **ML dataset upload ignores returned Supabase errors.** `src/app/api/ml/datasets/route.ts` does not inspect `{ error }` from inserts, so provenance persistence can fail silently.
6. **Project authorization patterns are inconsistent.** Most routes implement owner/admin checks manually rather than using the shared project authorization helper.
7. **Merchant order creation is multi-step and non-atomic.** A partial failure can leave orphaned child records.
8. **CI does not run the ML governance suite or Python compilation.** `ml-service/test_task12_1_governance.py` exists but is not part of `.github/workflows/ci.yml`.

### Low

1. `src/app/layout.tsx` loads Google Material Symbols without an explicit display strategy and triggers lint warnings.
2. Several existing pages use raw `<img>` elements.
3. The Next.js image configuration allows any HTTPS hostname.
4. `INITIAL_ADMIN_PASSWORD` in the local environment is shorter than the seed script minimum.
5. `CRON_SECRET` is absent from the local environment; the cron route therefore fails closed.

## Status labels

- **PASS:** baseline automated checks succeeded.
- **PARTIAL:** core implementation exists with residual risks.
- **FAIL:** Vercel deployment status is failing.
- **NOT TESTED:** live Supabase, live browser E2E, Lighthouse, DNS, payment provider, production migrations.

## Planned remediation in this task

1. Add page-specific SEO handling and complete robots exclusions.
2. Validate the GA4 measurement ID before script injection.
3. Make cron authentication constant-time.
4. Replace raw auth callback errors with stable codes.
5. Fail closed when ML dataset metadata cannot be persisted.
6. Add test scripts and CI coverage for governance tests and Python compilation.
7. Add regression tests for the fixed behavior.
8. Re-run all local checks and report remaining blockers, including the Vercel failure.

## Remediation completed

| Finding | Status | Change |
|---|---|---|
| Root canonical inherited by every page | Fixed | Removed root `alternates.canonical`; added `/market-intelligence` metadata layout. |
| Incomplete robots exclusions | Fixed | Added exact private route roots and `/api` root. |
| Unvalidated GA4 measurement ID | Fixed | Added `normalizeGaMeasurementId`; only `G-XXXXXXXX` shape reaches the inline script. |
| Non-constant-time cron secret comparison | Fixed | Added `timingSafeEqualString` with no early exit. |
| Provider error text reflected by auth callback | Fixed | Callback emits `access_denied`, `oauth_failed`, or `auth_exchange_failed`; login maps codes to stable copy. |
| Silent ML dataset provenance failure | Fixed | Dataset upload returns HTTP 500 when the `ml_datasets` insert fails. |
| Unauthenticated ML inference abuse | Mitigated | `/api/market/demand-analysis` now has a per-process 20/min per-IP limit. Shared limiter still recommended. |
| Guest order/phone enumeration | Mitigated | Guest order lookup has a per-process 30/min per-IP limit. |
| CI omitted governance and Python compile checks | Fixed | CI now runs `test_task12_1_governance.py`, `compileall`, and `npm test`; branch pushes under `feat/**` trigger CI. |

## Remaining blockers after remediation

- **FAIL — Vercel deployment:** the public commit status for `1d10547` reports a failed Vercel deployment. No Vercel token or linked project is available locally, and `vercel` CLI download failed with `ECONNRESET`, so logs could not be inspected. This must be resolved in the Vercel dashboard or with an authenticated session.
- **PARTIAL — ML governance:** OI-6 remains `BLOCKED`; production activation still requires genuine documented approval, signed artifacts, and registry authorization. No model was activated.
- **PARTIAL — rate limiting:** limits are per-process best effort, not globally consistent. A shared limiter is still required for production-scale abuse protection.
- **NOT TESTED:** live Supabase RLS/migrations, browser E2E, Lighthouse, DNS, payment provider, Vercel preview runtime.
- **Deferred:** CSP still allows `unsafe-eval` and broad image hosts; project authorization helpers are not yet applied uniformly to every route; merchant multi-step order writes are not fully atomic.


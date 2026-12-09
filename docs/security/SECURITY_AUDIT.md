# Security Audit (actual)

## Confirmed controls
- Frontend uses Supabase publishable/anon key only; centralized `apiFetch` attaches bearer access token for API calls and supports timeout/abort.
- Backend CORS is allowlisted (`FRONTEND_ORIGIN`/app URL + localhost), handles OPTIONS preflight, and sets explicit allowed methods/headers.
- Backend accepts `Authorization: Bearer <token>` and validates users via Supabase server-side auth (`getUser`) with cookie fallback for same-origin.
- API handlers enforce ownership/role checks (admin/store/project scoped routes). No client-supplied user ID trusted as authority.
- Service-role key is server-side only (`SUPABASE_SERVICE_ROLE_KEY`); ML/AI/Stripe/cron secrets are server-side env vars.
- ML client fails closed on missing/default `ML_SERVICE_API_KEY`.
- OI-6 supervised ML activation gate preserved (no activation bypass).
- RLS migrations remain in place and were not weakened.

## Fixes applied
- `apps/frontend/src/components/theme-configurator/ThemeConfigurator.tsx` now uses centralized `apiFetch` (prevents missing base URL/auth/timeout handling).
- `apps/frontend/src/lib/api/client.ts` emits `app:auth-expired` on 401 for both `apiRequest` and `apiFetch`.

## Remaining risks / not verified
- No live Supabase cross-user RLS negative tests executed (credentials/DB required).
- No live cross-origin auth smoke test against deployed frontend/backend.
- No automated security tests added in `tests/security` (would require safe test harness/credentials).
- Pre-existing dirty/untracked files remain untouched; review before commit.

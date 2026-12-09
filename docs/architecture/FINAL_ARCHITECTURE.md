# Final Architecture (actual)

## Canonical applications
- `apps/frontend` (Next.js 16 App Router, UI): pages/components/hooks. Calls backend via `src/lib/api/client.ts` using `NEXT_PUBLIC_API_BASE_URL` and Supabase bearer access token. No service-role keys. No backend API route handlers.
- `apps/backend` (Next.js 16 App Router, API-only): Route Handlers under `src/app/api/**` (67 route files including `/api/health` and `/api/v1/health`; `/api/v1/*` rewrites to `/api/*`). CORS allowlist + OPTIONS preflight in `src/proxy.ts`. Bearer-token + cookie Supabase auth in `src/lib/supabase/server.ts`.
- `ml-service` (FastAPI, Python): independent service; backend calls via server-side `ML_SERVICE_URL` + `ML_SERVICE_API_KEY` (fail-closed). OI-6 supervised ML activation gate remains closed.
- `supabase/migrations` (canonical): PostgreSQL/Auth/Storage/RLS migrations unchanged.

## Retained reference
- Root `src/` is retained unchanged as reference during migration. It is not the deployment source.

## Shared/config
- `config/` is canonical; `apps/frontend/config` and `apps/backend/config` are byte-identical copies required by current relative config loaders for independent Vercel builds.
- `packages/contracts|types|validators|constants` are empty scaffolds (no risky extraction performed).

## Request flow
Browser -> Frontend (Vercel) -> HTTPS `Authorization: Bearer <supabase access token>` -> Backend (Vercel) -> Supabase (RLS + auth verification) and/or ML service (server-side key). 

## Auto Store Generation (preserved)
- UI: `apps/frontend/src/app/projects/[id]/store`, `storefront-wizard`, `app/[slug]/*` storefront pages, store/theme components.
- API/domain: `apps/backend/src/app/api/projects/[id]/{store,storefront-wizard,theme-configurator}`, `api/storefront/*`, `api/stores/[id]/*`, `api/admin/stores/*`, libs `lib/storefront`, `lib/store-management`, `lib/theme`.

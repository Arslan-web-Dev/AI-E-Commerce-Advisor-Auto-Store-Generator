# Independent Frontend + Backend Deployment (FYP)

This repository now contains two independently deployable Next.js applications plus the existing Python ML service.

## Structure
- `apps/frontend` - Next.js UI (Vercel Project 1)
- `apps/backend` - Next.js Route Handler API (Vercel Project 2)
- `ml-service` - FastAPI ML service (separate Python host)
- `supabase/migrations` - existing Supabase migrations/RLS (unchanged)
- `tests/` - existing Node test suite

## Local run
Frontend:
```bash
cd apps/frontend
npm install
npm run dev   # http://localhost:3000
```

Backend:
```bash
cd apps/backend
npm install
npm run dev   # http://localhost:3001
```

Set `NEXT_PUBLIC_API_BASE_URL=http://localhost:3001` for the frontend to call the backend.

## API
- Versioned base: `/api/v1/*` (rewrite to existing handlers) and `/api/*` supported.
- Health: `GET /api/health` or `GET /api/v1/health`.

## Auth model
- Frontend uses Supabase Auth and sends `Authorization: Bearer <access_token>` to backend API requests.
- Backend validates the user via Supabase (`auth.getUser`) using the bearer token (or cookies in same-origin mode), enforces ownership/role checks in handlers, and relies on existing Supabase RLS for tenant isolation.
- Service-role keys remain server-only (backend only).

## Vercel (two projects, same repo)
1. Frontend project: Root Directory `apps/frontend`. Env: `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or anon), `NEXT_PUBLIC_APP_URL`.
2. Backend project: Root Directory `apps/backend`. Env: `SUPABASE_URL`, `SUPABASE_ANON_KEY`/publishable, `SUPABASE_SERVICE_ROLE_KEY`, `FRONTEND_ORIGIN`, `ML_SERVICE_URL`, `ML_SERVICE_API_KEY`, plus existing AI/cron/store envs as needed.
3. Configure CORS allowlist via `FRONTEND_ORIGIN`.

## Verification (this run)
- `node --test "tests/*.test.mjs"`: PASS (118/118)
- `apps/frontend npm run build`: PASS
- `apps/backend npm run build`: PASS

## Notes / limits
- Existing business logic, Supabase migrations/RLS, finance/MCDA, and ML service code preserved.
- Supervised ML remains gated by existing OI-6 policy (no activation).
- No secrets committed. Pre-existing dirty/untracked user files were not reverted.

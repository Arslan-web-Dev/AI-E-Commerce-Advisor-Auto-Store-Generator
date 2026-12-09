# Deployment Guide

## Vercel (two projects, same repo)
1. Frontend project
   - Root Directory: `apps/frontend`
   - Build: `npm run build` (or `next build --webpack` per package)
   - Env: `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or anon), `NEXT_PUBLIC_APP_URL`.
2. Backend project
   - Root Directory: `apps/backend`
   - Build: `npm run build`
   - Env: `SUPABASE_URL`, `SUPABASE_ANON_KEY`/publishable, `SUPABASE_SERVICE_ROLE_KEY`, `FRONTEND_ORIGIN`, `NEXT_PUBLIC_APP_URL`, `ML_SERVICE_URL`, `ML_SERVICE_API_KEY`, `CRON_SECRET`, plus store/domain/AI/Stripe/GitHub vars as used.

## Supabase
- Use existing `supabase/migrations` and RLS. Do not disable RLS. Do not run destructive migrations without approval.

## ML service
- Host `ml-service` on a Python-compatible platform. Install `ml-service/requirements.txt`. Set a strong `ML_SERVICE_API_KEY` (not a default placeholder). Expose HTTPS URL to backend as `ML_SERVICE_URL`.

## Verification after deploy
- `GET <backend>/api/health` returns 200.
- Frontend login works; browser sends bearer token to backend; protected API returns data.
- CORS allows only configured frontend origin.
- Auto Store flow: create/configure/publish/open slug/catalogue/cart/checkout.

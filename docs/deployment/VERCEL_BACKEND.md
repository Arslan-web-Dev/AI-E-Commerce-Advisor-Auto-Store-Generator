# Vercel Backend
- Project: Backend API (independent)
- Root Directory: `apps/backend`
- Framework: Next.js
- Build Command: `npm run build`
- Install Command: `npm install`
- Output: `.next`

## Required env (server-only)
- SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL
- SUPABASE_ANON_KEY or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
- SUPABASE_SERVICE_ROLE_KEY (server-only; privileged ops)
- FRONTEND_ORIGIN=https://<frontend-project>.vercel.app
- NEXT_PUBLIC_APP_URL=https://<frontend-project>.vercel.app
- ML_SERVICE_URL=https://<python-ml-host>
- ML_SERVICE_API_KEY=<secure-secret>
- CRON_SECRET, AI provider keys, Stripe/GitHub/store vars as used

## Security/CORS
- CORS allowlist uses FRONTEND_ORIGIN (and localhost for dev). Handles OPTIONS preflight.
- API handlers authenticate via Supabase token (`Authorization: Bearer`) and enforce existing role/ownership checks; RLS remains enabled in Supabase.

## Health
- GET /api/health
- GET /api/v1/health

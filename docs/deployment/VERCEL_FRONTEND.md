# Vercel Frontend
- Project: Frontend (independent)
- Root Directory: `apps/frontend`
- Framework: Next.js
- Build Command: `npm run build`
- Install Command: `npm install`
- Output: `.next`

## Required env
- NEXT_PUBLIC_API_BASE_URL=https://<backend-project>.vercel.app
- NEXT_PUBLIC_SUPABASE_URL=...
- NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=... (or NEXT_PUBLIC_SUPABASE_ANON_KEY)
- NEXT_PUBLIC_APP_URL=https://<frontend-project>.vercel.app

## Notes
- Frontend calls backend over HTTPS using bearer token from Supabase session.
- No service-role or ML secrets in frontend.

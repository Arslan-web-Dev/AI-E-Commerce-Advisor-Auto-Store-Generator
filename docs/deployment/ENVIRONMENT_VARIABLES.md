# Environment Variables

## Frontend (`apps/frontend`)
- `NEXT_PUBLIC_API_BASE_URL` = https://<backend-domain>
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or `NEXT_PUBLIC_SUPABASE_ANON_KEY`)
- `NEXT_PUBLIC_APP_URL`

## Backend (`apps/backend`) server-side
- `SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL`
- `SUPABASE_ANON_KEY` or `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (server-only)
- `FRONTEND_ORIGIN` (exact frontend origin for CORS)
- `NEXT_PUBLIC_APP_URL`
- `ML_SERVICE_URL`
- `ML_SERVICE_API_KEY` (non-default, server-only)
- `CRON_SECRET`
- Store/domain vars: `STORE_ROOT_DOMAIN`, `APP_HOSTNAMES`, `VERCEL_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID` (as used)
- AI vars (optional, server-only): `OPENAI_API_KEY/MODEL`, `GEMINI_API_KEY/MODEL`, `GROQ_API_KEY/MODEL`, `AI_PROMPT_VERSION`, `AI_USER_HOURLY_QUOTA`, `AI_ADVISORY_PROVIDERS`
- `STRIPE_SECRET_KEY`, `GITHUB_SYNC_TOKEN/REPO/BRANCH`, `INITIAL_ADMIN_*` as used

## ML service (`ml-service`)
- `ML_SERVICE_API_KEY` (must be strong/non-default)
- Provider keys only if used by that service (server-only)

## Rules
- Never put service-role/ML/AI/Stripe secrets in frontend or `NEXT_PUBLIC_` vars.
- Do not commit real `.env` files.

# Source Consolidation Update (post-cleanup)

## Date
- 2026-05-13 (local run)

## Safety
- Root `src/` UNTOUCHED. No deletions from root. No commit/push/deploy.
- Pre-existing dirty/untracked user files untouched.

## Post-cleanup checks (actual)
- `apps/frontend npm run build`: PASS (background completion observed).
- `apps/backend npm run build`: PASS (background completion observed).
- `apps/frontend npm run lint`: PASS (0 errors, 29 warnings; pre-existing).
- `apps/backend npm run lint`: PASS (0 errors, 5 warnings; pre-existing after cleanup).
- `apps/frontend npx tsc --noEmit`: PASS (exit 0).
- `apps/backend npx tsc --noEmit`: PASS (exit 0).
- `node --test "tests/*.test.mjs"`: PASS (118 pass, 0 fail).
- `ml-service python -m pytest -q`: NOT RUN (pytest not installed in environment: "No module named pytest").

## Canonical structure (current)
- Frontend canonical: `apps/frontend` (UI only, no API routes). Uses `src/lib/api/client.ts` for backend HTTPS + bearer token.
- Backend canonical: `apps/backend` (API route handlers + server logic + CORS/proxy + health endpoints). Backend UI components removed after proving no `@/components` imports and no UI routes.
- Shared (canonical, unchanged): `supabase/migrations/`, `ml-service/`, root `config/`.
- `src/` retained as original reference (not deleted).

## Actual duplication state (post-cleanup)
- Files present in BOTH apps: 124; identical: 120; different: 4 (intentional):
  - `app/layout.tsx` (frontend full UI shell vs backend minimal API shell)
  - `app/page.tsx` (frontend landing vs backend API status)
  - `lib/supabase/server.ts` (frontend cookie-only; backend bearer-token + cookie fallback)
  - `proxy.ts` (frontend tenant/custom-domain rewrite; backend CORS/OPTIONS/HTTPS)
- Only frontend: `lib/api/client.ts` (required).
- Only backend: `app/api/health/route.ts`, `app/api/v1/health/route.ts` (required).
- Root-only: 0 files. Root+frontend-only: 34 UI files. Root+backend-only: 65 API route files.
- `apps/backend/src/components` and `apps/backend/src/lib/visual-assets.ts` removed (unused by backend; verified).

## Shared package extraction plan (PROPOSED ONLY ? NOT EXECUTED)
Packages exist but are empty scaffolds: `packages/contracts`, `packages/types`, `packages/validators`, `packages/constants`.

Safe candidates (identical in both apps) ? extract ONLY after workspace packaging + Vercel/CI verification:
1. `src/types/*.ts` (5 files: analytics, data-collection, feature-processing, project, store-management) -> `packages/types/src/` ; update imports `@/types/*` via tsconfig paths in both apps. Low risk (types only), but requires build verification in both Vercel projects.
2. `src/lib/validation/project.ts` -> `packages/validators/src/project.ts` (used by both apps). Must keep behavior identical; note file is currently user-modified in working tree ? DO NOT move until change is settled.
3. `src/lib/constants/*` (if any shared constants) -> `packages/constants/src/`.

NOT safe to move now (do not move without proving compatibility):
- `lib/finance/*`, `lib/categories/*`, `config/category-registry` consumers ? finance/category registry are business-critical and config-path sensitive (backend build already required config copy); moving risks breaking Vercel root builds.
- `lib/supabase/*` ? intentionally different between frontend/backend (bearer support) and auth-critical.
- `lib/ml/*`, `lib/ai/*`, `lib/providers/*` ? server-side secrets/runtime behavior.
- `lib/storefront/*`, `lib/store-management/*`, `lib/theme/*` ? Auto Store Generation core; shared but high-risk to extract before end-to-end storefront verification.
- `lib/security/*`, `lib/auth/*` ? security-critical.

## Config copies
- Root `config/` is canonical (5 files). `apps/frontend/config` and `apps/backend/config` are byte-identical copies.
- Reason copies exist: `lib/categories/registry.ts` and finance/ML config loaders resolve `../../../config/...` relative to app source during build.
- Safe single-source option (future, needs verification): keep root `config/` canonical and replace app copies with a build-time copy step or workspace package (`packages/config`) / tsconfig path alias; OR keep copies but add a CI check that they match root. Do NOT remove copies yet (would break independent Vercel builds).

## Auto Store Generation preservation (verified present)
Frontend canonical contains: `app/projects/[id]/store/page.tsx`, `app/projects/[id]/storefront-wizard/page.tsx`, all `app/[slug]/**` storefront pages, `components/storefront/*`, `components/store-management/*`, `lib/storefront/*`, `lib/store-management/*`, `lib/theme/*`.
Backend canonical contains: `app/api/projects/[id]/store/route.ts`, `storefront-wizard/route.ts`, `theme-configurator/route.ts`, `app/api/storefront/**`, `app/api/stores/**`, `app/api/admin/stores/**`, and matching domain libs. No module deleted.

## Outstanding risks
- Shared code still duplicated (120 identical files across both apps) ? drift risk; extraction deferred pending safe workspace packaging.
- Frontend still contains server-side libs and auth callback route needed for its build; not all server-only code removed (safe but untidy).
- Root `src/` remains (intentional). Deletion blocked until manifest + explicit user approval.
- ML pytest unavailable in local env (deps not installed) ? only compile/import not verified here.
- Vercel monorepo install/prisma/native deps not live-verified.
- Pre-existing user-modified files (`src/lib/validation/project.ts`, `src/types/project.ts`) remain in working tree and were mirrored into apps; avoid package extraction touching them until settled.

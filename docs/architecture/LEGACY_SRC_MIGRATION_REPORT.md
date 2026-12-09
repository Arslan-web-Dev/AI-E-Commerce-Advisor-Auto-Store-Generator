# Legacy Root `src/` Migration Report

Date: 2026-12-09  
Branch/worktree: `feature/independent-frontend-backend-deployment` (`7bfaed7`) — original dirty worktree preserved (no worktree switch, no cleanup).

## 1) Safety / backup verification
- Backup branch present: `backup/pre-consolidation-20260513` @ `7bfaed7` (**VERIFIED**).
- Temp snapshot present: `C:\Users\Muhammad Arslan\AppData\Local\Temp\opencode-backup-20261209-183313` with `status.txt`, `tracked.diff`, `staged.diff`, `untracked.txt`, copied untracked files (1321) (**VERIFIED**).
- No destructive git commands used. No source files deleted. Root `src/` preserved.

## 2) Inventory result (evidence)
- Root files inventoried (`src/**`): **245**
- `apps/frontend/src/**`: **181** files
- `apps/backend/src/**`: **191** files
- Root files missing from both apps: **0**
- Root files present in both apps: **124**
- Root files only in frontend app copy: **56**
- Root files only in backend app copy: **65**
- App-only files not in root: **3** (`apps/frontend/src/lib/api/client.ts`, `apps/backend/src/app/api/health/route.ts`, `apps/backend/src/app/api/v1/health/route.ts`)

Classification:
- DUPLICATE identical (root+frontend+backend): 120
- BACKEND_MIGRATED identical: 65
- FRONTEND_MIGRATED identical: 39
- FRONTEND_MIGRATED but CONTENT DIFFERS: 17
- DUPLICATE present in both apps but CONTENT DIFFERS: 4
- BACKEND_ONLY (not in root): 2
- FRONTEND_ONLY (not in root): 1

See `docs/architecture/LEGACY_SRC_MIGRATION_INVENTORY.md`.

## 3) Diff analysis (critical)
Content differences (21 files) indicate app copies are newer than root for split architecture:
- Frontend differs (17): includes `components/theme-configurator/ThemeConfigurator.tsx` (uses `apiFetch`; root still uses older `fetch` pattern), storefront/cart/checkout/admin/market/advisory/project pages and related panels/wizard. These match the FE/BE split + UI/fix work.
- Backend differs (4): `app/layout.tsx`, `app/page.tsx`, `lib/supabase/server.ts` (bearer-token auth support), `proxy.ts` (CORS/HTTPS/proxy behavior for split deployment).
- User-modified tracked files in root: `src/lib/validation/project.ts`, `src/types/project.ts` — **byte-identical** to both app copies (SHA-256 verified), so no unique root-only change.

No root file was found to be UNIQUE_FUNCTIONALITY missing from both apps.

## 4) Reference/dependency audit
- Root app config still points to root `src`: `tsconfig.json` has `"@/*": ["./src/*"]`; root `package.json` scripts build/dev/lint root Next app. This means root `src/` is still an active build target.
- `apps/frontend/tsconfig.json` and `apps/backend/tsconfig.json` point to their own `./src/*` (isolated).
- Narrow reference scan for `../src/` / `@/src` imports in app/workflow/config files returned **0 hits** (scripted scan; not a proof of all runtime path assumptions).
- CI workflows: `frontend-ci.yml` / `backend-ci.yml` target `apps/frontend` and `apps/backend`; root `ci.yml` still exists (legacy root-oriented CI risk; needs review during consolidation).

## 5) Feature equivalence / tests
Executed in this pass (actual):
- Node tests: **PASS** — `node --test "tests/*.test.mjs"` => 118 pass, 0 fail, 0 skipped.
- ML pytest: **PASS** — 38 passed, 9 warnings (local `.venv`).

Not run in this pass (but required before deletion):
- `apps/frontend` lint / `tsc --noEmit` / build (historical PASS in previous session; not rerun now)
- `apps/backend` lint / `tsc --noEmit` / build (historical PASS in previous session; not rerun now)
- Root app build/lint/typecheck after/without root src (would fail if src removed now)
- End-to-end auth/project/feasibility/store/cart/checkout/order flows
- Live Supabase/RLS/CORS runtime verification

## 6) Removal eligibility decision
**Root `src/` is NOT eligible for removal now.** Blockers:
1. **Root app still active**: root `package.json`/`tsconfig.json`/`next.config.ts`/root CI still target root `src`. Deleting `src/` would break the root application/build contract.
2. **Uncommitted split work not consolidated**: app copies are ahead of root (21 diffs) and the whole `apps/` split is untracked/uncommitted in a dirty worktree; deletion must happen only in a controlled integration branch after verified port/commit.
3. **No isolated integration workspace prepared**: work must be done in isolated integration workspace from `origin/main`; current workspace is the dirty original worktree.
4. **Equivalence not fully proven**: no rerun of app builds/lints/typechecks in this pass; no E2E/runtime verification; historical 0-ahead fix branches not fully diff-audited.
5. **`final_sdd/` reconciliation unresolved** (`origin/main` deleted it; local untracked copy exists).

## 7) What was NOT done (safety)
- Did NOT delete root `src/`.
- Did NOT move/rename source files.
- Did NOT stage/commit/push/merge.
- Did NOT modify app/root source.

## 8) Required next controlled steps
1. Create isolated integration worktree/branch from `origin/main` (`44bb957`), preserving this dirty worktree.
2. Port verified local work in logical commits (ignore hygiene, finance/category/tests, ML, backend, frontend, CI/docs), excluding `.next`/`__pycache__`/pyc/secrets.
3. Reconfirm app builds/lints/tsc/tests on integration branch.
4. Repoint/remove root-app entrypoints (root package scripts/config/legacy CI) to approved architecture, with explicit decision recorded.
5. Only then remove root `src/` in a dedicated reversible commit after full matrix passes.

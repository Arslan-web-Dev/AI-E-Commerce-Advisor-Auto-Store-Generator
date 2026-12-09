# Final Application Structure (target, not yet fully applied)

Date: 2026-12-09
Status: **TARGET / PARTIAL** — `apps/frontend`, `apps/backend`, `ml-service`, `packages/*` scaffolds exist in the working tree, but root legacy app (`src/`, root Next config/package scripts) still exists and remains active. Root `src/` was **NOT** removed.

## Target structure

```text
/
  apps/
    frontend/                 # Next.js UI (independent deploy)
      src/                    # canonical frontend source (after migration verification)
      package.json
      next.config.ts
      tsconfig.json
    backend/                  # Next.js API-only (independent deploy)
      src/                    # canonical backend source (after migration verification)
      package.json
      next.config.ts
      tsconfig.json
  packages/                   # shared code only where justified
    config/
    database/
    shared-types/
    ui/
  ml-service/                 # FastAPI + ML pipeline (separate host)
  supabase/
    migrations/
  config/                     # versioned domain config (category registry, finance rules)
  tests/                      # Node regression/integration tests
  docs/
  .github/workflows/
```

## Current actual structure (relevant)
- `apps/frontend/src` exists (181 files) — **uncommitted local work**.
- `apps/backend/src` exists (191 files) — **uncommitted local work**.
- `src/` exists (245 files) — legacy root app copy; still referenced by root `tsconfig.json` and root `package.json` scripts.
- `ml-service/` exists (modified/untracked local work).
- `packages/` exists (scaffolds).

## Migration decision
- Root `src/` files are fully represented in app copies (0 unique root-only files), but 21 files differ because app copies contain newer split/UI/fix changes and root has 2 tracked local modifications also mirrored into app copies.
- **Do not delete root `src/` until**: integration branch from `origin/main` is created, local work is ported/committed safely, app CI/build/lint/typecheck/tests pass, root entrypoints/CI are repointed or retired by explicit decision, and migration inventory has no unresolved critical items.

## Evidence
- `docs/architecture/LEGACY_SRC_MIGRATION_INVENTORY.md`
- `docs/architecture/LEGACY_SRC_MIGRATION_REPORT.md`

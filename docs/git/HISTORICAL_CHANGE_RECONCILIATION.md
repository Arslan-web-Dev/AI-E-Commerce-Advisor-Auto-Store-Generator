# Historical Change Reconciliation

Audit date: 2026-12-09 (evidence-based; no merges performed)

## Method
- Compared branch heads and commit ancestry against `origin/main`.
- Used `git rev-list --left-right --count` and name-only diffs for high-risk branches.
- Did **not** restore/merge/delete any historical code.

## Provenance matrix (initial)

| Feature/File area | Original/Later branch evidence | Current main/origin-main status | Exclusion/change reason | Decision | Evidence |
|---|---|---|---|---|---|
| UI premium redesign (landing/auth/dashboard/wizard/projects/feasibility/storefront) | `feat/hybrid-ml-architecture` @ `7bfaed7` ("feat(ui): complete premium visual redesign across remaining pages"), 1 ahead / 1 behind origin/main | Not in `origin/main` | Unknown (not merged) | **RECOVER/INTEGRATE AFTER COMPAT CHECK** | branch head + commit msg |
| Independent FE/BE split (`apps/frontend`, `apps/backend`, API client, CORS, bearer auth, health, `/api/v1`) | Uncommitted local work on `feature/independent-frontend-backend-deployment` (dirty worktree) | Not in origin/main | In-progress local work | **RECOVER/PORT IN CONTROLLED COMMITS** | `git status`, apps dirs exist |
| Finance engine + 35-category registry + tests + configs | Uncommitted local files (`src/lib/finance/*`, `src/lib/categories/*`, `config/category-registry/*`, `config/financial-risk-rules-v1.json`, phase tests) | Not in origin/main | In-progress local work | **RECOVER/PORT** | untracked files list |
| ML service hardening/scripts/tests/fixtures/data dirs | Uncommitted local modifications + untracked (`ml-service/main.py`, `datasets/manager.py`, scripts/tests/fixtures/data dirs) | Not in origin/main | In-progress local work | **RECOVER AFTER DATA/SECRET REVIEW** | diffstat + untracked list |
| COD checkout/atomic inventory/private attachments/order status transitions | `feat/complete-fyp-modules` 17 unique commits; migrations `20261123000000/010000/020000`; touched `src/app/api/stores/[id]/orders*` | Not in origin/main | Unknown; branch diverged (77 behind) | **REQUIRES MANUAL PORT (NOT MERGE)** | rev-list 77/17, name-status |
| Production readiness SEO/security/consent/HTTPS | `feat/fyp-production-readiness` (`d3b60ec`) merged PR #11 | Present in main lineage | N/A (integrated) | **KEEP CURRENT (INTEGRATED)** | main merge commit `d84d553` |
| OAuth/project authorization hardening | `fix/task8-oauth-project-authorization` | Unknown if superseded | Unknown | **REQUIRES FILE DIFF vs origin/main** | branch exists only |
| Checkout idempotency fix | `fix/task9-checkout-order-integrity` | Unknown | Unknown | **REQUIRES FILE DIFF** | branch exists only |
| Storefront SEO/public data integrity | `fix/task10-storefront-seo-integrity` (0 ahead / 32 behind) | Likely already in main | Likely superseded/integrated | **LIKELY DO NOT RESTORE (VERIFY)** | rev-list 32/0 |
| Admin sync/analytics/market-trends API protection | `fix/task11-admin-sync-api-protection` | In main lineage | Integrated/fixed | **KEEP CURRENT** | reflog/lineage |
| ML contract/governance + registry verification | `fix/task12-ml-contract-governance`, `fix/task12-1-ml-governance-verification` | In main lineage | Integrated/fixed | **KEEP CURRENT** | reflog/lineage |
| Env file setup / README / reference Stitch deletions | `agents/env-file-setup-and-readme-update` (`e8fccb1`) 1 ahead / 86 behind; deletes many `reference/stitch/*` and touches docs/env | Not in origin/main | Unknown | **DO NOT MERGE; CHERRY-PICK ONLY SAFE DOC/ENV CHANGES** | name-only diff |
| `final_sdd` directory | `origin/main` deleted it (`44bb957`); local untracked `final_sdd/` exists | Deleted on origin/main | Remote cleanup | **REQUIRES DECISION** (preserve local copy; do not delete) | commit + local status |

## Historical exclusion classifications (required)
- A Intentional bug fix: PR #11 / task11-12 fixes — **LIKELY YES** (evidence: fix commits merged).
- B Security improvement: auth/RLS/CORS/admin-sync hardening — **LIKELY YES**.
- C Duplicate implementation: possible in complete-fyp-modules vs later main — **UNKNOWN**.
- D Architectural replacement: FE/BE split local work — **INTENTIONAL/IN-PROGRESS**.
- E Incomplete implementation: complete-fyp-modules (unmerged, missing verification) — **POSSIBLE**.
- F Accidental regression: none proven by this audit.
- G Obsolete feature: old 0-ahead fix branches — **LIKELY**.
- H Unresolved decision: final_sdd deletion vs local copy; agents/env-file branch deletions; complete-fyp-modules port scope.

## Items explicitly NOT done (safety)
- No code restored from historical branches.
- No merges/cherry-picks.
- No deletions of root `src/`, `final_sdd/`, or auto-store modules.

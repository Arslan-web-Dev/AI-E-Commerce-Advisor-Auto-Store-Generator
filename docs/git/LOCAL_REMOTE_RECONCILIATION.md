# Local/Remote Reconciliation (audit snapshot)

Audit date: 2026-12-09
Current branch: `feature/independent-frontend-backend-deployment` (`7bfaed7`)
Baseline for integration: `origin/main` (`44bb957`)

## 1) Local vs remote main
- Local `main` (`d84d553`) is behind `origin/main` (`44bb957`) by 1 commit.
- Remote-only commit: `44bb957 Delete final_sdd directory`.
- No local-only commits on `main` were found ahead of `origin/main` (count 0/1).

## 2) Uncommitted tracked modifications (LOCAL-ONLY, preserve)

| File | Classification | Evidence / note | Action |
|---|---|---|---|
| `.gitignore` | modified both-history context / local-only change | Adds ignore rule(s); also touches generated-cache ignore behavior. Must be reviewed to avoid ignoring needed source. | KEEP, review before staging |
| `ml-service/datasets/manager.py` | local-only modified | +149 lines in diffstat. | KEEP, include in ML reconciliation |
| `ml-service/main.py` | local-only modified | +42 lines in diffstat. | KEEP, include in ML reconciliation |
| `src/lib/validation/project.ts` | local-only modified | +30/-? validation changes. User/worktree change; do not discard. | KEEP, test before commit |
| `src/types/project.ts` | local-only modified | small type change. | KEEP, test before commit |
| `ml-service/**/__pycache__/*.pyc` (8 files) | local-only modified/generated | Python bytecode cache changes; not source. | EXCLUDE from commits; do not delete blindly beyond normal cleanup policy |

## 3) Untracked work (LOCAL-ONLY, preserve/review)

| Path | Classification | Notes |
|---|---|---|
| `apps/frontend/` | local-only feature work | Independent frontend app (Next.js UI). Contains build artifacts (`.next/`) and `node_modules`? not shown as modified but must not be committed. |
| `apps/backend/` | local-only feature work | Independent backend app (Next API handlers). Contains `.next/`. |
| `.github/workflows/backend-ci.yml` | local-only | New CI workflow. |
| `.github/workflows/frontend-ci.yml` | local-only | New CI workflow. |
| `.github/workflows/ml-service-ci.yml` | local-only | New CI workflow. |
| `config/category-registry/` | local-only | 35-category registry config/data. |
| `config/financial-risk-rules-v1.json` | local-only | Finance rules config. |
| `docs/architecture/` | local-only docs | Architecture/source inventory docs. |
| `docs/deployment/` | local-only docs | Independent deployment docs. |
| `docs/features/` | local-only docs | Auto-store status docs. |
| `docs/git/` | local-only docs | Created by this audit. |
| `docs/security/` | local-only docs | Security audit doc. |
| `docs/testing/` | local-only docs | Final test report. |
| `ml-service/data/` | local-only (review) | Data dir; verify no large/private/generated datasets before commit. |
| `ml-service/datasets/real_market/` | local-only (review) | Real market data; verify provenance/size/license before commit. |
| `ml-service/fixtures/` | local-only | Likely test fixtures. |
| `ml-service/scripts/` | local-only | ML scripts. |
| `ml-service/tests/` | local-only | Pytest tests. |
| `scripts/generate_category_registry.py` | local-only | Generator script. |
| `src/lib/categories/` | local-only | Category registry TS code. |
| `src/lib/finance/` | local-only | Finance engine. |
| `tests/fixtures/` | local-only | Test fixtures. |
| `tests/phase2-category-registry.test.mjs` | local-only | Node test. |
| `tests/phase3-financial-engine.test.mjs` | local-only | Node test. |
| `final_sdd/` (untracked dir observed in status) | local-only / sensitive to reconcile | `origin/main` deleted `final_sdd` directory. Local untracked `final_sdd/` exists; do not delete. Needs explicit decision: keep out of main or restore as docs/reference in agreed location. |

## 4) Remote-only / branch-only deltas (high level)

| Source | Status vs origin/main | Action |
|---|---:|---|
| `origin/main` `44bb957` delete `final_sdd` | remote-only | Reconcile with local `final_sdd/` presence carefully. |
| `feat/hybrid-ml-architecture` `7bfaed7` | 1 ahead / 1 behind | Port/rebase UI redesign onto origin/main after compatibility checks. |
| `feat/complete-fyp-modules` (17 commits) | 17 ahead / 77 behind | Manual file-by-file port. Do not merge wholesale. |
| `agents/env-file-setup-and-readme-update` | 1 ahead / 86 behind | Do not merge; cherry-pick only proven-safe env/readme bits after diff review. |
| Historical fix branches with 0 ahead | 0 ahead / many behind | Likely integrated/obsolete; confirm by file diff before delete. |

## 5) Staging policy (when integration starts)
- Stage only source/docs/config/tests/workflows intentionally selected.
- Explicitly exclude: `.env*` secrets, `__pycache__/`, `*.pyc`, `.next/`, `node_modules/`, local temp logs, large generated datasets unless intentionally versioned and approved.
- Do not use `git add .`.

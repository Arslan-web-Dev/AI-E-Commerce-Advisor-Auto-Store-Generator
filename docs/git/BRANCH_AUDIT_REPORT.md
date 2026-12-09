# Branch Audit Report

Audit date: 2026-12-09  
Repo: `Arslan-web-Dev/AI-E-Commerce-Advisor-Auto-Store-Generator`  
Audited from local repo state (no merges/commits/pushes performed).

## Safety / backup verification (PHASE 0)
- Backup branch exists: `backup/pre-consolidation-20260513` @ `7bfaed7` (verified).
- Temp snapshot exists: `C:\Users\Muhammad Arslan\AppData\Local\Temp\opencode-backup-20261209-183313` (verified; contains `status.txt`, `tracked.diff`, `staged.diff`, `untracked.txt`, copied untracked files = 1321). 
- Existing stash (not created by this audit): `stash@{0}: On main: generated pyc cache`.
- Working tree dirty before any integration: 13 modified tracked + 25 untracked top-level entries (38 status lines). **No destructive cleanup performed.**

## Remote / default branch
- `origin/main` = `44bb957547cbbbca02070bc9ac89f86ec7a4b578` ("Delete final_sdd directory", 2026-12-09) — remote default/head.
- `main` (local) = `d84d5533f12f53e8c3fc838f6170e8392be511a5` — behind `origin/main` by 1 commit.

## Branch inventory

| Branch | Scope | Head | Date | vs origin/main (behind/ahead) | Unique work summary (evidence) | Recommendation |
|---|---|---:|---|---:|---|---|
| `main` | local | `d84d553` | 2026-12-02 | 0/ -1 (behind origin/main) | Merged PR #11 production-readiness. Missing remote `44bb957`. | REQUIRED SYNC (safe fast-forward/reconcile with origin/main) |
| `origin/main` | remote | `44bb957` | 2026-12-09 | baseline | Deletes `final_sdd` directory. | KEEP (default) |
| `feature/independent-frontend-backend-deployment` | local (current) | `7bfaed7` | 2026-12-09 | 1/1 | Same commit as UI redesign + dirty worktree contains FE/BE split (`apps/frontend`, `apps/backend`), CI/docs/config/finance/categories/ml/tests changes. | REQUIRED (contains uncommitted work) |
| `feat/hybrid-ml-architecture` | local | `7bfaed7` | 2026-12-09 | 1/1 | "feat(ui): complete premium visual redesign across remaining pages" (unique). | INTEGRATE (UI) after compatibility review |
| `origin/feat/hybrid-ml-architecture` | remote | `7bfaed7` | 2026-12-09 | 1/1 | Same as local. | KEEP until integrated |
| `feat/complete-fyp-modules` | local | `608cd7f` | 2026-11-23 | 77/17 | 17 commits: COD checkout hardening, atomic order status/inventory RPC, private attachments, COD-only enforcement, 3 SQL migrations, traceability/docs. | REQUIRED REVIEW (manual port/cherry-pick candidates only) |
| `origin/feat/complete-fyp-modules` | remote | `608cd7f` | 2026-11-23 | 77/17 | Same. | KEEP until reconciled |
| `feat/fyp-production-readiness` | local/remote | `d3b60ec` | 2026-12-02 | merged (PR #11) | Security/SEO/consent/HTTPS hardening. | INTEGRATED |
| `feat/module-1-module-2-auth-wizard-hardening` | local/remote | `c779906` | 2026-11-23 | 73/0 | No unique commits vs origin/main. | LIKELY OBSOLETE (verify then delete candidate) |
| `fix/complete-module-1-module-2` | local/remote | `d067a1d` | 2026-11-24 | 66/0 | No unique commits vs origin/main. | LIKELY OBSOLETE |
| `fix/task10-storefront-seo-integrity` | local/remote | `012cfd4` | 2026-12-01 | 32/0 | No unique commits vs origin/main. | LIKELY INTEGRATED/OBSOLETE |
| `fix/task11-admin-sync-api-protection` | local/remote (remote gone) | `2fb9c81` | 2026-12-01 | in main lineage | Admin sync/analytics/trends API hardening. | INTEGRATED (local delete candidate after confirmation) |
| `fix/task12-ml-contract-governance` | local | `5fdbdaa` | 2026-12-01 | in main lineage | ML contract/governance hardening. | INTEGRATED |
| `fix/task12-1-ml-governance-verification` | local | `1b5cefd` | 2026-12-01 | in main lineage | ML registry enforcement verification. | INTEGRATED |
| `fix/task7-module3-verification` | local | `52e50d5` | 2026-11-30 | historical | Verifier stuck-run recovery. | NEEDS FILE-LEVEL CONFIRMATION |
| `fix/task8-oauth-project-authorization` | local | `e6ee70f` | 2026-11-30 | historical | OAuth redirect/project authorization hardening. | NEEDS FILE-LEVEL CONFIRMATION |
| `fix/task9-checkout-order-integrity` | local | `acc5229` | 2026-11-30 | historical | Checkout idempotency key preservation. | NEEDS FILE-LEVEL CONFIRMATION |
| `fix/batch-1-database-project-submission` | local only | `627bb68` | 2026-11-27 | historical | Currency provenance repair SQL script. | NEEDS FILE-LEVEL CONFIRMATION |
| `fix/batch-2-data-collection-ml-pipeline` | local only | `aea0b4f` | 2026-11-27 | historical | ML governance/provenance/durable sandbox jobs. | NEEDS FILE-LEVEL CONFIRMATION |
| `agents/env-file-setup-and-readme-update` | local/remote | `e8fccb1` | 2026-11-16 | 86/1 | Single old commit; touches env/docs; historical diff indicates deletions possible. | REQUIRES DECISION (do not merge) |
| `backup/pre-consolidation-20260513` | local | `7bfaed7` | 2026-12-09 | n/a | Safety backup pointer. | KEEP (backup) |

## High-risk findings
- **Dirty worktree risk:** uncommitted FE/BE split + finance/categories/ML/tests/docs are only in working tree/snapshot; they must be ported via controlled commits, not merged over.
- **`feat/complete-fyp-modules` risk:** contains DB migrations/RPC/order-checkout behavior; direct merge likely conflicts and may duplicate SQL/RPC/policies. Manual port only with schema/contract tests.
- **`agents/env-file-setup-and-readme-update` risk:** old branch with possible doc deletions (SRS/WBS/docs seen in name-only diff sample); never merge blindly.
- **`origin/main` drift:** local main missing remote deletion commit `44bb957`; integration baseline must be `origin/main`.

## Status labels (required)
- ALREADY INTEGRATED: `feat/fyp-production-readiness`, likely `fix/task11/12/12-1`.
- INTEGRATED (candidate): `feat/module-1-module-2-auth-wizard-hardening`, `fix/complete-module-1-module-2`, `fix/task10-storefront-seo-integrity` (0 ahead of origin/main) — confirm before delete.
- NOT MERGED: `feat/hybrid-ml-architecture`, `feat/complete-fyp-modules`, local uncommitted FE/BE/finance/ML work.
- OBSOLETE (provisional): none deleted.
- REQUIRES DECISION: `agents/env-file-setup-and-readme-update`, `feat/complete-fyp-modules`, local-only batch/task fix branches.

## Commands/evidence used
- `git status --short`, `git branch -avv`, `git remote -v`, `git fetch --all --prune`
- `git log --oneline --decorate --graph --all --max-count=30`
- `git reflog -n 15`
- `git rev-list --left-right --count ...` (recorded above)
- `git diff --name-only origin/main..origin/feat/complete-fyp-modules|agents/env-file-setup-and-readme-update`

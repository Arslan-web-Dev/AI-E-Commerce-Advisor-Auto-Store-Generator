# Branch Merge Report

Date: 2026-12-09
Status: NOT EXECUTED (blocked by safety constraints)

## Scope requested
- Reconcile all local/remote branches, recover valid functionality, consolidate into one stable `main`, push.

## Actions taken
- Audited local/remote refs, logs, reflog, ahead/behind counts.
- Verified backup branch `backup/pre-consolidation-20260513` and temp snapshot `opencode-backup-20261209-183313`.
- Created audit docs under `docs/git/`.

## Actions NOT taken (and why)
- No branch merges/rebases/cherry-picks performed.
- No commits/pushes.
- No branch deletions.

Reason: worktree is dirty with mixed uncommitted/untracked user/integration work (including `apps/` FE/BE split, finance/category/ML/tests/docs) and `origin/main` has diverged (remote-only `44bb957`). `feat/complete-fyp-modules` is 77 behind / 17 ahead and includes DB migrations/RPC/order-flow changes; blind merge would risk regressions/data-contract conflicts. Historical fix branches require file-level verification before porting.

## Safe integration plan (next)
1. Keep current worktree untouched; create clean integration worktree/branch from `origin/main` (`44bb957`).
2. Port local verified work in logical commits: `.gitignore` hygiene (exclude caches/build artifacts), category registry + finance + tests, ML service changes (after data review), FE/BE split (`apps/frontend`, `apps/backend`), CI/docs.
3. Compare `feat/hybrid-ml-architecture` UI commit against ported frontend; port only compatible UI changes.
4. Audit `feat/complete-fyp-modules` commit-by-commit; port only verified COD/atomic-order/security fixes with migration/RLS/RPC contract review.
5. Run full verification matrix after each group; only then PR/merge to `main`.

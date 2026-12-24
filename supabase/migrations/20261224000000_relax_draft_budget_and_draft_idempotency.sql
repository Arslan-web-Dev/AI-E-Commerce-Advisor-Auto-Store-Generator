-- Phase 3/4 production fix (wizard draft autosave):
-- 1) Drafts are created with a neutral budget_amount = 0 before the user reaches
--    Step 2. Application validation already allows 0 for drafts and enforces the
--    PKR 10,000 - 50,000,000 range at final submission. The original table
--    constraint `budget_amount > 0` rejected every Step 1 autosave with
--    PostgreSQL 23514 (check_violation), so persist drafts with `>= 0` while
--    still forbidding negative budgets.
-- 2) Support idempotent draft creation per owner via a client-generated
--    idempotency marker stored in the existing `projects.metadata` JSONB
--    (no new columns).

do $$
declare
  con record;
begin
  for con in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'projects'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%budget_amount%'
  loop
    execute format('alter table public.projects drop constraint if exists %I', con.conname);
  end loop;

  alter table public.projects
    add constraint projects_budget_amount_check check (budget_amount >= 0);
end $$;

create unique index if not exists idx_projects_owner_draft_idempotency
  on public.projects (owner_id, (metadata->>'draft_idempotency_key'))
  where metadata ? 'draft_idempotency_key'
    and nullif(metadata->>'draft_idempotency_key', '') is not null;

comment on index public.idx_projects_owner_draft_idempotency is
  'Prevents duplicate draft project creation from retried autosave requests (same owner + client idempotency key).';

notify pgrst, 'reload schema';

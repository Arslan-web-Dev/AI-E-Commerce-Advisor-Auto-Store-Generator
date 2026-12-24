-- Manual SQL-editor equivalent of
-- supabase/migrations/20261224000000_relax_draft_budget_and_draft_idempotency.sql
-- Run once in the Supabase SQL editor for the production project, then verify.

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

notify pgrst, 'reload schema';

-- Verification
select conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = 'public.projects'::regclass
  and conname = 'projects_budget_amount_check';

select indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and indexname = 'idx_projects_owner_draft_idempotency';

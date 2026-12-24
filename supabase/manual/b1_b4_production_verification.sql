-- ==============================================================================
-- Phase B1–B4 — READ-ONLY production verification (post-migration)
--
-- Purpose: verify the production Supabase project after B1 (already applied)
-- and after B2 -> B3 -> B4 are authorized and applied.
--
-- SAFETY: every statement below is a SELECT against catalog/system views or
-- table data. No INSERT/UPDATE/DELETE/DDL is performed. Run in the Supabase
-- SQL Editor (or psql) against project ref rspoyvqyzynqhiyjajbu.
--
-- Expected result for each section is noted in comments. Any deviation means
-- the corresponding phase is NOT verified.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 0. Migration history (actual recorded history in Supabase)
-- Expected: rows for 20261222000000, 20261222000100, 20261222000200, 20261222000300.
-- ------------------------------------------------------------------------------
select version
from supabase_migrations.schema_migrations
order by version desc;

with expected(phase, version) as (
  values
    ('B1', '20261222000000'),
    ('B2', '20261222000100'),
    ('B3', '20261222000200'),
    ('B4', '20261222000300')
)
select e.phase,
       e.version,
       exists (
         select 1
         from supabase_migrations.schema_migrations m
         where m.version = e.version
       ) as recorded_in_history
from expected e
order by e.version;

-- ------------------------------------------------------------------------------
-- 1. B1 — preliminary assessments (expected: already applied)
-- ------------------------------------------------------------------------------
select
  to_regclass('public.preliminary_assessments') is not null as b1_table_present,
  (
    select count(*) = 4
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'projects'
      and column_name in (
        'preliminary_assessment_id',
        'preliminary_confirmed_at',
        'preliminary_confirmed_by',
        'preliminary_confirmed_category'
      )
  ) as b1_project_columns_complete;

select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef as security_definer
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('submit_project_for_feasibility', 'confirm_project_for_feasibility')
order by p.proname;

select relrowsecurity, relforcerowsecurity
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'preliminary_assessments';
-- Expected: relrowsecurity = true AND relforcerowsecurity = true.

select policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public' and tablename = 'preliminary_assessments'
order by policyname;

-- ------------------------------------------------------------------------------
-- 2. B2 — one storefront per entrepreneur
-- Expected: unique index present, trigger present, 0 duplicate owners.
-- ------------------------------------------------------------------------------
select indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and tablename = 'stores'
  and indexname = 'uq_stores_owner_id_one_storefront';

select t.tgname,
       pg_get_triggerdef(t.oid) as trigger_def
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname = 'stores'
  and not t.tgisinternal
  and t.tgname = 'trg_stores_provisioning_eligibility';

select exists (
  select 1
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'enforce_store_provisioning_eligibility'
) as b2_function_present;

-- Duplicate owners must be 0 after the authorized resolution.
select owner_id, count(*) as store_count
from public.stores
group by owner_id
having count(*) > 1;

select count(*) as total_stores from public.stores;

-- Ownership/project integrity: expected 0 rows.
select s.id as store_id,
       s.owner_id as store_owner_id,
       s.project_id,
       p.owner_id as project_owner_id,
       p.status as project_status
from public.stores s
left join public.projects p on p.id = s.project_id
where s.project_id is not null
  and (p.id is null or p.owner_id <> s.owner_id);

-- Stores linked to draft/preliminary_ready projects: expected 0 rows after B2.
select s.id as store_id, s.project_id, p.status as project_status
from public.stores s
join public.projects p on p.id = s.project_id
where p.status::text in ('draft', 'preliminary_ready');

-- ------------------------------------------------------------------------------
-- 3. B3 — snapshot-preserving aggregation & versioned reports
-- ------------------------------------------------------------------------------
select to_regclass('public.aggregation_snapshots') is not null as b3_table_present;

select indexname, indexdef
from pg_indexes
where schemaname = 'public' and tablename = 'aggregation_snapshots'
order by indexname;
-- Expected: idx_aggregation_snapshots_* plus uq_aggregation_snapshots_run and
-- uq_aggregation_snapshots_active_project.

select relrowsecurity, relforcerowsecurity
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'aggregation_snapshots';
-- Expected: relrowsecurity = true AND relforcerowsecurity = true.

select policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public' and tablename = 'aggregation_snapshots'
order by policyname;
-- Expected: aggregation_snapshots_select / _insert / _update; NO delete policy.

select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and (
    (table_name = 'project_collection_runs'
      and column_name in ('failure_reason', 'aggregation_snapshot_id'))
    or (table_name = 'project_processing_runs'
      and column_name in ('aggregation_snapshot_id'))
    or (table_name = 'project_feasibility_runs'
      and column_name in ('report_version', 'aggregation_run_id', 'aggregation_snapshot_id', 'report_metadata'))
  )
order by table_name, column_name;
-- Expected: 8 rows.

select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef as security_definer
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'activate_aggregation_snapshot';

-- Invariant: at most one active snapshot per project. Expected 0 rows.
select project_id, count(*) as active_snapshots
from public.aggregation_snapshots
where status = 'active'
group by project_id
having count(*) > 1;

-- Invariant: one snapshot per collection run. Expected 0 rows.
select collection_run_id, count(*) as snapshots_per_run
from public.aggregation_snapshots
where collection_run_id is not null
group by collection_run_id
having count(*) > 1;

select status, count(*) as rows
from public.aggregation_snapshots
group by status
order by status;

-- ------------------------------------------------------------------------------
-- 4. B4 — separate feasibility attempts
-- ------------------------------------------------------------------------------
select to_regclass('public.feasibility_attempts') is not null as b4_table_present;

select indexname, indexdef
from pg_indexes
where schemaname = 'public' and tablename = 'feasibility_attempts'
order by indexname;

select conname,
       contype,
       pg_get_constraintdef(oid) as constraint_def
from pg_constraint
where conrelid = 'public.feasibility_attempts'::regclass
order by conname;
-- Expected: PK, FKs to projects/auth.users/preliminary_assessments/
-- project_collection_runs/aggregation_snapshots/project_processing_runs/
-- project_feasibility_runs/project_advisory_reports/feasibility_reports,
-- status check, attempt_number check, budget_currency check, and
-- uq_feasibility_attempts_project_number unique (project_id, attempt_number).

select relrowsecurity, relforcerowsecurity
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'feasibility_attempts';
-- Expected: relrowsecurity = true AND relforcerowsecurity = true.

select policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public' and tablename = 'feasibility_attempts'
order by policyname;
-- Expected: feasibility_attempts_select / _insert / _update; NO delete policy.

select t.tgname,
       pg_get_triggerdef(t.oid) as trigger_def
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname = 'feasibility_attempts'
  and not t.tgisinternal
  and t.tgname = 'trg_feasibility_attempts_immutable';

select table_name, column_name
from information_schema.columns
where table_schema = 'public'
  and column_name = 'attempt_id'
order by table_name;
-- Expected: preliminary_assessments, aggregation_snapshots,
-- project_collection_runs, project_processing_runs, project_feasibility_runs,
-- project_advisory_reports, feasibility_reports (7 tables).

select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef as security_definer
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('create_feasibility_attempt', 'confirm_feasibility_attempt')
order by p.proname;

-- Backfill: every pre-existing project has at least one attempt. Expected 0 rows.
select p.id as project_missing_attempt
from public.projects p
where not exists (
  select 1 from public.feasibility_attempts a where a.project_id = p.id
);

select
  (select count(*) from public.projects) as projects_total,
  (select count(*) from public.feasibility_attempts) as attempts_total,
  (select count(distinct project_id) from public.feasibility_attempts) as projects_with_attempts;

-- Ownership integrity: expected 0 rows.
select a.id as attempt_id,
       a.project_id,
       a.owner_id as attempt_owner_id,
       p.owner_id as project_owner_id
from public.feasibility_attempts a
join public.projects p on p.id = a.project_id
where a.owner_id <> p.owner_id;

-- Snapshot ownership integrity: expected 0 rows.
select a.id as attempt_id,
       a.project_id,
       a.owner_id as attempt_owner_id,
       s.project_id as snapshot_project_id,
       s.owner_id as snapshot_owner_id
from public.feasibility_attempts a
join public.aggregation_snapshots s on s.id = a.aggregation_snapshot_id
where a.project_id <> s.project_id
   or a.owner_id <> s.owner_id;

-- Attempt number uniqueness & monotonicity sanity: expected 0 rows.
select project_id, attempt_number, count(*) as rows
from public.feasibility_attempts
group by project_id, attempt_number
having count(*) > 1;

-- ------------------------------------------------------------------------------
-- 5. PostgREST schema-cache visibility (sanity)
-- Expected: both tables visible via API after 'notify pgrst, reload schema'.
-- ------------------------------------------------------------------------------
select
  to_regclass('public.aggregation_snapshots') is not null as aggregation_snapshots_exists,
  to_regclass('public.feasibility_attempts') is not null as feasibility_attempts_exists,
  to_regclass('public.preliminary_assessments') is not null as preliminary_assessments_exists;

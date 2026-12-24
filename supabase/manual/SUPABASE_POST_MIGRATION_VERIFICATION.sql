-- ============================================================================
-- SUPABASE POST-MIGRATION VERIFICATION (READ-ONLY)
-- AI-Powered E-Commerce Feasibility Advisor & Auto Store Generator
--
-- Run this file in Supabase Dashboard -> SQL Editor AFTER all approved sections of
-- supabase/manual/SUPABASE_COMPLETE_MASTER_IMPLEMENTATION.sql completed.
--
-- Safety: every active statement is read-only (SELECT against catalogs/data).
-- The optional behavioral self-test at the end is COMMENTED OUT and is intended
-- only for a staging/isolated database or an explicitly approved maintenance window.
--
-- Expected result: each section's diagnostic queries return the documented values
-- and the final SECTION 10 summary returns PASS for every check.
-- ============================================================================


-- ============================================================================
-- 1. PHASE OBJECT PRESENCE SUMMARY
-- ============================================================================
select
  -- B1
  to_regclass('public.preliminary_assessments') is not null as b1_table,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'submit_project_for_feasibility') as b1_submit_rpc,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'confirm_project_for_feasibility') as b1_confirm_rpc,
  -- B2
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_stores_owner_id_one_storefront') as b2_unique_index,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'stores' and t.tgname = 'trg_stores_provisioning_eligibility' and not t.tgisinternal) as b2_guard_trigger,
  -- B3
  to_regclass('public.aggregation_snapshots') is not null as b3_table,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'activate_aggregation_snapshot') as b3_activate_rpc,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'fail_aggregation_snapshot') as b3_fail_rpc,
  to_regclass('public.project_feasibility_report_counters') is not null as b3_report_counter_table,
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_project_feasibility_runs_project_version') as b3_report_version_index,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'aggregation_snapshots' and t.tgname = 'trg_aggregation_snapshots_insert_guard' and not t.tgisinternal) as b3_snapshot_insert_guard_trigger,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'aggregation_snapshots' and t.tgname = 'trg_aggregation_snapshots_lifecycle' and not t.tgisinternal) as b3_snapshot_lifecycle_trigger,
  -- B4
  to_regclass('public.feasibility_attempts') is not null as b4_table,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'create_feasibility_attempt') as b4_create_rpc,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'confirm_feasibility_attempt') as b4_confirm_rpc,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'feasibility_attempts' and t.tgname = 'trg_feasibility_attempts_linkage' and not t.tgisinternal) as b4_attempt_linkage_trigger,
  -- Storefront draft management
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'save_store_draft_version') as draft_save_rpc,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'store_draft_versions' and t.tgname = 'trg_store_draft_versions_retention' and not t.tgisinternal) as draft_retention_trigger;
-- EXPECTED: all true.


-- ============================================================================
-- 2. B1 - PRELIMINARY ASSESSMENT & CONFIRMATION GATE (BR-04)
-- ============================================================================

-- 2.1 Enum value + project columns + forced RLS.
select
  exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
    join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public' and t.typname = 'project_status' and e.enumlabel = 'preliminary_ready'
  ) as enum_preliminary_ready,
  (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.preliminary_assessments'::regclass) as preliminary_table_forced_rls,
  (select count(*) = 4 from information_schema.columns
    where table_schema = 'public' and table_name = 'projects'
      and column_name in ('preliminary_assessment_id', 'preliminary_confirmed_at',
                          'preliminary_confirmed_by', 'preliminary_confirmed_category')) as project_preliminary_columns,
  (select count(*) = 4 from information_schema.columns
    where table_schema = 'public' and table_name = 'preliminary_assessments'
      and column_name in ('assessment_version', 'engine_version', 'score', 'deterministic_estimates')) as preliminary_core_columns;
-- EXPECTED: all true.

-- 2.2 Append-only policies: select + insert exist, NO update/delete policy.
select
  count(*) filter (where cmd = 'SELECT') as select_policies,
  count(*) filter (where cmd = 'INSERT') as insert_policies,
  count(*) filter (where cmd in ('UPDATE', 'DELETE')) as forbidden_write_policies
from pg_policies
where schemaname = 'public' and tablename = 'preliminary_assessments';
-- EXPECTED: select_policies >= 1, insert_policies >= 1, forbidden_write_policies = 0.

-- 2.3 B1 RPC privileges + SECURITY DEFINER flag.
select
  p.proname,
  p.prosecdef as security_definer,
  has_function_privilege('anon', p.oid, 'execute') as anon_execute,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('submit_project_for_feasibility', 'confirm_project_for_feasibility')
order by p.proname;
-- EXPECTED: security_definer=true, anon_execute=false, authenticated_execute=true.


-- ============================================================================
-- 3. B2 - ONE STOREFRONT PER ENTREPRENEUR (BR-03)
-- ============================================================================

-- 3.1 Unique index definition check (unique, non-partial, exactly on owner_id).
select
  i.relname as index_name,
  x.indisunique as is_unique,
  x.indpred is null as is_full_index,
  pg_get_indexdef(x.indexrelid) as index_definition
from pg_index x
join pg_class i on i.oid = x.indexrelid
join pg_namespace n on n.oid = i.relnamespace
where n.nspname = 'public' and i.relname = 'uq_stores_owner_id_one_storefront';
-- EXPECTED: 1 row, is_unique=true, is_full_index=true, definition on public.stores USING btree (owner_id).

-- 3.2 Data uniqueness: owners with more than one storefront. EXPECTED: 0 rows.
select owner_id, count(*) as storefront_count, array_agg(id order by created_at) as store_ids
from public.stores
group by owner_id
having count(*) > 1;

-- 3.3 Guard trigger enabled + stores linked to draft/preliminary projects (0 rows).
select
  t.tgname,
  t.tgenabled <> 'D' as enabled,
  pg_get_functiondef(t.tgfoid) ilike '%draft%' and pg_get_functiondef(t.tgfoid) ilike '%preliminary_ready%' as blocks_draft_and_preliminary
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
where c.relname = 'stores' and t.tgname = 'trg_stores_provisioning_eligibility' and not t.tgisinternal;

select s.id as store_id, s.owner_id, s.project_id, p.status::text as project_status
from public.stores s
join public.projects p on p.id = s.project_id
where p.status::text in ('draft', 'preliminary_ready');
-- EXPECTED: 0 rows.

-- 3.4 Existing project uniqueness / owner-project ownership guard still present.
select
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_stores_project_id_task9') as project_unique_index,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'stores' and t.tgname = 'trg_stores_project_owner' and not t.tgisinternal) as project_owner_guard;
-- EXPECTED: both true.

-- 3.5 Cross-owner project links or multiple stores per project. EXPECTED: 0 rows.
select s.id as store_id, s.owner_id as store_owner, p.id as project_id, p.owner_id as project_owner
from public.stores s join public.projects p on p.id = s.project_id
where p.owner_id <> s.owner_id;

select project_id, count(*) as stores_per_project
from public.stores where project_id is not null
group by project_id having count(*) > 1;


-- ============================================================================
-- 4. B3 - AGGREGATION SNAPSHOTS, PROVENANCE & VERSIONED REPORTS (BR-05 / BR-06)
-- ============================================================================

-- 4.1 Table forced RLS + policies (SELECT/INSERT only; NO UPDATE or DELETE policy).
select
  (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.aggregation_snapshots'::regclass) as forced_rls,
  count(*) filter (where cmd = 'SELECT') as select_policies,
  count(*) filter (where cmd = 'INSERT') as insert_policies,
  count(*) filter (where cmd = 'UPDATE') as update_policies,
  count(*) filter (where cmd = 'DELETE') as delete_policies
from pg_policies
where schemaname = 'public' and tablename = 'aggregation_snapshots';
-- EXPECTED: forced_rls=true, select>=1, insert>=1, update_policies=0, delete_policies=0.
-- Lifecycle transitions are only reachable through controlled RPCs.

-- 4.1.1 Snapshot lifecycle triggers + helper privilege lockdown.
select
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
          where c.relname = 'aggregation_snapshots' and t.tgname = 'trg_aggregation_snapshots_insert_guard'
            and not t.tgisinternal and t.tgenabled <> 'D') as insert_guard_enabled,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
          where c.relname = 'aggregation_snapshots' and t.tgname = 'trg_aggregation_snapshots_lifecycle'
            and not t.tgisinternal and t.tgenabled <> 'D') as lifecycle_trigger_enabled,
  has_function_privilege('authenticated', 'public.enforce_aggregation_snapshot_insert()', 'execute') as insert_guard_exec_authenticated,
  has_function_privilege('authenticated', 'public.enforce_aggregation_snapshot_lifecycle()', 'execute') as lifecycle_exec_authenticated;
-- EXPECTED: both triggers enabled=true; helper execute privileges=false.

-- 4.2 Required columns/constraints/indexes.
select
  (select count(*) = 13 from information_schema.columns
    where table_schema = 'public' and table_name = 'aggregation_snapshots'
      and column_name in ('project_id', 'owner_id', 'collection_run_id', 'status', 'validation_status',
                          'scope_key', 'category', 'city', 'district', 'area', 'freshness_summary',
                          'provenance_summary', 'expires_at')) as snapshot_columns,
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_aggregation_snapshots_run') as one_per_run_index,
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_aggregation_snapshots_active_project') as one_active_index,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'activate_aggregation_snapshot') as activate_rpc,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'fail_aggregation_snapshot') as fail_rpc;
-- EXPECTED: all true.

-- 4.3 Versioned report columns + provenance links on pipeline tables.
select
  (select count(*) = 4 from information_schema.columns
    where table_schema = 'public' and table_name = 'project_feasibility_runs'
      and column_name in ('report_version', 'aggregation_run_id', 'aggregation_snapshot_id', 'report_metadata')) as report_version_columns,
  (select count(*) = 2 from information_schema.columns
    where table_schema = 'public' and table_name = 'project_collection_runs'
      and column_name in ('failure_reason', 'attempt_id')) as collection_run_columns,
  (select count(*) = 2 from information_schema.columns
    where table_schema = 'public' and table_name = 'project_processing_runs'
      and column_name in ('aggregation_snapshot_id', 'attempt_id')) as processing_run_columns;
-- EXPECTED: true for the required columns present in the deployed phase set.

-- 4.4 Single active snapshot per project + expired/active freshness overview.
select project_id, count(*) as active_count
from public.aggregation_snapshots
where status = 'active'
group by project_id having count(*) > 1;
-- EXPECTED: 0 rows.

select status, validation_status, count(*) as rows,
       count(*) filter (where expires_at is not null and expires_at < now()) as expired_rows
from public.aggregation_snapshots
group by status, validation_status
order by status, validation_status;
-- Informational: expired active snapshots can be refreshed; previous valid snapshots are preserved
-- (superseded/failed) and are never deleted by B3.

-- 4.5 Activation/failure RPC security + privilege checks.
select
  p.proname,
  p.prosecdef as security_definer,
  has_function_privilege('anon', p.oid, 'execute') as anon_execute,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_execute
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('activate_aggregation_snapshot', 'fail_aggregation_snapshot')
order by p.proname;
-- EXPECTED: both rows security_definer=true, anon_execute=false, authenticated_execute=true.

-- 4.6 Referential linkage for BR-06 (attempt/run -> exact snapshot): orphan checks.
select 'project_feasibility_runs.aggregation_snapshot_id' as link,
       count(*) as orphan_rows
from public.project_feasibility_runs r
left join public.aggregation_snapshots s on s.id = r.aggregation_snapshot_id
where r.aggregation_snapshot_id is not null and s.id is null
union all
select 'project_processing_runs.aggregation_snapshot_id', count(*)
from public.project_processing_runs r
left join public.aggregation_snapshots s on s.id = r.aggregation_snapshot_id
where r.aggregation_snapshot_id is not null and s.id is null;
-- EXPECTED: orphan_rows = 0 for both.

-- 4.7 Server-assigned, concurrency-safe report versioning state.
select
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_project_feasibility_runs_project_version') as report_version_unique_index,
  (select column_default is null from information_schema.columns
    where table_schema = 'public' and table_name = 'project_feasibility_runs' and column_name = 'report_version') as report_version_default_removed,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
          where c.relname = 'project_feasibility_runs' and t.tgname = 'trg_project_feasibility_runs_version'
            and not t.tgisinternal and t.tgenabled <> 'D') as report_version_trigger_enabled,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
          where c.relname = 'project_feasibility_runs' and t.tgname = 'trg_project_feasibility_runs_immutable'
            and not t.tgisinternal and t.tgenabled <> 'D') as report_immutable_trigger_enabled,
  exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'project_feasibility_runs' and cmd = 'UPDATE') as report_has_update_policy;
-- EXPECTED: first four true; report_has_update_policy=false.

select count(*) as duplicate_project_report_versions
from (
  select project_id, report_version from public.project_feasibility_runs
  group by project_id, report_version having count(*) > 1
) d;
-- EXPECTED: 0.

select count(*) as stale_report_counters
from public.projects p
where coalesce((select c.last_version from public.project_feasibility_report_counters c where c.project_id = p.id), 0)
      < coalesce((select max(fr.report_version) from public.project_feasibility_runs fr where fr.project_id = p.id), 0);
-- EXPECTED: 0 (counter is never behind existing report history).

select
  (select relrowsecurity from pg_class where oid = 'public.project_feasibility_report_counters'::regclass) as counter_rls_enabled,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'project_feasibility_report_counters') as counter_policies,
  has_table_privilege('authenticated', 'public.project_feasibility_report_counters', 'select') as counter_authenticated_select,
  has_function_privilege('authenticated', 'public.assign_project_feasibility_report_version()', 'execute') as version_helper_exec_authenticated;
-- EXPECTED: counter_rls_enabled=true, counter_policies=0, counter_authenticated_select=false,
--          version_helper_exec_authenticated=false.


-- ============================================================================
-- 5. B4 - FEASIBILITY ATTEMPTS, REPORT HISTORY & RELATIONSHIPS (BR-02 / BR-07)
-- ============================================================================

-- 5.1 Attempts table forced RLS + policies (no DELETE policy).
select
  (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.feasibility_attempts'::regclass) as forced_rls,
  count(*) filter (where cmd = 'SELECT') as select_policies,
  count(*) filter (where cmd = 'INSERT') as insert_policies,
  count(*) filter (where cmd = 'UPDATE') as update_policies,
  count(*) filter (where cmd = 'DELETE') as delete_policies
from pg_policies
where schemaname = 'public' and tablename = 'feasibility_attempts';
-- EXPECTED: forced_rls=true, select>=1, insert>=1, update>=1, delete_policies=0.

-- 5.2 Attempts uniqueness + index + immutable trigger.
select
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_feasibility_attempts_project_number') as unique_project_attempt_number,
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'idx_feasibility_attempts_project_number') as lookup_index,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'feasibility_attempts' and t.tgname = 'trg_feasibility_attempts_immutable' and not t.tgisinternal and t.tgenabled <> 'D') as immutable_trigger_enabled;
-- EXPECTED: all true.

-- 5.3 Attempt RPCs security + privileges.
select
  p.proname,
  p.prosecdef as security_definer,
  has_function_privilege('anon', p.oid, 'execute') as anon_execute,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_execute
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('create_feasibility_attempt', 'confirm_feasibility_attempt')
order by p.proname;
-- EXPECTED: security_definer=true, anon_execute=false, authenticated_execute=true.

-- 5.4 attempt_id linkage on all 7 pipeline/report tables.
select t.table_name,
       exists (select 1 from information_schema.columns c
               where c.table_schema = 'public' and c.table_name = t.table_name and c.column_name = 'attempt_id') as has_attempt_id
from (values
  ('preliminary_assessments'), ('aggregation_snapshots'), ('project_collection_runs'),
  ('project_processing_runs'), ('project_feasibility_runs'), ('project_advisory_reports'),
  ('feasibility_reports')
) as t(table_name)
order by t.table_name;
-- EXPECTED: has_attempt_id = true for all 7 rows.

-- 5.5 BR-02 unlimited projects & attempts: confirm no one-project / one-attempt restrictions.
select
  exists (
    select 1 from pg_index i join pg_class c on c.oid = i.indrelid join pg_attribute a on a.attrelid = c.oid and a.attnum = any(i.indkey)
    where c.relname = 'projects' and i.indisunique and a.attname = 'owner_id'
  ) as projects_unique_on_owner,
  exists (
    select 1 from pg_index i join pg_class c on c.oid = i.indrelid
    where c.relname = 'feasibility_attempts' and i.indisprimary
  ) as attempts_pk_on_id,
  (select count(*) from pg_index i join pg_class c on c.oid = i.indrelid
    where c.relname = 'feasibility_attempts' and i.indisunique
      and pg_get_indexdef(i.indexrelid) ilike '%(owner_id)%') as attempts_unique_on_owner_only;
-- EXPECTED: projects_unique_on_owner=false, attempts_pk_on_id=true, attempts_unique_on_owner_only=0.

-- 5.6 Attempt history integrity overview (informational).
select
  (select count(*) from public.projects) as projects_total,
  (select count(*) from public.feasibility_attempts) as attempts_total,
  (select count(*) from public.projects p where not exists (select 1 from public.feasibility_attempts a where a.project_id = p.id)) as projects_without_attempt,
  (select count(*) from (
    select project_id, attempt_number, count(*) from public.feasibility_attempts
    group by project_id, attempt_number having count(*) > 1
  ) d) as duplicate_attempt_numbers;
-- EXPECTED: duplicate_attempt_numbers = 0. projects_without_attempt is informational
-- (legacy projects are backfilled once; new projects create attempts via RPC).

-- 5.7 Linkage guards, draft-only direct INSERT policy and FX provenance validation.
select
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
          where c.relname = 'feasibility_attempts' and t.tgname = 'trg_feasibility_attempts_linkage'
            and not t.tgisinternal and t.tgenabled <> 'D') as attempt_linkage_trigger_enabled,
  exists (select 1 from pg_policies
          where schemaname = 'public' and tablename = 'feasibility_attempts' and cmd = 'INSERT'
            and with_check ilike '%draft%') as attempt_insert_policy_draft_only,
  has_function_privilege('authenticated', 'public.enforce_feasibility_attempt_linkage()', 'execute') as attempt_link_helper_exec_authenticated,
  has_function_privilege('authenticated', 'public.enforce_attempt_project_linkage()', 'execute') as artefact_link_helper_exec_authenticated;
-- EXPECTED: trigger enabled=true, draft-only policy=true, helper privileges=false.

select t.table_name,
       exists (select 1 from pg_trigger tr
               join pg_class c on c.oid = tr.tgrelid
               where c.relname = t.table_name and tr.tgname = t.trigger_name
                 and not tr.tgisinternal and tr.tgenabled <> 'D') as linkage_trigger_enabled
from (values
  ('preliminary_assessments', 'trg_preliminary_assessments_attempt_linkage'),
  ('aggregation_snapshots', 'trg_aggregation_snapshots_attempt_linkage'),
  ('project_collection_runs', 'trg_collection_runs_attempt_linkage'),
  ('project_processing_runs', 'trg_processing_runs_attempt_linkage'),
  ('project_feasibility_runs', 'trg_feasibility_runs_attempt_linkage'),
  ('project_advisory_reports', 'trg_advisory_reports_attempt_linkage'),
  ('feasibility_reports', 'trg_feasibility_reports_attempt_linkage')
) as t(table_name, trigger_name)
order by t.table_name;
-- EXPECTED: linkage_trigger_enabled = true for all 7 rows.

select
  (select pg_get_functiondef(p.oid) ilike '%Validated exchange-rate%'
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'create_feasibility_attempt' limit 1) as fx_provenance_validation_present,
  (select pg_get_functiondef(p.oid) !~ '\m278\M'
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'create_feasibility_attempt' limit 1) as no_hardcoded_fx_278;
-- EXPECTED: both true (USD conversion requires validated projects.exchange_rate provenance).


-- ============================================================================
-- 6. STOREFRONT DRAFT MANAGEMENT (BR-03A): OBJECTS, GUARDS & GRANTS
-- ============================================================================

-- 6.1 Functions exist + SECURITY DEFINER flags.
select
  p.proname,
  pg_get_function_identity_arguments(p.oid) as args,
  p.prosecdef as security_definer
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'save_store_draft_version', 'store_draft_manifest_dialect',
    'prune_store_draft_versions', 'store_draft_retention_limit',
    'store_theme_colors_valid', 'store_theme_contrast_valid',
    'prevent_store_draft_version_mutation'
  )
order by p.proname;
-- EXPECTED: all 7 present; save/prune/retention are SECURITY DEFINER.

-- 6.2 Trigger enabled + retention index + adaptive retention limit.
select
  t.tgname,
  t.tgenabled <> 'D' as enabled,
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'idx_store_draft_versions_retention') as retention_index,
  public.store_draft_retention_limit() as default_retention_limit
from pg_trigger t join pg_class c on c.oid = t.tgrelid
where c.relname = 'store_draft_versions'
  and t.tgname in ('trg_store_draft_versions_retention', 'trg_store_draft_versions_immutable')
  and not t.tgisinternal
order by t.tgname;
-- EXPECTED: 2 rows, both enabled=true; retention_index=true; default_retention_limit=3
-- (current draft + 2 previous versions).

-- 6.3 Guard + RPC implementation invariants (static checks on function bodies).
select
  (select pg_get_functiondef(p.oid) ilike '%app.draft_retention_prune%'
          and pg_get_functiondef(p.oid) ilike '%pg_trigger_depth()%'
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'prevent_store_draft_version_mutation' limit 1) as append_only_delete_guarded,
  (select pg_get_functiondef(p.oid) ilike '%store_draft_retention_limit()%'
          and pg_get_functiondef(p.oid) ilike '%store_id = new.store_id%'
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'prune_store_draft_versions' limit 1) as retention_limits_same_store,
  (select pg_get_functiondef(p.oid) ilike '%p_expected_version%'
          and pg_get_functiondef(p.oid) ilike '%DRAFT_VERSION_CONFLICT%'
          and pg_get_functiondef(p.oid) ilike '%pg_advisory_xact_lock%'
          and pg_get_functiondef(p.oid) ilike '%for update%'
          and pg_get_functiondef(p.oid) ilike '%store_draft_manifest_dialect%'
          and pg_get_functiondef(p.oid) not ilike '%p_approval_ref%'
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'save_store_draft_version' limit 1) as save_rpc_guards;
-- EXPECTED: all true.

-- 6.4 Privileges: anon/public denied; authenticated allowed only on the save RPC.
select
  has_function_privilege('anon', 'public.save_store_draft_version(uuid, jsonb, text, text, uuid, integer)', 'execute') as save_rpc_anon,
  has_function_privilege('authenticated', 'public.save_store_draft_version(uuid, jsonb, text, text, uuid, integer)', 'execute') as save_rpc_authenticated,
  has_function_privilege('service_role', 'public.save_store_draft_version(uuid, jsonb, text, text, uuid, integer)', 'execute') as save_rpc_service_role,
  has_function_privilege('authenticated', 'public.store_draft_manifest_dialect(jsonb)', 'execute') as validator_authenticated,
  has_function_privilege('authenticated', 'public.store_draft_retention_limit()', 'execute') as limit_authenticated,
  has_function_privilege('anon', 'public.prune_store_draft_versions()', 'execute') as prune_anon;
-- EXPECTED: save_rpc_anon=false, save_rpc_authenticated=true, save_rpc_service_role=true,
-- validator_authenticated=false, limit_authenticated=false, prune_anon=false.

-- 6.5 RLS enforced on stores / store_draft_versions / store_wizard_sessions with policies.
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as forced_rls,
  (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policy_count
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('stores', 'store_draft_versions', 'store_wizard_sessions')
  and c.relkind = 'r'
order by c.relname;
-- EXPECTED: all rows rls_enabled=true, forced_rls=true, policy_count >= 1.

-- 6.6 Dialect validator accepts both approved dialects and rejects invalid shapes.
select
  public.store_draft_manifest_dialect(jsonb_build_object(
    'schemaVersion', 'theme.v1', 'storeName', 'Store A', 'storeCategory', 'Grocery',
    'answers', jsonb_build_object('paletteId', 'emerald', 'navbarStyle', 'classic', 'heroStyle', 'split', 'productGrid', 'grid'),
    'colors', jsonb_build_object('primary', '#0F5132', 'secondary', '#D4A017', 'surface', '#FFFFFF', 'onPrimary', '#FFFFFF', 'onSurface', '#1F2937'),
    'generation', jsonb_build_object(
      'provider', 'rule_fallback', 'model', 'deterministic-theme-v1', 'fallback', true,
      'promptVersion', 'theme-prompt-v1', 'generatedAt', '2026-01-01T00:00:00.000Z',
      'attempts', 0, 'adjustedColors', '[]'::jsonb,
      'contrast', jsonb_build_object('primaryOnSurface', 8.1, 'secondaryOnSurface', 4.9, 'onPrimaryOnPrimary', 7.2, 'onSurfaceOnSurface', 15.3),
      'originalColors', jsonb_build_object('primary', '#0F5132', 'secondary', '#D4A017', 'surface', '#FFFFFF', 'onPrimary', '#FFFFFF', 'onSurface', '#1F2937')
    )
  )) as theme_v1_dialect,
  public.store_draft_manifest_dialect(jsonb_build_object(
    'manifest_version', 'v1.0', 'template_id', 'high-density-catalog',
    'variants', '{}'::jsonb, 'pages', '["home"]'::jsonb,
    'theme_tokens', jsonb_build_object('primary', '#0F5132', 'secondary', '#D4A017', 'surface', '#FFFFFF',
      'font_display', 'Inter', 'font_body', 'Inter', 'border_radius', '8px'),
    'optional_sections', '[]'::jsonb, 'disabled_integration_sections', '[]'::jsonb,
    'content_slots', '{}'::jsonb, 'missing_requirements', '[]'::jsonb,
    'compatibility_violations', '[]'::jsonb, 'generated_at', '2026-01-01T00:00:00.000Z'
  )) as compiler_dialect,
  public.store_draft_manifest_dialect('{}'::jsonb) as empty_object_dialect,
  public.store_draft_manifest_dialect(jsonb_build_object('schemaVersion', 'theme.v2')) as invalid_schema_dialect;
-- EXPECTED: theme_v1_dialect='theme.v1', compiler_dialect='store_manifest.v1',
-- empty_object_dialect=null, invalid_schema_dialect=null.


-- ============================================================================
-- 7. STOREFRONT UNIQUENESS + LATEST-DRAFT / VERSION-RETENTION STATE CHECKS
-- ============================================================================

-- 7.1 Storefront uniqueness (EXPECTED: 0 rows).
select owner_id, count(*) as storefront_count
from public.stores
group by owner_id
having count(*) > 1;

-- 7.2 Latest draft alignment: for every store with draft rows, the newest draft row
-- must match the current stores.theme_config and theme_config_version must be >= the
-- newest version_number. Any mismatch here indicates a direct/legacy write that
-- bypassed save_store_draft_version and should be reviewed (not auto-deleted).
with latest as (
  select distinct on (d.store_id)
    d.store_id, d.id as latest_version_id, d.version_number, d.version_label,
    d.created_at, d.manifest, d.manifest_version
  from public.store_draft_versions d
  order by d.store_id, d.created_at desc, d.version_number desc nulls last, d.id desc
)
select
  s.id as store_id, s.owner_id, s.project_id, s.slug,
  s.theme_config_version,
  l.version_number as latest_version_number,
  l.version_label as latest_version_label,
  l.created_at as latest_version_created_at,
  (l.manifest = s.theme_config) as latest_manifest_matches_theme_config,
  (coalesce(s.theme_config_version, 0) >= coalesce(l.version_number, 0)) as version_counter_ahead
from public.stores s
join latest l on l.store_id = s.id
where l.manifest is distinct from s.theme_config
   or coalesce(s.theme_config_version, 0) < coalesce(l.version_number, 0);
-- EXPECTED after saves through save_store_draft_version: 0 rows.
-- Legacy/unmodified storefronts may appear as informational mismatches; do not
-- automatically rewrite or reassign them.

-- 7.3 Stores without any draft version row (informational; e.g., only theme_config set).
select s.id as store_id, s.owner_id, s.project_id, s.slug, s.theme_config_version
from public.stores s
where not exists (select 1 from public.store_draft_versions d where d.store_id = s.id)
order by s.created_at;
-- EXPECTED: empty or known legacy stores only.

-- 7.4 Retention state: rows beyond the configured limit. The migration does NOT
-- delete pre-existing rows; a store should have <= store_draft_retention_limit() rows
-- after its next save through save_store_draft_version.
select
  d.store_id,
  count(*) as draft_rows,
  public.store_draft_retention_limit() as retention_limit,
  greatest(count(*) - public.store_draft_retention_limit(), 0) as excess_rows
from public.store_draft_versions d
group by d.store_id
having count(*) > 3
order by excess_rows desc;
-- EXPECTED: 0 rows on stores that have been saved after migration; informational
-- for untouched legacy stores until their next save.

-- 7.5 Version-number integrity: duplicate (store_id, version_number) check (should be
-- impossible due to partial unique index) + per-store version summary.
select store_id, version_number, count(*) as duplicate_rows
from public.store_draft_versions
where version_number is not null
group by store_id, version_number
having count(*) > 1;

select
  store_id,
  count(*) as rows,
  count(*) filter (where version_number is null) as unversioned_rows,
  min(version_number) as min_version,
  max(version_number) as max_version,
  max(created_at) as latest_created_at
from public.store_draft_versions
group by store_id
order by store_id;

-- 7.6 Draft manifest dialect inventory (preserve both dialects; never merge/transfer
-- automatically because compiler v1.0 and theme.v1 are not schema-compatible).
select
  d.store_id,
  count(*) as rows,
  count(*) filter (where d.manifest->>'schemaVersion' = 'theme.v1') as theme_v1_rows,
  count(*) filter (where d.manifest ? 'manifest_version' and d.manifest->>'manifest_version' = 'v1.0') as compiler_v1_rows,
  count(*) filter (where d.version_number is null) as unversioned_rows,
  count(*) filter (where d.manifest is null or jsonb_typeof(d.manifest) <> 'object' or d.manifest = '{}'::jsonb) as invalid_rows
from public.store_draft_versions d
group by d.store_id
order by d.store_id;


-- ============================================================================
-- 8. RELATIONSHIP / FOREIGN KEY VERIFICATION (missing FKs only)
-- ============================================================================
with required(table_name, column_name, ref_table) as (
  values
    ('preliminary_assessments', 'project_id', 'projects'),
    ('projects', 'preliminary_assessment_id', 'preliminary_assessments'),
    ('aggregation_snapshots', 'project_id', 'projects'),
    ('aggregation_snapshots', 'collection_run_id', 'project_collection_runs'),
    ('project_processing_runs', 'aggregation_snapshot_id', 'aggregation_snapshots'),
    ('project_feasibility_runs', 'aggregation_run_id', 'project_collection_runs'),
    ('project_feasibility_runs', 'aggregation_snapshot_id', 'aggregation_snapshots'),
    ('feasibility_attempts', 'project_id', 'projects'),
    ('feasibility_attempts', 'preliminary_assessment_id', 'preliminary_assessments'),
    ('feasibility_attempts', 'aggregation_run_id', 'project_collection_runs'),
    ('feasibility_attempts', 'aggregation_snapshot_id', 'aggregation_snapshots'),
    ('feasibility_attempts', 'processing_run_id', 'project_processing_runs'),
    ('feasibility_attempts', 'feasibility_report_id', 'project_feasibility_runs'),
    ('feasibility_attempts', 'advisory_report_id', 'project_advisory_reports'),
    ('feasibility_attempts', 'legacy_report_id', 'feasibility_reports'),
    ('preliminary_assessments', 'attempt_id', 'feasibility_attempts'),
    ('aggregation_snapshots', 'attempt_id', 'feasibility_attempts'),
    ('project_collection_runs', 'attempt_id', 'feasibility_attempts'),
    ('project_processing_runs', 'attempt_id', 'feasibility_attempts'),
    ('project_feasibility_runs', 'attempt_id', 'feasibility_attempts'),
    ('project_advisory_reports', 'attempt_id', 'feasibility_attempts'),
    ('feasibility_reports', 'attempt_id', 'feasibility_attempts'),
    ('stores', 'project_id', 'projects'),
    ('store_draft_versions', 'store_id', 'stores'),
    ('store_draft_versions', 'wizard_session_id', 'store_wizard_sessions'),
    ('store_draft_versions', 'project_id', 'projects'),
    ('store_draft_versions', 'feasibility_run_id', 'project_feasibility_runs')
)
select r.table_name, r.column_name, r.ref_table
from required r
where not exists (
  select 1
  from pg_constraint con
  join pg_class c on c.oid = con.conrelid
  join pg_namespace n on n.oid = c.relnamespace
  join pg_class rc on rc.oid = con.confrelid
  join pg_attribute a on a.attrelid = c.oid and a.attnum = any(con.conkey)
  join pg_attribute ra on ra.attrelid = rc.oid and ra.attnum = any(con.confkey)
  where con.contype = 'f'
    and n.nspname = 'public'
    and c.relname = r.table_name
    and a.attname = r.column_name
    and rc.relname = r.ref_table
);
-- EXPECTED: 0 rows (all required foreign keys present).


-- ============================================================================
-- 9. RLS / AUTHORIZATION SUMMARY (BR-01)
-- ============================================================================
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as forced_rls,
  (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policy_count,
  (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.cmd = 'DELETE') as delete_policy_count
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind = 'r'
  and c.relname in (
    'projects', 'preliminary_assessments', 'feasibility_attempts',
    'aggregation_snapshots', 'feasibility_reports', 'project_collection_runs',
    'project_processing_runs', 'project_feasibility_runs', 'project_advisory_reports',
    'stores', 'store_draft_versions', 'store_wizard_sessions'
  )
order by c.relname;
-- EXPECTED: rls_enabled=true and forced_rls=true for every row; new append-only
-- phase tables have delete_policy_count=0; store_draft_versions keeps its owner
-- FOR ALL policy but direct DELETE remains blocked by the append-only trigger.

select
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'is_admin') as is_admin_helper,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'can_access_project') as can_access_project_helper,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'can_manage_store') as can_manage_store_helper;
-- EXPECTED: all true.


-- ============================================================================
-- 10. FINAL PASS/FAIL SUMMARY
-- ============================================================================
with checks as (
  select 'b1_preliminary_table' as check_name,
         to_regclass('public.preliminary_assessments') is not null as pass
  union all
  select 'b1_rpcs', exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                            where n.nspname = 'public' and p.proname in ('submit_project_for_feasibility', 'confirm_project_for_feasibility')
                            having count(*) = 2)
  union all
  select 'b2_unique_index', exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_stores_owner_id_one_storefront')
  union all
  select 'b2_no_duplicate_owners', not exists (select 1 from public.stores group by owner_id having count(*) > 1)
  union all
  select 'b2_guard_trigger', exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
                                      where c.relname = 'stores' and t.tgname = 'trg_stores_provisioning_eligibility' and not t.tgisinternal)
  union all
  select 'b3_snapshot_table', to_regclass('public.aggregation_snapshots') is not null
  union all
  select 'b3_activate_rpc', exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'activate_aggregation_snapshot')
  union all
  select 'b3_fail_rpc', exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'fail_aggregation_snapshot')
  union all
  select 'b3_no_snapshot_update_policy', not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'aggregation_snapshots' and cmd = 'UPDATE')
  union all
  select 'b3_snapshot_lifecycle_triggers', exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
                                                    where c.relname = 'aggregation_snapshots' and t.tgname = 'trg_aggregation_snapshots_insert_guard' and not t.tgisinternal)
                                               and exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
                                                    where c.relname = 'aggregation_snapshots' and t.tgname = 'trg_aggregation_snapshots_lifecycle' and not t.tgisinternal)
  union all
  select 'b3_report_version_index', exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_project_feasibility_runs_project_version')
  union all
  select 'b3_report_version_default_removed', (select column_default is null from information_schema.columns
                                               where table_schema = 'public' and table_name = 'project_feasibility_runs' and column_name = 'report_version')
  union all
  select 'b3_report_version_trigger', exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
                                               where c.relname = 'project_feasibility_runs' and t.tgname = 'trg_project_feasibility_runs_version' and not t.tgisinternal)
  union all
  select 'b3_report_counter_table', to_regclass('public.project_feasibility_report_counters') is not null
  union all
  select 'b3_no_duplicate_report_versions', not exists (
    select 1 from public.project_feasibility_runs group by project_id, report_version having count(*) > 1
  )
  union all
  select 'b3_report_counters_not_behind', not exists (
    select 1 from public.projects p
    where coalesce((select c.last_version from public.project_feasibility_report_counters c where c.project_id = p.id), 0)
          < coalesce((select max(fr.report_version) from public.project_feasibility_runs fr where fr.project_id = p.id), 0)
  )
  union all
  select 'b3_single_active_snapshot', not exists (select 1 from public.aggregation_snapshots where status = 'active' group by project_id having count(*) > 1)
  union all
  select 'b4_attempts_table', to_regclass('public.feasibility_attempts') is not null
  union all
  select 'b4_rpcs', exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                            where n.nspname = 'public' and p.proname in ('create_feasibility_attempt', 'confirm_feasibility_attempt')
                            having count(*) = 2)
  union all
  select 'b4_unique_project_attempt_number', exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_feasibility_attempts_project_number')
  union all
  select 'b4_immutable_trigger', exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
                                         where c.relname = 'feasibility_attempts' and t.tgname = 'trg_feasibility_attempts_immutable' and not t.tgisinternal)
  union all
  select 'b4_attempt_linkage_trigger', exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
                                               where c.relname = 'feasibility_attempts' and t.tgname = 'trg_feasibility_attempts_linkage' and not t.tgisinternal)
  union all
  select 'b4_artefact_linkage_triggers', (
    select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where c.relname in ('preliminary_assessments', 'aggregation_snapshots', 'project_collection_runs',
                        'project_processing_runs', 'project_feasibility_runs', 'project_advisory_reports',
                        'feasibility_reports')
      and t.tgname in ('trg_preliminary_assessments_attempt_linkage', 'trg_aggregation_snapshots_attempt_linkage',
                       'trg_collection_runs_attempt_linkage', 'trg_processing_runs_attempt_linkage',
                       'trg_feasibility_runs_attempt_linkage', 'trg_advisory_reports_attempt_linkage',
                       'trg_feasibility_reports_attempt_linkage')
      and not t.tgisinternal and t.tgenabled <> 'D'
  ) = 7
  union all
  select 'b4_fx_provenance_validation',
         (select pg_get_functiondef(p.oid) ilike '%Validated exchange-rate%'
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'create_feasibility_attempt' limit 1)
         and (select pg_get_functiondef(p.oid) !~ '\m278\M'
              from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'create_feasibility_attempt' limit 1)
  union all
  select 'draft_save_rpc', exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'save_store_draft_version')
  union all
  select 'draft_retention_trigger', exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
                                            where c.relname = 'store_draft_versions' and t.tgname = 'trg_store_draft_versions_retention' and not t.tgisinternal)
  union all
  select 'draft_default_retention_3', public.store_draft_retention_limit() = 3
  union all
  select 'draft_save_rpc_anon_denied', not has_function_privilege('anon', 'public.save_store_draft_version(uuid, jsonb, text, text, uuid, integer)', 'execute')
  union all
  select 'draft_save_rpc_authenticated_allowed', has_function_privilege('authenticated', 'public.save_store_draft_version(uuid, jsonb, text, text, uuid, integer)', 'execute')
  union all
  select 'draft_validator_rejects_invalid_and_empty',
         public.store_draft_manifest_dialect('{"schemaVersion":"theme.v1"}'::jsonb) is null
         and public.store_draft_manifest_dialect('{}'::jsonb) is null
  union all
  select 'all_required_fks_present', not exists (
    select 1 from (values
      ('preliminary_assessments', 'project_id', 'projects'),
      ('projects', 'preliminary_assessment_id', 'preliminary_assessments'),
      ('aggregation_snapshots', 'project_id', 'projects'),
      ('aggregation_snapshots', 'collection_run_id', 'project_collection_runs'),
      ('project_processing_runs', 'aggregation_snapshot_id', 'aggregation_snapshots'),
      ('project_feasibility_runs', 'aggregation_run_id', 'project_collection_runs'),
      ('project_feasibility_runs', 'aggregation_snapshot_id', 'aggregation_snapshots'),
      ('feasibility_attempts', 'project_id', 'projects'),
      ('feasibility_attempts', 'preliminary_assessment_id', 'preliminary_assessments'),
      ('feasibility_attempts', 'aggregation_run_id', 'project_collection_runs'),
      ('feasibility_attempts', 'aggregation_snapshot_id', 'aggregation_snapshots'),
      ('feasibility_attempts', 'processing_run_id', 'project_processing_runs'),
      ('feasibility_attempts', 'feasibility_report_id', 'project_feasibility_runs'),
      ('feasibility_attempts', 'advisory_report_id', 'project_advisory_reports'),
      ('feasibility_attempts', 'legacy_report_id', 'feasibility_reports'),
      ('preliminary_assessments', 'attempt_id', 'feasibility_attempts'),
      ('aggregation_snapshots', 'attempt_id', 'feasibility_attempts'),
      ('project_collection_runs', 'attempt_id', 'feasibility_attempts'),
      ('project_processing_runs', 'attempt_id', 'feasibility_attempts'),
      ('project_feasibility_runs', 'attempt_id', 'feasibility_attempts'),
      ('project_advisory_reports', 'attempt_id', 'feasibility_attempts'),
      ('feasibility_reports', 'attempt_id', 'feasibility_attempts'),
      ('stores', 'project_id', 'projects'),
      ('store_draft_versions', 'store_id', 'stores'),
      ('store_draft_versions', 'wizard_session_id', 'store_wizard_sessions'),
      ('store_draft_versions', 'project_id', 'projects'),
      ('store_draft_versions', 'feasibility_run_id', 'project_feasibility_runs')
    ) r(table_name, column_name, ref_table)
    where not exists (
      select 1 from pg_constraint con
      join pg_class c on c.oid = con.conrelid
      join pg_namespace n on n.oid = c.relnamespace
      join pg_class rc on rc.oid = con.confrelid
      join pg_attribute a on a.attrelid = c.oid and a.attnum = any(con.conkey)
      where con.contype = 'f' and n.nspname = 'public'
        and c.relname = r.table_name and a.attname = r.column_name and rc.relname = r.ref_table
    )
  )
)
select check_name, case when pass then 'PASS' else 'FAIL' end as status
from checks
order by check_name;
-- EXPECTED: every row has status = PASS. Any FAIL must be investigated before
-- declaring B1/B2/B3/B4/storefront-draft management complete.


-- ============================================================================
-- OPTIONAL BEHAVIORAL SELF-TEST (COMMENTED OUT BY DEFAULT)
-- ============================================================================
-- Run ONLY on a staging/isolated database clone, or in production only after
-- explicit approval and with the transaction rolled back. It creates an ephemeral
-- auth user + project + storefront rows inside a single transaction and rolls
-- everything back; no production data is persisted. This mirrors the automated
-- local verification in tmp/supabase_audit/verify_draft_retention.mjs (46 checks).
--
-- begin;
-- -- Create an isolated synthetic user and a submitted project, then call:
-- --   select public.save_store_draft_version(<project_id>, <valid theme.v1 manifest>,
-- --          'theme.v1', 'v1', null, 0);
-- -- Expect version_number=1, retained_versions=1, store_created=true.
-- -- Repeat saves with expected_version = previous + 1 four times.
-- -- Expect retained_versions=3 each time (latest current + 2 previous).
-- -- Call again with a stale expected_version (previous - 1).
-- -- Expect error DRAFT_VERSION_CONFLICT and no new version row.
-- -- Call with an invalid manifest (e.g. theme.v1 colors.primary = 'green').
-- -- Expect error 'Invalid storefront draft manifest' and stores.theme_config unchanged.
-- -- Assert: one stores row for the owner, no second storefront, and
-- --         store_draft_versions count = 3.
-- rollback;
-- ============================================================================
-- END OF POST-MIGRATION VERIFICATION
-- ============================================================================

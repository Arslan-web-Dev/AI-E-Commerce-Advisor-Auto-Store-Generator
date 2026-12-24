-- ============================================================================
-- SUPABASE PRODUCTION PREFLIGHT (READ-ONLY)
-- AI-Powered E-Commerce Feasibility Advisor & Auto Store Generator
--
-- Purpose : Inspect the EXISTING production Supabase database before running any
--           section of supabase/manual/SUPABASE_COMPLETE_MASTER_IMPLEMENTATION.sql.
-- Safety  : Every statement in this file is a read-only SELECT against catalog or
--           application tables. No INSERT/UPDATE/DELETE/DDL, no temp tables, no
--           RLS changes. Safe to run in Supabase Dashboard -> SQL Editor.
-- Output  : Review every result set against the "EXPECTED" comments before you
--           approve any production-changing section.
-- ============================================================================


-- ============================================================================
-- 1. REQUIRED BASE SCHEMA (created by pre-existing migrations 1-31)
-- ============================================================================

-- 1.1 Required base tables. EXPECTED: all true. If any is false, STOP and apply
-- the missing base migrations before the B1-B4/draft master implementation.
select
  to_regclass('public.projects') is not null as projects,
  to_regclass('public.stores') is not null as stores,
  to_regclass('public.store_draft_versions') is not null as store_draft_versions,
  to_regclass('public.store_wizard_sessions') is not null as store_wizard_sessions,
  to_regclass('public.feasibility_reports') is not null as feasibility_reports,
  to_regclass('public.project_collection_runs') is not null as project_collection_runs,
  to_regclass('public.project_processing_runs') is not null as project_processing_runs,
  to_regclass('public.project_feasibility_runs') is not null as project_feasibility_runs,
  to_regclass('public.project_advisory_reports') is not null as project_advisory_reports,
  to_regclass('public.products') is not null as products,
  to_regclass('public.orders') is not null as orders,
  to_regclass('public.customers') is not null as customers;

-- 1.2 Required columns for stores / store_draft_versions / projects / wizard sessions.
-- EXPECTED: every row has present = true.
with required(table_name, column_name) as (
  values
    ('stores', 'id'), ('stores', 'owner_id'), ('stores', 'project_id'),
    ('stores', 'name'), ('stores', 'slug'), ('stores', 'status'),
    ('stores', 'theme_config'), ('stores', 'theme_config_version'),
    ('stores', 'theme_updated_at'), ('stores', 'updated_at'),
    ('store_draft_versions', 'id'), ('store_draft_versions', 'store_id'),
    ('store_draft_versions', 'wizard_session_id'), ('store_draft_versions', 'project_id'),
    ('store_draft_versions', 'manifest'), ('store_draft_versions', 'manifest_version'),
    ('store_draft_versions', 'compile_status'), ('store_draft_versions', 'compile_errors'),
    ('store_draft_versions', 'approval_ref'), ('store_draft_versions', 'version_label'),
    ('store_draft_versions', 'version_number'), ('store_draft_versions', 'created_at'),
    ('store_wizard_sessions', 'id'), ('store_wizard_sessions', 'owner_id'),
    ('store_wizard_sessions', 'project_id'), ('store_wizard_sessions', 'answers'),
    ('projects', 'id'), ('projects', 'owner_id'), ('projects', 'title'),
    ('projects', 'category'), ('projects', 'status'), ('projects', 'city'),
    ('projects', 'target_location'), ('projects', 'lat'), ('projects', 'lng'),
    ('projects', 'radius_km'), ('projects', 'budget_pkr'), ('projects', 'budget_currency'),
    ('projects', 'exchange_rate'), ('projects', 'exchange_rate_source'), ('projects', 'exchange_rate_timestamp')
)
select
  r.table_name,
  r.column_name,
  exists (
    select 1 from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name = r.table_name
      and c.column_name = r.column_name
  ) as present
from required r
where not exists (
  select 1 from information_schema.columns c
  where c.table_schema = 'public'
    and c.table_name = r.table_name
    and c.column_name = r.column_name
);
-- EXPECTED: 0 rows (query returns ONLY missing columns). If rows appear, STOP.

-- 1.3 Forced RLS / existing policies on core tables.
-- EXPECTED: forced_rls = true for all; store_draft_versions/store_wizard_sessions
-- have owner policies; preliminary_assessments exists on production (B1 applied).
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as forced_rls,
  (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policy_count
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('stores', 'store_draft_versions', 'store_wizard_sessions', 'projects', 'preliminary_assessments')
  and c.relkind = 'r'
order by c.relname;

-- 1.4 Existing storefront guards (append-only guard + project owner guard + B2 objects).
-- EXPECTED before production migration: immutable_guard_present = true;
-- project_owner_guard_present = true; b2_index_present = false; b2_trigger_present = false.
select
  exists (
    select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where c.relname = 'store_draft_versions' and t.tgname = 'trg_store_draft_versions_immutable' and not t.tgisinternal
  ) as immutable_guard_present,
  exists (
    select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where c.relname = 'stores' and t.tgname = 'trg_stores_project_owner' and not t.tgisinternal
  ) as project_owner_guard_present,
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_stores_owner_id_one_storefront') as b2_index_present,
  exists (
    select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where c.relname = 'stores' and t.tgname = 'trg_stores_provisioning_eligibility' and not t.tgisinternal
  ) as b2_trigger_present;


-- ============================================================================
-- 2. PHASE OBJECT INVENTORY (what is already applied vs pending)
-- ============================================================================

-- 2.1 B1 / B2 / B3 / B4 / storefront-draft object presence (catalog checks only;
--     safe even when later-phase objects do not exist yet).
-- EXPECTED on production per read-only REST verification (2026-12-23):
--   b1_* = true; b2_* = false; b3_* = false; b4_* = false; draft_* = false.
select
  -- B1
  to_regclass('public.preliminary_assessments') is not null as b1_table,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'submit_project_for_feasibility') as b1_submit_rpc,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'confirm_project_for_feasibility') as b1_confirm_rpc,
  (select count(*) = 4 from information_schema.columns
    where table_schema = 'public' and table_name = 'projects'
      and column_name in ('preliminary_assessment_id', 'preliminary_confirmed_at',
                          'preliminary_confirmed_by', 'preliminary_confirmed_category')) as b1_project_columns,
  -- B2
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_stores_owner_id_one_storefront') as b2_unique_index,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'stores' and t.tgname = 'trg_stores_provisioning_eligibility' and not t.tgisinternal) as b2_guard_trigger,
  -- B3
  to_regclass('public.aggregation_snapshots') is not null as b3_table,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'activate_aggregation_snapshot') as b3_activate_rpc,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'fail_aggregation_snapshot') as b3_fail_rpc,
  to_regclass('public.project_feasibility_report_counters') is not null as b3_report_counter_table,
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_project_feasibility_runs_project_version') as b3_report_version_index,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'aggregation_snapshots' and t.tgname = 'trg_aggregation_snapshots_lifecycle' and not t.tgisinternal) as b3_snapshot_lifecycle_trigger,
  (select count(*) = 4 from information_schema.columns
    where table_schema = 'public' and table_name = 'project_feasibility_runs'
      and column_name in ('report_version', 'aggregation_run_id', 'aggregation_snapshot_id', 'report_metadata')) as b3_report_columns,
  -- B4
  to_regclass('public.feasibility_attempts') is not null as b4_table,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'create_feasibility_attempt') as b4_create_rpc,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'confirm_feasibility_attempt') as b4_confirm_rpc,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'feasibility_attempts' and t.tgname = 'trg_feasibility_attempts_linkage' and not t.tgisinternal) as b4_attempt_linkage_trigger,
  -- Storefront draft management (this implementation)
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'save_store_draft_version') as draft_save_rpc,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'store_draft_versions' and t.tgname = 'trg_store_draft_versions_retention' and not t.tgisinternal) as draft_retention_trigger;

-- 2.1.1 Project FX provenance readiness (read-only; B4 rejects USD conversion when
--       projects.exchange_rate / exchange_rate_source / exchange_rate_timestamp
--       are missing, non-positive or still the PKR placeholder 'Canonical PKR').
-- EXPECTED before B4: usd_projects_missing_fx_provenance = 0. Any non-zero value
-- must be reviewed (set validated provenance) before creating USD attempts.
select
  count(*) filter (where upper(coalesce(budget_currency, 'PKR')) = 'USD') as usd_projects,
  count(*) filter (
    where upper(coalesce(budget_currency, 'PKR')) = 'USD'
      and (exchange_rate is null or exchange_rate <= 0
           or exchange_rate_source is null or btrim(exchange_rate_source) = ''
           or lower(btrim(exchange_rate_source)) = 'canonical pkr'
           or exchange_rate_timestamp is null)
  ) as usd_projects_missing_fx_provenance
from public.projects;

-- 2.2 Optional: Supabase migration history (VISIBLE IN SUPABASE SQL EDITOR ONLY;
-- the hosted migration table is usually not exposed through PostgREST).
-- Uncomment and run in the SQL Editor if you want the recorded applied versions:
-- select version, name
-- from supabase_migrations.schema_migrations
-- order by version desc
-- limit 60;


-- ============================================================================
-- 3. BR-03 DUPLICATE STOREFRONT PREFLIGHT (CRITICAL BEFORE B2)
-- ============================================================================

-- 3.1 Owners with more than one storefront. EXPECTED BEFORE B2: 0 rows.
-- Any row here BLOCKS Section 2 (B2) by design (fail-closed). Do not delete,
-- merge or reassign anything without explicit human approval.
select
  owner_id,
  count(*) as storefront_count,
  array_agg(id order by created_at) as store_ids,
  array_agg(slug order by created_at) as slugs,
  array_agg(status::text order by created_at) as statuses,
  array_agg(coalesce(project_id::text, '(none)') order by created_at) as project_ids,
  array_agg(created_at order by created_at) as created_times
from public.stores
group by owner_id
having count(*) > 1;

-- 3.2 Duplicate storefront detail with dependent record counts and theme dialect.
-- This is the human decision sheet for resolving duplicate owners.
select
  s.owner_id,
  s.id as store_id,
  s.name,
  s.slug,
  s.status::text as status,
  s.project_id,
  p.status::text as project_status,
  s.theme_config_version,
  s.theme_updated_at,
  s.created_at,
  case
    when s.theme_config is null or jsonb_typeof(s.theme_config) <> 'object'
         or s.theme_config = '{}'::jsonb then 'empty/non-object'
    when s.theme_config->>'schemaVersion' = 'theme.v1' then 'theme.v1'
    when s.theme_config ? 'manifest_version' and s.theme_config->>'manifest_version' = 'v1.0' then 'compiler.v1.0'
    else 'other/legacy'
  end as current_theme_config_dialect,
  (select count(*) from public.store_draft_versions d where d.store_id = s.id) as draft_version_rows,
  (select count(*) from public.products pr where pr.store_id = s.id) as products,
  (select count(*) from public.orders o where o.store_id = s.id) as orders,
  (select count(*) from public.customers cu where cu.store_id = s.id) as customers,
  (select count(*) from public.store_payment_settings ps where ps.store_id = s.id) as payment_settings,
  (select count(*) from public.store_analytics_events ae where ae.store_id = s.id) as analytics_events
from public.stores s
join public.stores dup on dup.owner_id = s.owner_id and dup.id <> s.id
left join public.projects p on p.id = s.project_id
order by s.owner_id, s.created_at;

-- 3.3 Storefronts without a linked project (legacy/orphan). EXPECTED: diagnostic only.
select id as store_id, owner_id, slug, name, status::text as status, theme_config_version,
       theme_updated_at, created_at
from public.stores
where project_id is null
order by created_at;

-- 3.4 Stores linked to draft / preliminary projects (should all be unlinked or blocked).
select s.id as store_id, s.owner_id, s.project_id, p.status::text as project_status, s.slug
from public.stores s
join public.projects p on p.id = s.project_id
where p.status::text in ('draft', 'preliminary_ready');

-- 3.5 Cross-owner project links (store.owner_id differs from project.owner_id).
-- EXPECTED: 0 rows (also enforced by trg_stores_project_owner).
select s.id as store_id, s.owner_id as store_owner, p.id as project_id, p.owner_id as project_owner
from public.stores s
join public.projects p on p.id = s.project_id
where p.owner_id <> s.owner_id;

-- 3.6 Multiple stores claiming the same project (expected 0 rows; also enforced by
-- uq_stores_project_id_task9 when that index exists).
select s.project_id, count(*) as store_count, array_agg(s.id order by s.created_at) as store_ids
from public.stores s
where s.project_id is not null
group by s.project_id
having count(*) > 1;

-- 3.7 Projects needing a storefront vs projects with pre-existing stores
-- (read-only overview; one storefront per owner must never restrict projects/attempts).
select
  p.owner_id,
  count(distinct p.id) as project_count,
  count(distinct s.id) as storefront_count,
  count(distinct p.id) filter (where p.status::text in ('submitted', 'analyzing', 'completed', 'failed')) as eligible_projects
from public.projects p
left join public.stores s on s.owner_id = p.owner_id
group by p.owner_id
order by project_count desc;


-- ============================================================================
-- 4. STOREFRONT DRAFT VERSION COMPATIBILITY CHECKS (BR-03A)
-- ============================================================================
-- Two manifest dialects exist in the application:
--   A) ThemeConfiguration written by ThemeConfigurator persistence
--      (schemaVersion = 'theme.v1', keys: schemaVersion, storeName, storeCategory,
--       answers, colors, generation).
--   B) Compiler StoreManifest written by the storefront-wizard compile route
--      (manifest_version = 'v1.0', keys: manifest_version, template_id, variants,
--       pages, theme_tokens, optional_sections, disabled_integration_sections,
--       content_slots, missing_requirements, compatibility_violations, generated_at).
-- The two dialects are NOT schema-compatible. Never assume a version row can be
-- transferred between storefronts with a different dialect/current configuration.

-- 4.1 Per-store inventory of current theme_config dialect and draft version rows.
select
  s.id as store_id,
  s.owner_id,
  s.project_id,
  s.slug,
  s.theme_config_version,
  case
    when s.theme_config is null or jsonb_typeof(s.theme_config) <> 'object'
         or s.theme_config = '{}'::jsonb then 'empty/non-object'
    when s.theme_config->>'schemaVersion' = 'theme.v1' then 'theme.v1'
    when s.theme_config ? 'manifest_version' and s.theme_config->>'manifest_version' = 'v1.0' then 'compiler.v1.0'
    else 'other/legacy'
  end as current_theme_config_dialect,
  count(d.id) as draft_rows,
  count(d.id) filter (where d.manifest is not null and jsonb_typeof(d.manifest) = 'object' and d.manifest->>'schemaVersion' = 'theme.v1') as theme_v1_rows,
  count(d.id) filter (where d.manifest is not null and jsonb_typeof(d.manifest) = 'object' and d.manifest ? 'manifest_version' and d.manifest->>'manifest_version' = 'v1.0') as compiler_v1_rows,
  count(d.id) filter (where d.version_number is null) as unversioned_rows,
  count(d.id) filter (where d.manifest is null or jsonb_typeof(d.manifest) <> 'object' or d.manifest = '{}'::jsonb) as empty_or_invalid_manifest_rows,
  greatest(count(d.id) - 3, 0) as rows_retention_would_prune_on_next_save
from public.stores s
left join public.store_draft_versions d on d.store_id = s.id
group by s.id, s.owner_id, s.project_id, s.slug, s.theme_config_version, s.theme_config
order by s.created_at;

-- 4.2 Per-row draft version detail (newest first) with dialect classification and
-- compatibility notes. Review legacy/unversioned rows before any duplicate cleanup.
select
  d.id as draft_version_id,
  d.store_id,
  s.owner_id,
  d.project_id,
  d.wizard_session_id,
  d.version_number,
  d.version_label,
  d.manifest_version,
  d.compile_status,
  d.created_at,
  case
    when d.manifest is null or jsonb_typeof(d.manifest) <> 'object' then 'invalid-non-object'
    when d.manifest = '{}'::jsonb then 'empty-object'
    when d.manifest->>'schemaVersion' = 'theme.v1' then 'theme.v1'
    when d.manifest ? 'manifest_version' and d.manifest->>'manifest_version' = 'v1.0' then 'compiler.v1.0'
    else 'other/legacy'
  end as manifest_dialect,
  (d.manifest ? 'schemaVersion') as has_schema_version,
  (d.manifest ? 'manifest_version') as has_manifest_version,
  (d.manifest ? 'colors') as has_colors,
  (d.manifest ? 'theme_tokens') as has_theme_tokens
from public.store_draft_versions d
join public.stores s on s.id = d.store_id
order by d.store_id, d.created_at desc;

-- 4.3 Storefronts whose current theme_config dialect differs from their newest
-- draft version dialect, or whose theme_config is not a valid theme.v1 config.
-- EXPECTED: diagnostic only; these rows must NOT be silently transferred/overwritten.
with latest as (
  select distinct on (d.store_id)
    d.store_id,
    d.id as latest_version_id,
    d.version_number,
    d.version_label,
    d.created_at,
    case
      when d.manifest is null or jsonb_typeof(d.manifest) <> 'object' then 'invalid-non-object'
      when d.manifest = '{}'::jsonb then 'empty-object'
      when d.manifest->>'schemaVersion' = 'theme.v1' then 'theme.v1'
      when d.manifest ? 'manifest_version' and d.manifest->>'manifest_version' = 'v1.0' then 'compiler.v1.0'
      else 'other/legacy'
    end as draft_dialect
  from public.store_draft_versions d
  order by d.store_id, d.created_at desc, d.id desc
)
select
  s.id as store_id,
  s.owner_id,
  s.project_id,
  s.slug,
  s.status::text as status,
  case
    when s.theme_config is null or jsonb_typeof(s.theme_config) <> 'object'
         or s.theme_config = '{}'::jsonb then 'empty/non-object'
    when s.theme_config->>'schemaVersion' = 'theme.v1' then 'theme.v1'
    when s.theme_config ? 'manifest_version' and s.theme_config->>'manifest_version' = 'v1.0' then 'compiler.v1.0'
    else 'other/legacy'
  end as current_theme_config_dialect,
  l.latest_version_id,
  l.version_number as latest_version_number,
  l.version_label as latest_version_label,
  l.created_at as latest_version_created_at,
  l.draft_dialect as latest_version_dialect,
  case
    when l.latest_version_id is null then 'no draft version rows'
    when s.theme_config is null or s.theme_config = '{}'::jsonb then 'current draft not set'
    when (s.theme_config->>'schemaVersion' = 'theme.v1' and l.draft_dialect = 'theme.v1') then 'compatible'
    when (s.theme_config ? 'manifest_version' and l.draft_dialect = 'compiler.v1.0') then 'compatible'
    else 'DIALECT MISMATCH - review before any reassignment'
  end as compatibility
from public.stores s
left join latest l on l.store_id = s.id
order by s.created_at;

-- 4.4 Draft rows that violate the 3-version retention target (existing rows are
-- NOT deleted by the migration; they would only be pruned after the next save).
select store_id, count(*) as rows, greatest(count(*) - 3, 0) as excess_over_retention
from public.store_draft_versions
group by store_id
having count(*) > 3;

-- 4.5 Approval-gate column safety check: approval_ref must never be set by end users.
-- Read-only inventory of any non-null approval_ref values.
select id, store_id, version_number, version_label, approval_ref, created_at
from public.store_draft_versions
where approval_ref is not null
order by created_at desc;

-- 4.6 Wizard session inventory (ownership/project alignment check for draft saves).
select
  ws.id as wizard_session_id,
  ws.owner_id,
  ws.project_id,
  ws.status,
  ws.current_step,
  ws.updated_at,
  case
    when ws.project_id is null then 'no project link'
    when p.owner_id is distinct from ws.owner_id then 'OWNER MISMATCH'
    else 'ok'
  end as alignment
from public.store_wizard_sessions ws
left join public.projects p on p.id = ws.project_id
order by ws.updated_at desc
limit 100;


-- ============================================================================
-- 5. EXISTING DATA SAFETY SNAPSHOT (read-only row counts before migration)
-- ============================================================================
select 'projects' as table_name, count(*) as row_count from public.projects
union all select 'stores', count(*) from public.stores
union all select 'store_draft_versions', count(*) from public.store_draft_versions
union all select 'store_wizard_sessions', count(*) from public.store_wizard_sessions
union all select 'feasibility_reports', count(*) from public.feasibility_reports
union all select 'project_collection_runs', count(*) from public.project_collection_runs
union all select 'project_processing_runs', count(*) from public.project_processing_runs
union all select 'project_feasibility_runs', count(*) from public.project_feasibility_runs
union all select 'project_advisory_reports', count(*) from public.project_advisory_reports
order by table_name;

-- Save this snapshot (or export the query result) before requesting approval for
-- production changes so post-migration counts can be compared. Expected after
-- migration: existing row counts preserved (B4 may add at most one feasibility_attempt
-- per legacy project that had none: expected_backfill_rows = projects_without_attempts).

-- ============================================================================
-- END OF READ-ONLY PREFLIGHT
-- Next steps (manual, require explicit approval):
--   1. Review section 3 duplicate owner findings and obtain a human decision.
--   2. Run SUPABASE_COMPLETE_MASTER_IMPLEMENTATION.sql section-by-section.
--   3. Run SUPABASE_POST_MIGRATION_VERIFICATION.sql.
-- ============================================================================

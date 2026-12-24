-- ============================================================================
-- AI-Powered E-Commerce Feasibility Advisor & Auto Store Generator
-- SUPABASE COMPLETE MASTER IMPLEMENTATION SQL (B1 + B2 + B3 + B4 + Storefront Drafts)
--
-- Target: existing Supabase PostgreSQL project (production ref rspoyvqyzynqhiyjajbu
--         or an equivalent fresh/staging environment built from this repository).
-- Scope : database/SQL only. No application code, ML model/governance or deployment
--         configuration is changed by this file.
-- Covers: BR-01 (roles/RLS), BR-02 (unlimited projects/attempts), BR-03 (one
--         storefront per entrepreneur), BR-03A (latest draft + retention), BR-04
--         (preliminary assessment + explicit confirmation), BR-05/BR-06 (snapshots,
--         provenance, freshness, versioning, reuse), BR-07 (separate entities).
--
-- SAFETY / EXECUTION RULES (read before running):
--   1. Run the read-only preflight first:
--        supabase/manual/SUPABASE_PRODUCTION_PREFLIGHT.sql
--   2. Execute ONE numbered section at a time, in order, in the Supabase Dashboard
--      SQL Editor. Do NOT run the whole file blindly and do NOT proceed to the next
--      section if the current section fails or raises an exception.
--   3. Section 1 (B1) is ALREADY APPLIED on the verified production project. Skip it
--      on production (it is idempotent and kept here for fresh/staging environments).
--   4. Section 2 (B2) intentionally FAILS CLOSED while any owner still has more than
--      one storefront. Resolve the duplicate owner through an explicitly approved
--      human decision before running Section 2. This file never deletes, merges,
--      reassigns or overwrites existing storefront/project/report rows.
--   5. No section drops a table, disables RLS, deletes reports/snapshots or changes
--      ML eligibility / model registry / active_model.json.
--   6. After all approved sections pass, run:
--        supabase/manual/SUPABASE_POST_MIGRATION_VERIFICATION.sql
--   7. Transactional sections: Section 3 (B3), Section 4 (B4) and Section 5 are
--      wrapped/run in explicit BEGIN ... COMMIT blocks. Section 1 intentionally has
--      no explicit transaction because it adds an enum value (handled safely).
--   8. Schema cache: each migration reloads PostgREST via NOTIFY pgrst; wait a few
--      seconds after execution before verifying the REST/OpenAPI schema.
-- ============================================================================


-- ============================================================================
-- SECTION 0: READ-ONLY PREFLIGHT (safe; changes nothing)
-- Required base objects + duplicate storefront diagnostic + pending state.
-- ============================================================================

-- 0.1 Required base tables/columns must exist (created by earlier migrations 1-31).
select
  to_regclass('public.projects') is not null as has_projects,
  to_regclass('public.stores') is not null as has_stores,
  to_regclass('public.store_draft_versions') is not null as has_store_draft_versions,
  to_regclass('public.store_wizard_sessions') is not null as has_store_wizard_sessions,
  to_regclass('public.feasibility_reports') is not null as has_feasibility_reports,
  to_regclass('public.project_collection_runs') is not null as has_project_collection_runs,
  to_regclass('public.project_processing_runs') is not null as has_project_processing_runs,
  to_regclass('public.project_feasibility_runs') is not null as has_project_feasibility_runs,
  to_regclass('public.project_advisory_reports') is not null as has_project_advisory_reports;

-- Expected: all true on the existing production project. If any is false, STOP and
-- apply the missing base migrations before this master file.

-- 0.2 Duplicate storefront owners (must return 0 rows before Section 2 / B2).
select owner_id, count(*) as storefront_count, array_agg(id order by created_at) as store_ids
from public.stores
group by owner_id
having count(*) > 1;

-- 0.3 Stores linked to draft/preliminary projects (diagnostic; expected 0 rows).
select s.id as store_id, s.owner_id, s.project_id, p.status as project_status, s.slug
from public.stores s
join public.projects p on p.id = s.project_id
where p.status::text in ('draft', 'preliminary_ready');

-- 0.4 Current phase objects (B1 present on production; B2/B3/B4/draft pending).
select
  to_regclass('public.preliminary_assessments') is not null as b1_table,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'submit_project_for_feasibility') as b1_submit_rpc,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'confirm_project_for_feasibility') as b1_confirm_rpc,
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_stores_owner_id_one_storefront') as b2_unique_index,
  to_regclass('public.aggregation_snapshots') is not null as b3_table,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'fail_aggregation_snapshot') as b3_fail_rpc,
  to_regclass('public.project_feasibility_report_counters') is not null as b3_report_counter_table,
  to_regclass('public.feasibility_attempts') is not null as b4_table,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'save_store_draft_version') as draft_save_rpc;

-- 0.5 Storefront draft manifest dialect inventory (read-only diagnostic).
--     Shows store_draft_versions rows written by the compiler (v1.0) vs ThemeConfigurator (theme.v1).
select
  d.store_id,
  count(*) as draft_rows,
  count(*) filter (where d.manifest ? 'schemaVersion' and d.manifest->>'schemaVersion' = 'theme.v1') as theme_v1_rows,
  count(*) filter (where d.manifest ? 'manifest_version') as compiler_v1_rows,
  count(*) filter (where d.version_number is null) as legacy_unversioned_rows
from public.store_draft_versions d
group by d.store_id;

-- ============================================================================
-- SECTION 1: B1 - PRELIMINARY ASSESSMENT & EXPLICIT CONFIRMATION GATE
-- Source migration: supabase/migrations/20261222000000_phase_b1_preliminary_assessment.sql
-- Production status: ALREADY APPLIED (re-verified read-only via REST/OpenAPI).
-- SKIP THIS SECTION ON PRODUCTION. Kept for fresh/staging environments and idempotent re-checks.
-- Tables touched: projects (new columns/policy), preliminary_assessments (new), feasibility_reports (via RPC).
-- Data risk: additive only; no rows are updated or deleted by this section.
-- ============================================================================

-- ==============================================================================
-- Phase B1: Preliminary Feasibility Assessment & Confirmation Gate
-- Migration: 20261222000000_phase_b1_preliminary_assessment.sql
--
-- Forward-only. Implements BR-04:
--   1. Preliminary feasibility assessments are persisted as immutable records.
--   2. Projects move draft -> preliminary_ready after a preliminary assessment.
--   3. Full data aggregation / detailed feasibility starts only after an explicit
--      confirmation of the preliminary category and assessment.
--
-- The new enum value is only compared through ::text inside this migration so
-- that the file can run inside a single transaction on PostgreSQL 12+.
-- ==============================================================================

-- 1. Extend the project lifecycle with the preliminary gate state.
alter type public.project_status add value if not exists 'preliminary_ready';

-- 2. Immutable preliminary assessment records (one row per generated version).
create table if not exists public.preliminary_assessments (
  id                      uuid primary key default gen_random_uuid(),
  project_id              uuid not null references public.projects(id) on delete cascade,
  owner_id                uuid not null references auth.users(id) on delete cascade,
  assessment_version      text not null default 'preliminary-v1',
  engine_version          text not null,
  stage                   text not null default 'preliminary' check (stage = 'preliminary'),
  label                   text not null default 'PRELIMINARY' check (label = 'PRELIMINARY'),
  score                   numeric(5,2) not null check (score >= 0 and score <= 100),
  score_kind              text not null default 'preliminary_input_readiness',
  score_method            text not null,
  category_id             text,
  category_name           text,
  verified_information    jsonb not null default '[]'::jsonb,
  missing_information     jsonb not null default '[]'::jsonb,
  user_assumptions        jsonb not null default '[]'::jsonb,
  deterministic_estimates jsonb not null default '{}'::jsonb,
  preliminary_risks       jsonb not null default '[]'::jsonb,
  limitations             jsonb not null default '[]'::jsonb,
  recommendations         jsonb not null default '[]'::jsonb,
  financial_result        jsonb not null default '{}'::jsonb,
  provenance              jsonb not null default '{}'::jsonb,
  created_at              timestamptz not null default now()
);

create index if not exists idx_preliminary_assessments_project
  on public.preliminary_assessments (project_id, created_at desc);
create index if not exists idx_preliminary_assessments_owner
  on public.preliminary_assessments (owner_id, created_at desc);

-- 3. Link the project to its latest preliminary assessment and confirmation.
alter table public.projects
  add column if not exists preliminary_assessment_id uuid
  references public.preliminary_assessments(id) on delete set null;
alter table public.projects add column if not exists preliminary_confirmed_at timestamptz;
alter table public.projects add column if not exists preliminary_confirmed_by uuid
  references auth.users(id) on delete set null;
alter table public.projects add column if not exists preliminary_confirmed_category text;

create index if not exists idx_projects_preliminary_assessment
  on public.projects (preliminary_assessment_id);

-- 4. RLS for immutable preliminary assessments.
alter table public.preliminary_assessments enable row level security;
alter table public.preliminary_assessments force row level security;

drop policy if exists preliminary_assessments_owner_select on public.preliminary_assessments;
create policy preliminary_assessments_owner_select on public.preliminary_assessments
  for select
  using (owner_id = (select auth.uid()) or public.is_admin());

drop policy if exists preliminary_assessments_owner_insert on public.preliminary_assessments;
create policy preliminary_assessments_owner_insert on public.preliminary_assessments
  for insert
  with check (
    owner_id = (select auth.uid())
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.owner_id = (select auth.uid())
    )
  );

-- No owner UPDATE or DELETE policies: preliminary assessments are append-only
-- history. Admins also have read-only access here.

-- 5. Owners may update projects while draft OR while reviewing a preliminary
--    assessment. Editing a preliminary_ready project resets it to draft in the
--    API route (which invalidates the pending confirmation).
drop policy if exists projects_owner_update on public.projects;
create policy projects_owner_update on public.projects
  for update
  using (
    (owner_id = (select auth.uid()) and status::text in ('draft', 'preliminary_ready'))
    or public.is_admin()
  )
  with check (
    owner_id = (select auth.uid()) or public.is_admin()
  );

-- 6. Replace submit_project_for_feasibility so that it requires a persisted
--    preliminary assessment AND an explicit confirmation. Without confirmation
--    the direct RPC call is rejected, which guarantees the confirmation gate at
--    the database layer (not only in the Next.js route).
create or replace function public.submit_project_for_feasibility(
  p_project_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_proj record;
  v_report_id uuid;
  v_submitted_at timestamptz := now();
begin
  if v_user_id is null then
    raise exception 'Authentication required: no authenticated session' using errcode = '28000';
  end if;

  select *
  into v_proj
  from public.projects
  where id = p_project_id
    and owner_id = v_user_id
  for update;

  if not found then
    raise exception 'Project not found or you do not have permission to submit this project' using errcode = 'P0002';
  end if;

  -- Idempotent for already-submitted projects (legacy and new lifecycle).
  if v_proj.status::text in ('submitted', 'analyzing', 'completed') then
    return jsonb_build_object(
      'success', true,
      'already_submitted', true,
      'project_id', v_proj.id,
      'report_id', v_proj.report_id,
      'status', v_proj.status,
      'submitted_at', v_proj.submitted_at
    );
  end if;

  -- Confirmation gate (BR-04): full analysis cannot start from draft or from an
  -- unconfirmed preliminary assessment.
  if v_proj.status::text <> 'preliminary_ready' then
    raise exception 'A preliminary feasibility assessment must be generated before detailed feasibility analysis'
      using errcode = 'P0001';
  end if;

  if v_proj.preliminary_assessment_id is null then
    raise exception 'No preliminary assessment is linked to this project'
      using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.preliminary_assessments pa
    where pa.id = v_proj.preliminary_assessment_id
      and pa.project_id = v_proj.id
      and pa.owner_id = v_user_id
  ) then
    raise exception 'Linked preliminary assessment could not be verified for this owner'
      using errcode = 'P0001';
  end if;

  if v_proj.preliminary_confirmed_at is null
     or v_proj.preliminary_confirmed_by is distinct from v_user_id
     or v_proj.preliminary_confirmed_category is null then
    raise exception 'Explicit confirmation of the preliminary assessment and business category is required before detailed feasibility analysis'
      using errcode = 'P0001';
  end if;

  if lower(trim(v_proj.preliminary_confirmed_category)) <> lower(trim(v_proj.category)) then
    raise exception 'Confirmed business category does not match the project category'
      using errcode = 'P0001';
  end if;

  -- Validate mandatory fields on the locked row.
  if v_proj.category is null or trim(v_proj.category) = '' then
    raise exception 'Category selection is required for feasibility submission';
  end if;

  if v_proj.target_location is null or trim(v_proj.target_location) = '' then
    raise exception 'Target commercial location is required';
  end if;

  if v_proj.city is null or trim(v_proj.city) = '' then
    raise exception 'Target city is required';
  end if;

  if v_proj.lat is null or v_proj.lng is null or
     v_proj.lat < 23.5 or v_proj.lat > 37.2 or
     v_proj.lng < 60.8 or v_proj.lng > 77.9 then
    raise exception 'Valid Pakistan geographic coordinates are required';
  end if;

  if v_proj.budget_pkr is null or v_proj.budget_pkr < 10000 or v_proj.budget_pkr > 50000000 then
    raise exception 'Investment budget must be between Rs. 10,000 and Rs. 50,000,000 PKR';
  end if;

  if v_proj.radius_km is null or v_proj.radius_km < 5 or v_proj.radius_km > 15 then
    raise exception 'Competitor analysis radius must be between 5 km and 15 km';
  end if;

  -- Create or reuse the linked feasibility_reports row.
  if v_proj.report_id is not null then
    v_report_id := v_proj.report_id;
    update public.feasibility_reports
    set
      category = v_proj.category,
      idea_text = coalesce(v_proj.product_description, v_proj.category || ' venture at ' || v_proj.target_location),
      city = v_proj.city,
      area = v_proj.target_location,
      lat = v_proj.lat,
      lng = v_proj.lng,
      radius_km = round(v_proj.radius_km)::smallint,
      budget_pkr = v_proj.budget_pkr,
      status = 'pending'
    where id = v_report_id
      and owner_id = v_user_id;
  else
    insert into public.feasibility_reports (
      owner_id,
      category,
      idea_text,
      city,
      area,
      lat,
      lng,
      radius_km,
      budget_pkr,
      status
    ) values (
      v_user_id,
      v_proj.category,
      coalesce(v_proj.product_description, v_proj.category || ' venture at ' || v_proj.target_location),
      v_proj.city,
      v_proj.target_location,
      v_proj.lat,
      v_proj.lng,
      round(v_proj.radius_km)::smallint,
      v_proj.budget_pkr,
      'pending'
    )
    returning id into v_report_id;
  end if;

  update public.projects
  set
    status = 'submitted',
    submitted_at = v_submitted_at,
    report_id = v_report_id,
    current_step = 3
  where id = p_project_id
    and owner_id = v_user_id;

  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'project_collection_runs'
  ) then
    insert into public.project_collection_runs (
      project_id,
      status
    ) values (
      p_project_id,
      'pending'
    );
  end if;

  return jsonb_build_object(
    'success', true,
    'already_submitted', false,
    'project_id', p_project_id,
    'report_id', v_report_id,
    'status', 'submitted',
    'submitted_at', v_submitted_at
  );
end;
$$;

-- 7. Explicit confirmation RPC. Identity is derived from auth.uid(); the caller
--    only supplies the project id and the category they confirm. Confirmation is
--    recorded on the owner's locked project before delegating to the guarded
--    submit RPC (so the confirmation gate stays in one place).
create or replace function public.confirm_project_for_feasibility(
  p_project_id uuid,
  p_confirmed_category text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_proj record;
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception 'Authentication required: no authenticated session' using errcode = '28000';
  end if;

  select *
  into v_proj
  from public.projects
  where id = p_project_id
    and owner_id = v_user_id
  for update;

  if not found then
    raise exception 'Project not found or you do not have permission to confirm this project' using errcode = 'P0002';
  end if;

  if v_proj.status::text in ('submitted', 'analyzing', 'completed') then
    return jsonb_build_object(
      'success', true,
      'already_submitted', true,
      'confirmed', true,
      'project_id', v_proj.id,
      'report_id', v_proj.report_id,
      'status', v_proj.status,
      'confirmed_category', v_proj.preliminary_confirmed_category
    );
  end if;

  if v_proj.status::text <> 'preliminary_ready' then
    raise exception 'A preliminary feasibility assessment must be generated before confirmation'
      using errcode = 'P0001';
  end if;

  if v_proj.preliminary_assessment_id is null or not exists (
    select 1 from public.preliminary_assessments pa
    where pa.id = v_proj.preliminary_assessment_id
      and pa.project_id = v_proj.id
      and pa.owner_id = v_user_id
  ) then
    raise exception 'No valid preliminary assessment is linked to this project'
      using errcode = 'P0001';
  end if;

  if p_confirmed_category is null or trim(p_confirmed_category) = '' then
    raise exception 'Confirmed business category is required'
      using errcode = 'P0001';
  end if;

  if lower(trim(p_confirmed_category)) <> lower(trim(v_proj.category)) then
    raise exception 'Confirmed business category does not match the project category'
      using errcode = 'P0001';
  end if;

  update public.projects
  set
    preliminary_confirmed_at = now(),
    preliminary_confirmed_by = v_user_id,
    preliminary_confirmed_category = trim(v_proj.category)
  where id = p_project_id
    and owner_id = v_user_id;

  v_result := public.submit_project_for_feasibility(p_project_id);

  return v_result || jsonb_build_object(
    'confirmed', true,
    'confirmed_category', trim(v_proj.category)
  );
end;
$$;

-- 8. Lock down execution privileges.
revoke all on function public.submit_project_for_feasibility(uuid) from public;
revoke all on function public.submit_project_for_feasibility(uuid) from anon;
grant execute on function public.submit_project_for_feasibility(uuid) to authenticated;

revoke all on function public.confirm_project_for_feasibility(uuid, text) from public;
revoke all on function public.confirm_project_for_feasibility(uuid, text) from anon;
grant execute on function public.confirm_project_for_feasibility(uuid, text) to authenticated;

-- ============================================================================
-- SECTION 2: B2 - ONE STOREFRONT PER ENTREPRENEUR (FAIL-CLOSED UNIQUENESS)
-- Source migration: supabase/migrations/20261222000100_phase_b2_one_storefront_per_owner.sql
-- Production status: PENDING and BLOCKED until the duplicate storefront owner is resolved.
-- Preflight: Section 0.2 must return 0 rows, otherwise this section raises an exception and changes nothing.
-- Tables touched: stores (unique index, BEFORE INSERT guard trigger), projects (read-only lookup in trigger).
-- Data risk: fails closed on duplicates; never deletes, merges or reassigns storefronts.
-- Stop and obtain explicit human approval for duplicate resolution before retrying.
-- ============================================================================

-- ==============================================================================
-- Phase B2: One independent storefront per entrepreneur (BR-03 / D-02 / D-06)
-- Migration: 20261222000100_phase_b2_one_storefront_per_owner.sql
--
-- Forward-only and non-destructive:
--   * No store row is deleted, merged, reassigned or rewritten.
--   * Duplicate owner records fail closed BEFORE the unique index is created;
--     resolve them manually using the audit report (scripts/audit-storefront-
--     ownership.mjs + supabase/manual/b2_storefront_duplicate_audit.sql).
--   * The unique index is the atomic database-level mechanism that makes
--     concurrent provisioning for the same owner impossible.
--   * A guard trigger blocks new storefront provisioning for projects that have
--     not yet been confirmed/submitted (draft / preliminary_ready).
--   * Feasibility projects and attempts are not constrained in any way.
-- ==============================================================================

begin;

-- ------------------------------------------------------------------------------
-- 1. Non-destructive preflight: fail closed if any owner already has more than
--    one storefront. This migration never auto-selects or mutates records.
-- ------------------------------------------------------------------------------
do $$
declare
  v_duplicate_owners integer;
begin
  select count(*)
  into v_duplicate_owners
  from (
    select owner_id
    from public.stores
    group by owner_id
    having count(*) > 1
  ) as duplicate_owners;

  if v_duplicate_owners > 0 then
    raise exception
      'Cannot create unique index uq_stores_owner_id_one_storefront: % owner(s) have multiple storefronts. Run the non-destructive audit report and resolve duplicates manually; no store was deleted, merged or reassigned.',
      v_duplicate_owners;
  end if;
end $$;

-- ------------------------------------------------------------------------------
-- 2. Atomic owner-level uniqueness: exactly one independent storefront per
--    entrepreneur. Applies to stores only; projects/attempts are unaffected.
-- ------------------------------------------------------------------------------
create unique index if not exists uq_stores_owner_id_one_storefront
  on public.stores (owner_id);

comment on index public.uq_stores_owner_id_one_storefront is
  'BR-03: one independent storefront per entrepreneur; enforced atomically at the database level.';

-- ------------------------------------------------------------------------------
-- 3. Draft/preliminary feasibility projects must not provision storefronts.
--    Only projects that have been confirmed and submitted may get a storefront.
--    Existing storefront rows remain editable (trigger is INSERT-only).
-- ------------------------------------------------------------------------------
create or replace function public.enforce_store_provisioning_eligibility()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_project_status text;
begin
  if new.project_id is null then
    return new;
  end if;

  select p.status::text
  into v_project_status
  from public.projects p
  where p.id = new.project_id;

  if v_project_status is null then
    -- Let the foreign-key constraint report the invalid project reference.
    return new;
  end if;

  if v_project_status in ('draft', 'preliminary_ready') then
    raise exception
      'Storefront cannot be provisioned for a draft or preliminary project. Confirm the preliminary assessment and submit the project first.'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_stores_provisioning_eligibility on public.stores;
create trigger trg_stores_provisioning_eligibility
  before insert on public.stores
  for each row execute function public.enforce_store_provisioning_eligibility();

commit;

-- Manual rollback (only if this additive migration must be reversed):
--   drop trigger if exists trg_stores_provisioning_eligibility on public.stores;
--   drop function if exists public.enforce_store_provisioning_eligibility();
--   drop index if exists public.uq_stores_owner_id_one_storefront;

-- ============================================================================
-- SECTION 3: B3 - AGGREGATION SNAPSHOTS, PROVENANCE, FRESHNESS & VERSIONED REPORTS
-- Source migration: supabase/migrations/20261222000200_phase_b3_snapshots_versioned_reports.sql
-- Production status: PENDING.
-- Preflight: Section 1 (B1) must be applied; required base tables from Section 0.1 present.
-- Tables touched: aggregation_snapshots (new), project_collection_runs/project_processing_runs/
--   project_feasibility_runs (additive columns/FKs/indexes), project_feasibility_report_counters (internal).
-- Data risk: additive only; existing reports/snapshots are preserved (supersede, never delete).
-- Review corrections (2026-12-23): no direct UPDATE policy on aggregation_snapshots; lifecycle
--   transitions only through validated RPCs (activate_aggregation_snapshot / fail_aggregation_snapshot)
--   enforced by insert-guard and lifecycle triggers. Report versions are assigned server-side and
--   concurrency-safe per project. Legacy duplicate report_version values are renumbered non-destructively.
-- Wrapped in an explicit transaction: any failure rolls back the whole section.
-- ============================================================================

begin;

-- ==============================================================================
-- Phase B3: Snapshot-Preserving Aggregation & Versioned Feasibility Reports
-- Migration: 20261222000200_phase_b3_snapshots_versioned_reports.sql
--
-- Forward-only and additive. Implements BR-03 / BR-05 / BR-06:
--   1. Aggregation attempts are persisted in aggregation_snapshots. A snapshot
--      is first staged, validated, and only then activated (at most one active
--      snapshot per project via a partial unique index).
--   2. Superseded and failed snapshots, together with their historical
--      project_* collection rows, are preserved. No row is deleted or rewritten.
--   3. Processing runs and detailed feasibility reports reference the exact
--      aggregation snapshot and collection run they were derived from.
--   4. Detailed feasibility reports are versioned (report_version +
--      report_metadata) instead of overwritten in place.
--
-- Prepare-only: applying this file to production requires separate approval.
--
-- SQL review corrections applied:
--   * Direct owner UPDATE on aggregation_snapshots is removed. Lifecycle changes
--     (staged -> active, staged -> failed, active -> superseded) are enforced by
--     an insert guard plus a lifecycle trigger and are only reachable through
--     the controlled SECURITY DEFINER RPCs activate_aggregation_snapshot and
--     fail_aggregation_snapshot.
--   * Report versions are assigned per project by a concurrency-safe database
--     counter/trigger (never defaulted to 1). Legacy duplicate versions are
--     renumbered deterministically in place; no report row is deleted or merged.
--
-- Rollback guidance (manual; never executed automatically):
--   drop trigger if exists trg_project_feasibility_runs_immutable on public.project_feasibility_runs;
--   drop trigger if exists trg_project_feasibility_runs_version on public.project_feasibility_runs;
--   drop function if exists public.enforce_project_feasibility_run_immutability();
--   drop function if exists public.assign_project_feasibility_report_version();
--   drop table if exists public.project_feasibility_report_counters;
--   drop index if exists public.uq_project_feasibility_runs_project_version;
--   drop trigger if exists trg_aggregation_snapshots_insert_guard on public.aggregation_snapshots;
--   drop trigger if exists trg_aggregation_snapshots_lifecycle on public.aggregation_snapshots;
--   drop function if exists public.enforce_aggregation_snapshot_insert();
--   drop function if exists public.enforce_aggregation_snapshot_lifecycle();
--   drop function if exists public.fail_aggregation_snapshot(uuid, text);
--   drop function if exists public.activate_aggregation_snapshot(uuid, integer);
--   alter table public.project_feasibility_runs
--     drop column if exists report_metadata,
--     drop column if exists aggregation_snapshot_id,
--     drop column if exists aggregation_run_id,
--     drop column if exists report_version;
--   alter table public.project_processing_runs
--     drop column if exists aggregation_snapshot_id;
--   alter table public.project_collection_runs
--     drop column if exists failure_reason;
--   drop table if exists public.aggregation_snapshots;
-- ==============================================================================

-- 1. Snapshot lifecycle table.
create table if not exists public.aggregation_snapshots (
  id                 uuid primary key default gen_random_uuid(),
  project_id         uuid not null references public.projects(id) on delete cascade,
  owner_id           uuid not null references auth.users(id) on delete cascade,
  collection_run_id  uuid references public.project_collection_runs(id) on delete set null,
  status             text not null default 'staged'
                       check (status in ('staged', 'active', 'superseded', 'failed')),
  validation_status  text not null default 'pending'
                       check (validation_status in ('pending', 'valid', 'partial', 'empty', 'invalid')),
  scope_key          text not null,
  category           text not null,
  city               text,
  district           text,
  area               text,
  lat                double precision,
  lng                double precision,
  radius_km          numeric(6,2),
  scope              jsonb not null default '{}'::jsonb,
  counts             jsonb not null default '{}'::jsonb,
  freshness_summary  jsonb not null default '{}'::jsonb,
  missing_data       jsonb not null default '[]'::jsonb,
  validation_errors  jsonb not null default '[]'::jsonb,
  warnings           jsonb not null default '[]'::jsonb,
  provenance_summary jsonb not null default '{}'::jsonb,
  has_stale_data     boolean not null default false,
  failure_reason     text,
  staged_at          timestamptz not null default now(),
  activated_at       timestamptz,
  superseded_at      timestamptz,
  failed_at          timestamptz,
  expires_at         timestamptz,
  created_at         timestamptz not null default now()
);

comment on table public.aggregation_snapshots is
  'Immutable-history staging/activation ledger for category+locality-scoped aggregation snapshots. Rows are never deleted by the application; previous active snapshots are marked superseded.';

create index if not exists idx_aggregation_snapshots_project_status
  on public.aggregation_snapshots (project_id, status, created_at desc);
create index if not exists idx_aggregation_snapshots_project_scope
  on public.aggregation_snapshots (project_id, scope_key, status);
create index if not exists idx_aggregation_snapshots_collection_run
  on public.aggregation_snapshots (collection_run_id);

-- One snapshot per collection run (a rerun uses a new run).
create unique index if not exists uq_aggregation_snapshots_run
  on public.aggregation_snapshots (collection_run_id)
  where collection_run_id is not null;

-- At most one active snapshot per project at any time.
create unique index if not exists uq_aggregation_snapshots_active_project
  on public.aggregation_snapshots (project_id)
  where status = 'active';

-- 2. RLS for snapshots. No DELETE and no direct UPDATE policy: snapshot rows
--    are append-only from the client perspective and lifecycle transitions are
--    only reachable through the controlled RPCs below.
alter table public.aggregation_snapshots enable row level security;
alter table public.aggregation_snapshots force row level security;

drop policy if exists aggregation_snapshots_select on public.aggregation_snapshots;
create policy aggregation_snapshots_select on public.aggregation_snapshots
  for select
  using (public.can_access_project(project_id));

drop policy if exists aggregation_snapshots_insert on public.aggregation_snapshots;
create policy aggregation_snapshots_insert on public.aggregation_snapshots
  for insert
  with check (
    owner_id = (select auth.uid())
    and status in ('staged', 'failed')
    and activated_at is null
    and superseded_at is null
    and expires_at is null
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.owner_id = (select auth.uid())
    )
  );

-- Remove the legacy unrestricted owner UPDATE policy (never recreated).
drop policy if exists aggregation_snapshots_update on public.aggregation_snapshots;

-- 2.1 Insert guard: snapshots enter the ledger as staged (or explicitly failed
--     when the staging row already carries failure evidence), always owned by
--     the project owner, and scoped to the same project collection run.
create or replace function public.enforce_aggregation_snapshot_insert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_project_owner uuid;
begin
  if new.status is null or new.status not in ('staged', 'failed') then
    raise exception 'Aggregation snapshots must be inserted as staged or failed (received status: %)',
      coalesce(new.status, '(null)') using errcode = '23514';
  end if;

  if new.activated_at is not null or new.superseded_at is not null or new.expires_at is not null then
    raise exception 'Aggregation snapshots cannot be inserted with activation or supersede timestamps'
      using errcode = '23514';
  end if;

  if new.project_id is null or new.owner_id is null then
    raise exception 'project_id and owner_id are required for an aggregation snapshot'
      using errcode = '23502';
  end if;

  select p.owner_id
    into v_project_owner
  from public.projects p
  where p.id = new.project_id;

  if not found then
    raise exception 'Project not found for aggregation snapshot' using errcode = '23503';
  end if;

  if new.owner_id <> v_project_owner then
    raise exception 'Snapshot owner_id does not match project owner' using errcode = '42501';
  end if;

  if new.collection_run_id is not null and not exists (
    select 1 from public.project_collection_runs r
    where r.id = new.collection_run_id and r.project_id = new.project_id
  ) then
    raise exception 'collection_run_id must belong to the same project as the aggregation snapshot'
      using errcode = '23514';
  end if;

  if new.status = 'staged' and (new.failure_reason is not null or new.failed_at is not null) then
    -- A staged row that already carries failure evidence (for example an
    -- incomplete refresh that must preserve the previous active snapshot) is
    -- finalized immediately as failed so it can never be activated later.
    new.status := 'failed';
  end if;

  if new.status = 'failed' then
    if coalesce(btrim(new.failure_reason), '') = '' then
      new.failure_reason := 'Aggregation snapshot failed validation';
    end if;
    new.failed_at := coalesce(new.failed_at, now());
  else
    new.failure_reason := null;
    new.failed_at := null;
  end if;

  return new;
end;
$$;

comment on function public.enforce_aggregation_snapshot_insert() is
  'BEFORE INSERT guard for aggregation_snapshots: enforces owner/project alignment, insertion as staged or failed, and same-project collection-run linkage.';

drop trigger if exists trg_aggregation_snapshots_insert_guard on public.aggregation_snapshots;
create trigger trg_aggregation_snapshots_insert_guard
  before insert on public.aggregation_snapshots
  for each row execute function public.enforce_aggregation_snapshot_insert();

-- 2.2 Lifecycle guard: identity, scope, payload and validation are immutable;
--     the only allowed transitions are staged -> active, staged -> failed and
--     active -> superseded, with validated lifecycle fields.
create or replace function public.enforce_aggregation_snapshot_lifecycle()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.id is distinct from new.id
     or old.project_id is distinct from new.project_id
     or old.owner_id is distinct from new.owner_id
     or old.collection_run_id is distinct from new.collection_run_id
     or old.validation_status is distinct from new.validation_status
     or old.scope_key is distinct from new.scope_key
     or old.category is distinct from new.category
     or old.city is distinct from new.city
     or old.district is distinct from new.district
     or old.area is distinct from new.area
     or old.lat is distinct from new.lat
     or old.lng is distinct from new.lng
     or old.radius_km is distinct from new.radius_km
     or old.scope is distinct from new.scope
     or old.counts is distinct from new.counts
     or old.freshness_summary is distinct from new.freshness_summary
     or old.missing_data is distinct from new.missing_data
     or old.validation_errors is distinct from new.validation_errors
     or old.warnings is distinct from new.warnings
     or old.provenance_summary is distinct from new.provenance_summary
     or old.has_stale_data is distinct from new.has_stale_data
     or old.staged_at is distinct from new.staged_at
     or old.created_at is distinct from new.created_at
  then
    raise exception 'Aggregation snapshot identity, scope and payload are immutable'
      using errcode = 'P0001';
  end if;

  if old.status = new.status then
    raise exception 'Aggregation snapshot lifecycle changes must use controlled RPCs'
      using errcode = 'P0001';
  end if;

  if old.status = 'staged' and new.status = 'active' then
    if old.validation_status not in ('valid', 'partial') then
      raise exception 'Snapshot failed validation and cannot be activated'
        using errcode = 'P0001';
    end if;
    if old.failure_reason is not null or old.failed_at is not null then
      raise exception 'Snapshot was staged as failed and cannot be activated'
        using errcode = 'P0001';
    end if;
    if new.activated_at is null or new.expires_at is null or new.expires_at <= new.activated_at then
      raise exception 'Activation requires activated_at and an expires_at later than activated_at'
        using errcode = 'P0001';
    end if;
    if new.failure_reason is not null or new.failed_at is not null or new.superseded_at is not null then
      raise exception 'Invalid activation lifecycle fields'
        using errcode = 'P0001';
    end if;
    return new;
  end if;

  if old.status = 'staged' and new.status = 'failed' then
    if new.failed_at is null then
      raise exception 'Failed snapshots require failed_at' using errcode = 'P0001';
    end if;
    if coalesce(btrim(new.failure_reason), '') = '' then
      raise exception 'Failed snapshots require failure_reason' using errcode = 'P0001';
    end if;
    if new.activated_at is not null or new.expires_at is not null or new.superseded_at is not null then
      raise exception 'Invalid failure lifecycle fields' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if old.status = 'active' and new.status = 'superseded' then
    if new.superseded_at is null then
      raise exception 'Superseded snapshots require superseded_at' using errcode = 'P0001';
    end if;
    if new.activated_at is distinct from old.activated_at
       or new.expires_at is distinct from old.expires_at then
      raise exception 'Superseding a snapshot cannot alter its activation metadata'
        using errcode = 'P0001';
    end if;
    if new.failure_reason is not null or new.failed_at is not null then
      raise exception 'Invalid supersede lifecycle fields' using errcode = 'P0001';
    end if;
    return new;
  end if;

  raise exception 'Invalid aggregation snapshot lifecycle transition: % -> %',
    old.status, new.status using errcode = 'P0001';
end;
$$;

comment on function public.enforce_aggregation_snapshot_lifecycle() is
  'BEFORE UPDATE guard for aggregation_snapshots: permits only validated staged -> active, staged -> failed and active -> superseded transitions executed by controlled RPCs.';

drop trigger if exists trg_aggregation_snapshots_lifecycle on public.aggregation_snapshots;
create trigger trg_aggregation_snapshots_lifecycle
  before update on public.aggregation_snapshots
  for each row execute function public.enforce_aggregation_snapshot_lifecycle();

-- 3. Explicit failure information on collection runs.
alter table public.project_collection_runs
  add column if not exists failure_reason text;
comment on column public.project_collection_runs.failure_reason is
  'Explicit reason recorded when a collection run fails, is empty/invalid, or preserves a previous active snapshot after an incomplete refresh.';

-- 4. Processing runs bind to the exact aggregation snapshot they consumed.
alter table public.project_processing_runs
  add column if not exists aggregation_snapshot_id uuid
    references public.aggregation_snapshots(id) on delete set null;
create index if not exists idx_processing_runs_snapshot
  on public.project_processing_runs (aggregation_snapshot_id)
  where aggregation_snapshot_id is not null;

-- 5. Versioned detailed feasibility reports with exact snapshot references.
alter table public.project_feasibility_runs
  add column if not exists report_version integer not null default 1 check (report_version >= 1),
  add column if not exists aggregation_run_id uuid
    references public.project_collection_runs(id) on delete set null,
  add column if not exists aggregation_snapshot_id uuid
    references public.aggregation_snapshots(id) on delete set null,
  add column if not exists report_metadata jsonb not null default '{}'::jsonb;

comment on column public.project_feasibility_runs.report_version is
  'Monotonic per-project report version assigned by the database trigger assign_project_feasibility_report_version; historical rows are never overwritten.';
comment on column public.project_feasibility_runs.aggregation_run_id is
  'Exact collection run used to produce this detailed report.';
comment on column public.project_feasibility_runs.aggregation_snapshot_id is
  'Exact aggregation snapshot used to produce this detailed report.';

create index if not exists idx_feasibility_runs_project_version
  on public.project_feasibility_runs (project_id, report_version desc);
create index if not exists idx_feasibility_runs_snapshot
  on public.project_feasibility_runs (aggregation_snapshot_id)
  where aggregation_snapshot_id is not null;

-- 5.1 Non-destructive normalization of legacy duplicate report versions.
--     Existing reports are preserved; rows that shared a report_version are
--     deterministically renumbered per project in creation order. No report row
--     is deleted, merged or reassigned to another project.
do $$
declare
  v_fixed integer := 0;
begin
  with ranked as (
    select fr.id,
           row_number() over (
             partition by fr.project_id
             order by fr.created_at asc nulls last, fr.id asc
           ) as new_version
    from public.project_feasibility_runs fr
  ),
  dup_projects as (
    select project_id
    from public.project_feasibility_runs
    group by project_id
    having count(*) > count(distinct report_version)
  )
  update public.project_feasibility_runs fr
     set report_version = ranked.new_version
    from ranked
   where fr.id = ranked.id
     and fr.project_id in (select project_id from dup_projects)
     and fr.report_version is distinct from ranked.new_version;
  get diagnostics v_fixed = row_count;
  if v_fixed > 0 then
    raise notice 'Normalized % legacy duplicate feasibility report version rows (non-destructive renumbering).', v_fixed;
  end if;
end;
$$;

-- One report version per project; historical versions are never reused.
create unique index if not exists uq_project_feasibility_runs_project_version
  on public.project_feasibility_runs (project_id, report_version);

-- 5.2 Concurrency-safe per-project version counter (internal; no client access).
create table if not exists public.project_feasibility_report_counters (
  project_id   uuid primary key references public.projects(id) on delete cascade,
  last_version integer not null default 0 check (last_version >= 0),
  updated_at   timestamptz not null default now()
);

comment on table public.project_feasibility_report_counters is
  'Internal per-project counter used by assign_project_feasibility_report_version to allocate monotonic report versions atomically. Not exposed to API roles.';

-- RLS enabled without policies and privileges revoked from API roles; the
-- SECURITY DEFINER version trigger (owned by the table owner) manages rows.
alter table public.project_feasibility_report_counters enable row level security;
revoke all on table public.project_feasibility_report_counters from public;
revoke all on table public.project_feasibility_report_counters from anon;
revoke all on table public.project_feasibility_report_counters from authenticated;
grant select on table public.project_feasibility_report_counters to service_role;

-- Seed/repair counters from existing report history without lowering any
-- already-allocated version (safe for idempotent re-runs).
insert into public.project_feasibility_report_counters (project_id, last_version)
select p.id,
       coalesce((select max(fr.report_version) from public.project_feasibility_runs fr where fr.project_id = p.id), 0)
from public.projects p
on conflict (project_id) do update
  set last_version = greatest(public.project_feasibility_report_counters.last_version, excluded.last_version),
      updated_at = now();

-- report_version is always assigned by the trigger below, never defaulted to 1.
alter table public.project_feasibility_runs
  alter column report_version drop default;

-- 5.3 Server-side report version assignment. The atomic UPSERT serializes
--     concurrent inserts per project and always overrides any client-supplied
--     report_version; the unique index above is the final safety net.
create or replace function public.assign_project_feasibility_report_version()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_next integer;
  v_linked_project uuid;
begin
  if new.project_id is null then
    raise exception 'project_id is required to assign a feasibility report version'
      using errcode = '23502';
  end if;

  if new.aggregation_snapshot_id is not null then
    select s.project_id
      into v_linked_project
    from public.aggregation_snapshots s
    where s.id = new.aggregation_snapshot_id;
    if not found then
      raise exception 'aggregation_snapshot_id does not reference an existing aggregation snapshot'
        using errcode = '23503';
    end if;
    if v_linked_project <> new.project_id then
      raise exception 'aggregation_snapshot_id must belong to the same project as the feasibility report'
        using errcode = '23514';
    end if;
  end if;

  if new.aggregation_run_id is not null then
    select r.project_id
      into v_linked_project
    from public.project_collection_runs r
    where r.id = new.aggregation_run_id;
    if not found then
      raise exception 'aggregation_run_id does not reference an existing collection run'
        using errcode = '23503';
    end if;
    if v_linked_project <> new.project_id then
      raise exception 'aggregation_run_id must belong to the same project as the feasibility report'
        using errcode = '23514';
    end if;
  end if;

  insert into public.project_feasibility_report_counters as c (project_id, last_version, updated_at)
  values (new.project_id, 1, now())
  on conflict (project_id) do update
    set last_version = c.last_version + 1,
        updated_at = now()
  returning c.last_version into v_next;

  new.report_version := v_next;
  return new;
end;
$$;

comment on function public.assign_project_feasibility_report_version() is
  'BEFORE INSERT trigger: atomically allocates the next monotonic per-project report_version and validates snapshot/run project ownership.';

drop trigger if exists trg_project_feasibility_runs_version on public.project_feasibility_runs;
create trigger trg_project_feasibility_runs_version
  before insert on public.project_feasibility_runs
  for each row execute function public.assign_project_feasibility_report_version();

-- 5.4 Versioned report rows cannot change identity, version or provenance links.
create or replace function public.enforce_project_feasibility_run_immutability()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.id is distinct from new.id
     or old.project_id is distinct from new.project_id
     or old.processing_run_id is distinct from new.processing_run_id
     or old.report_version is distinct from new.report_version
     or old.aggregation_run_id is distinct from new.aggregation_run_id
     or old.aggregation_snapshot_id is distinct from new.aggregation_snapshot_id
     or old.created_at is distinct from new.created_at
  then
    raise exception 'Feasibility report identity, version and provenance links are immutable'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

comment on function public.enforce_project_feasibility_run_immutability() is
  'BEFORE UPDATE guard: prevents changing the identity, report_version, snapshot/run provenance or created_at of an existing feasibility report row.';

drop trigger if exists trg_project_feasibility_runs_immutable on public.project_feasibility_runs;
create trigger trg_project_feasibility_runs_immutable
  before update on public.project_feasibility_runs
  for each row execute function public.enforce_project_feasibility_run_immutability();

-- 5.5 Report history is append-only for API clients: replace the legacy FOR ALL
--     policy with SELECT + INSERT only (no direct UPDATE/DELETE).
drop policy if exists feasibility_runs_access on public.project_feasibility_runs;
drop policy if exists feasibility_runs_select on public.project_feasibility_runs;
create policy feasibility_runs_select on public.project_feasibility_runs
  for select
  using (public.can_access_project(project_id));
drop policy if exists feasibility_runs_insert on public.project_feasibility_runs;
create policy feasibility_runs_insert on public.project_feasibility_runs
  for insert
  with check (public.can_access_project(project_id));

-- 6. Atomic staged -> active activation RPC.
--    Supersedes the previous active snapshot (preserving it) and activates the
--    staged snapshot in one transaction. Any validation/access failure leaves
--    the previous active snapshot untouched.
create or replace function public.activate_aggregation_snapshot(
  p_snapshot_id uuid,
  p_ttl_hours integer default 24
)
returns public.aggregation_snapshots
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_snap public.aggregation_snapshots;
  v_project_id uuid;
  v_now timestamptz := now();
  v_ttl integer := greatest(1, least(coalesce(p_ttl_hours, 24), 168));
begin
  if p_snapshot_id is null then
    raise exception 'Snapshot id is required' using errcode = 'P0001';
  end if;

  select project_id
    into v_project_id
  from public.aggregation_snapshots
  where id = p_snapshot_id;

  if not found then
    raise exception 'Aggregation snapshot not found' using errcode = 'P0002';
  end if;

  -- Serialize snapshot lifecycle transitions per project before locking the
  -- snapshot row so concurrent activations cannot race the active-snapshot
  -- supersede/activate sequence.
  perform 1
  from public.projects p
  where p.id = v_project_id
  for update;

  select *
    into v_snap
  from public.aggregation_snapshots
  where id = p_snapshot_id
  for update;

  if not found then
    raise exception 'Aggregation snapshot not found' using errcode = 'P0002';
  end if;

  if not public.can_access_project(v_snap.project_id) then
    raise exception 'Access denied: you cannot activate a snapshot for this project'
      using errcode = '42501';
  end if;

  if v_snap.status <> 'staged' then
    raise exception 'Only staged snapshots can be activated (current status: %)', v_snap.status
      using errcode = 'P0001';
  end if;

  if v_snap.validation_status not in ('valid', 'partial') then
    raise exception 'Snapshot failed validation and cannot be activated'
      using errcode = 'P0001';
  end if;

  if v_snap.failure_reason is not null or v_snap.failed_at is not null then
    raise exception 'Aggregation snapshot was staged as failed and cannot be activated'
      using errcode = 'P0001';
  end if;

  -- Preserve the previous active snapshot as superseded (never deleted).
  update public.aggregation_snapshots
     set status = 'superseded',
         superseded_at = v_now
   where project_id = v_snap.project_id
     and status = 'active'
     and id <> v_snap.id;

  update public.aggregation_snapshots
     set status = 'active',
         activated_at = v_now,
         expires_at = v_now + make_interval(hours => v_ttl),
         failure_reason = null
   where id = v_snap.id
   returning * into v_snap;

  return v_snap;
end;
$$;

comment on function public.activate_aggregation_snapshot(uuid, integer) is
  'Atomically activates a validated staged aggregation snapshot, marks the previous active snapshot superseded, and sets its expiry.';

revoke all on function public.activate_aggregation_snapshot(uuid, integer) from public;
revoke all on function public.activate_aggregation_snapshot(uuid, integer) from anon;
grant execute on function public.activate_aggregation_snapshot(uuid, integer) to authenticated, service_role;

-- 6.1 Controlled staged -> failed transition RPC. Replaces direct owner UPDATE
--     for failed/preserved snapshot attempts; idempotent for already failed rows.
create or replace function public.fail_aggregation_snapshot(
  p_snapshot_id uuid,
  p_failure_reason text default null
)
returns public.aggregation_snapshots
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_snap public.aggregation_snapshots;
  v_project_id uuid;
  v_reason text;
begin
  if p_snapshot_id is null then
    raise exception 'Snapshot id is required' using errcode = 'P0001';
  end if;

  select project_id
    into v_project_id
  from public.aggregation_snapshots
  where id = p_snapshot_id;

  if not found then
    raise exception 'Aggregation snapshot not found' using errcode = 'P0002';
  end if;

  perform 1
  from public.projects p
  where p.id = v_project_id
  for update;

  select *
    into v_snap
  from public.aggregation_snapshots
  where id = p_snapshot_id
  for update;

  if not found then
    raise exception 'Aggregation snapshot not found' using errcode = 'P0002';
  end if;

  if not public.can_access_project(v_snap.project_id) then
    raise exception 'Access denied: you cannot mark this snapshot failed'
      using errcode = '42501';
  end if;

  if v_snap.status = 'failed' then
    return v_snap;
  end if;

  if v_snap.status <> 'staged' then
    raise exception 'Only staged snapshots can be marked failed (current status: %)', v_snap.status
      using errcode = 'P0001';
  end if;

  v_reason := coalesce(
    nullif(btrim(p_failure_reason), ''),
    nullif(btrim(v_snap.failure_reason), ''),
    'Aggregation snapshot failed validation'
  );

  update public.aggregation_snapshots
     set status = 'failed',
         failed_at = coalesce(v_snap.failed_at, now()),
         failure_reason = v_reason
   where id = v_snap.id
  returning * into v_snap;

  return v_snap;
end;
$$;

comment on function public.fail_aggregation_snapshot(uuid, text) is
  'Atomically marks a staged aggregation snapshot as failed with an explicit reason; idempotent for already failed snapshots and preserves any active snapshot.';

revoke all on function public.fail_aggregation_snapshot(uuid, text) from public;
revoke all on function public.fail_aggregation_snapshot(uuid, text) from anon;
grant execute on function public.fail_aggregation_snapshot(uuid, text) to authenticated, service_role;

-- 6.2 Lock down trigger helper functions from direct API invocation.
revoke all on function public.enforce_aggregation_snapshot_insert() from public;
revoke all on function public.enforce_aggregation_snapshot_insert() from anon;
revoke all on function public.enforce_aggregation_snapshot_insert() from authenticated;
revoke all on function public.enforce_aggregation_snapshot_lifecycle() from public;
revoke all on function public.enforce_aggregation_snapshot_lifecycle() from anon;
revoke all on function public.enforce_aggregation_snapshot_lifecycle() from authenticated;
revoke all on function public.assign_project_feasibility_report_version() from public;
revoke all on function public.assign_project_feasibility_report_version() from anon;
revoke all on function public.assign_project_feasibility_report_version() from authenticated;
revoke all on function public.enforce_project_feasibility_run_immutability() from public;
revoke all on function public.enforce_project_feasibility_run_immutability() from anon;
revoke all on function public.enforce_project_feasibility_run_immutability() from authenticated;

notify pgrst, 'reload schema';

commit;

-- ============================================================================
-- SECTION 4: B4 - FEASIBILITY ATTEMPTS, REPORT HISTORY & ATTEMPT LINKAGE
-- Source migration: supabase/migrations/20261222000300_phase_b4_feasibility_attempts.sql
-- Production status: PENDING.
-- Preflight: Section 1 (B1) and Section 3 (B3) must be applied.
-- Tables touched: feasibility_attempts (new), preliminary_assessments, aggregation_snapshots,
--   project_collection_runs, project_processing_runs, project_feasibility_runs,
--   project_advisory_reports, feasibility_reports (nullable attempt_id FKs/indexes).
-- Data risk: additive + non-destructive backfill (attempt #1 per legacy project only when none exists).
--   Existing projects/reports are not deleted or overwritten.
-- Review corrections (2026-12-23): direct attempt INSERT is draft-only; attempt/artefact linkage
--   triggers reject cross-project or cross-owner links; create_feasibility_attempt converts USD budgets
--   only from validated provenance-backed projects.exchange_rate metadata (client budget_pkr ignored)
--   and rejects missing/invalid FX data instead of using any hard-coded rate.
-- Wrapped in an explicit transaction: any failure rolls back the whole section.
-- ============================================================================

begin;

-- ==============================================================================
-- Phase B4: Separate Feasibility Attempts
-- Migration: 20261222000300_phase_b4_feasibility_attempts.sql
--
-- Forward-only and additive. Implements BR-02 and BR-04 attempt provenance:
--   1. A project remains the business-idea container; each feasibility attempt
--      is a separate, immutable-input entity with its own lifecycle:
--      draft -> preliminary_ready -> submitted -> analyzing -> completed
--      (plus explicit failed state; retry creates a new attempt).
--   2. Each attempt snapshots category, idea, locality, budget and inputs at
--      creation time, and links to its own preliminary assessment, aggregation
--      run/snapshot, processing run, detailed feasibility report and advisory
--      report. Historical attempts are never overwritten or deleted.
--   3. Unlimited attempts per project (>= 4) are supported; attempt_number is
--      unique per project and assigned atomically by the creation RPC.
--   4. Existing projects/reports are preserved non-destructively: a single
--      backfilled attempt is inserted per legacy project; no historical row is
--      updated or deleted.
--
-- Prepare-only: applying this file to production requires separate approval.
--
-- SQL review corrections applied:
--   * The hard-coded USD/PKR conversion rate is removed. create_feasibility_attempt
--     converts USD budgets using the project's validated, provenance-backed
--     exchange_rate/exchange_rate_source/exchange_rate_timestamp and explicitly
--     rejects missing or invalid exchange-rate provenance. Client-supplied
--     budget_pkr is ignored; the conversion basis is persisted in inputs and
--     provenance.
--   * Direct client inserts into feasibility_attempts are restricted to draft
--     attempts; cross-project attempt/report links are rejected by DB triggers.
--
-- Rollback guidance (manual; never executed automatically):
--   drop trigger if exists trg_preliminary_assessments_attempt_linkage on public.preliminary_assessments;
--   drop trigger if exists trg_aggregation_snapshots_attempt_linkage on public.aggregation_snapshots;
--   drop trigger if exists trg_project_collection_runs_attempt_linkage on public.project_collection_runs;
--   drop trigger if exists trg_project_processing_runs_attempt_linkage on public.project_processing_runs;
--   drop trigger if exists trg_project_feasibility_runs_attempt_linkage on public.project_feasibility_runs;
--   drop trigger if exists trg_project_advisory_reports_attempt_linkage on public.project_advisory_reports;
--   drop trigger if exists trg_feasibility_reports_attempt_linkage on public.feasibility_reports;
--   drop function if exists public.enforce_attempt_project_linkage();
--   drop trigger if exists trg_feasibility_attempts_linkage on public.feasibility_attempts;
--   drop function if exists public.enforce_feasibility_attempt_linkage();
--   drop function if exists public.confirm_feasibility_attempt(uuid, text);
--   drop function if exists public.create_feasibility_attempt(uuid, jsonb);
--   drop table if exists public.feasibility_attempts;
--   alter table public.preliminary_assessments drop column if exists attempt_id;
--   alter table public.aggregation_snapshots drop column if exists attempt_id;
--   alter table public.project_collection_runs drop column if exists attempt_id;
--   alter table public.project_processing_runs drop column if exists attempt_id;
--   alter table public.project_feasibility_runs drop column if exists attempt_id;
--   alter table public.project_advisory_reports drop column if exists attempt_id;
--   alter table public.feasibility_reports drop column if exists attempt_id;
-- ==============================================================================

-- 1. Separate feasibility attempt entity.
create table if not exists public.feasibility_attempts (
  id                         uuid primary key default gen_random_uuid(),
  project_id                 uuid not null references public.projects(id) on delete cascade,
  owner_id                   uuid not null references auth.users(id) on delete cascade,
  attempt_number             integer not null check (attempt_number >= 1),
  status                     text not null default 'draft'
                               check (status in (
                                 'draft', 'preliminary_ready', 'submitted',
                                 'analyzing', 'completed', 'failed'
                               )),
  analysis_version           text not null default 'attempt-v1',

  -- Immutable input snapshot captured when the attempt is created.
  title                      text,
  category                   text not null,
  custom_category            text,
  idea_description           text,
  target_location            text,
  city                       text,
  district                   text,
  region                     text,
  country                    text not null default 'Pakistan',
  lat                        double precision,
  lng                        double precision,
  radius_km                  numeric(6,2),
  budget_amount              numeric(14,2),
  budget_currency            text not null default 'PKR'
                               check (budget_currency in ('USD', 'PKR')),
  budget_pkr                 bigint,
  business_model             text,
  business_scale             text,
  storefront_footprint       text,
  target_audience            jsonb not null default '{}'::jsonb,
  product_types              text[] not null default '{}'::text[],
  inputs                     jsonb not null default '{}'::jsonb,

  -- Links to the attempt's own pipeline artefacts.
  preliminary_assessment_id  uuid references public.preliminary_assessments(id) on delete set null,
  aggregation_run_id         uuid references public.project_collection_runs(id) on delete set null,
  aggregation_snapshot_id    uuid references public.aggregation_snapshots(id) on delete set null,
  processing_run_id          uuid references public.project_processing_runs(id) on delete set null,
  feasibility_report_id      uuid references public.project_feasibility_runs(id) on delete set null,
  advisory_report_id         uuid references public.project_advisory_reports(id) on delete set null,
  legacy_report_id           uuid references public.feasibility_reports(id) on delete set null,
  report_version             integer,

  -- Result summaries and disclosures (populated progressively by the pipeline).
  preliminary_result         jsonb,
  detailed_result            jsonb,
  risks_and_recommendations  jsonb not null default '{}'::jsonb,
  report_version_refs        jsonb not null default '{}'::jsonb,
  provenance                 jsonb not null default '{}'::jsonb,
  freshness                  jsonb not null default '{}'::jsonb,
  missing_data               jsonb not null default '[]'::jsonb,
  failure_reason             text,

  -- Confirmation and lifecycle timestamps.
  confirmed_category         text,
  confirmed_at               timestamptz,
  submitted_at               timestamptz,
  completed_at               timestamptz,
  failed_at                  timestamptz,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now(),
  constraint uq_feasibility_attempts_project_number unique (project_id, attempt_number)
);

comment on table public.feasibility_attempts is
  'Separate feasibility attempt entity (BR-02). Stores an immutable input snapshot per attempt and links each attempt to its own preliminary assessment, aggregation snapshot, processing run, detailed report and advisory report. History is never overwritten; retries create new attempts.';
comment on column public.feasibility_attempts.attempt_number is
  'Monotonic per-project attempt number assigned atomically by create_feasibility_attempt.';
comment on column public.feasibility_attempts.analysis_version is
  'Analysis contract version captured when the attempt was created.';

create index if not exists idx_feasibility_attempts_project_number
  on public.feasibility_attempts (project_id, attempt_number desc);
create index if not exists idx_feasibility_attempts_owner
  on public.feasibility_attempts (owner_id, created_at desc);
create index if not exists idx_feasibility_attempts_status
  on public.feasibility_attempts (project_id, status);
create index if not exists idx_feasibility_attempts_snapshot
  on public.feasibility_attempts (aggregation_snapshot_id)
  where aggregation_snapshot_id is not null;
create index if not exists idx_feasibility_attempts_feasibility_report
  on public.feasibility_attempts (feasibility_report_id)
  where feasibility_report_id is not null;

-- 2. Non-destructive backfill of existing projects (before RLS is forced).
--    Inserts one attempt per legacy project preserving existing result links.
--    No historical project or report row is updated or deleted.
do $$
declare
  v_proj record;
  v_attempt_status text;
  v_pre_id uuid;
  v_pre_score numeric;
  v_pre_label text;
  v_pre_version text;
  v_pre_score_kind text;
  v_pre_score_method text;
  v_pre_category_id text;
  v_pre_category_name text;
  v_pre_verified jsonb;
  v_pre_missing jsonb;
  v_pre_assumptions jsonb;
  v_pre_estimates jsonb;
  v_pre_risks jsonb;
  v_pre_limitations jsonb;
  v_pre_recommendations jsonb;
  v_pre_financial jsonb;
  v_pre_created_at timestamptz;
  v_feas_id uuid;
  v_feas_proc_id uuid;
  v_feas_score numeric;
  v_feas_classification text;
  v_feas_mode text;
  v_feas_risk text;
  v_feas_model text;
  v_feas_report_version integer;
  v_feas_status text;
  v_feas_created_at timestamptz;
  v_feas_agg_run uuid;
  v_feas_agg_snap uuid;
  v_proc_id uuid;
  v_proc_collection_id uuid;
  v_proc_snapshot_id uuid;
  v_snap_id uuid;
  v_snap_collection_id uuid;
  v_agg_run_id uuid;
  v_agg_snapshot_id uuid;
  v_freshness_summary jsonb;
  v_missing_data jsonb;
  v_scope_key text;
  v_validation_status text;
  v_has_stale boolean;
  v_activated_at timestamptz;
  v_expires_at timestamptz;
  v_submitted_at timestamptz;
  v_completed_at timestamptz;
  v_failed_at timestamptz;
  v_inputs jsonb;
  v_preliminary_result jsonb;
  v_detailed_result jsonb;
begin
  for v_proj in
    select p.*
    from public.projects p
    where not exists (
      select 1 from public.feasibility_attempts fa where fa.project_id = p.id
    )
    order by p.created_at asc
  loop
    v_attempt_status := case v_proj.status::text
      when 'submitted' then 'submitted'
      when 'analyzing' then 'analyzing'
      when 'completed' then 'completed'
      when 'failed' then 'failed'
      when 'preliminary_ready' then 'preliminary_ready'
      else 'draft'
    end;

    -- Latest preliminary assessment linked to the project.
    v_pre_id := null;
    v_pre_score := null;
    v_pre_label := null;
    v_pre_version := null;
    v_pre_score_kind := null;
    v_pre_score_method := null;
    v_pre_category_id := null;
    v_pre_category_name := null;
    v_pre_verified := null;
    v_pre_missing := null;
    v_pre_assumptions := null;
    v_pre_estimates := null;
    v_pre_risks := null;
    v_pre_limitations := null;
    v_pre_recommendations := null;
    v_pre_financial := null;
    v_pre_created_at := null;
    if v_proj.preliminary_assessment_id is not null then
      select pa.id, pa.score, pa.label, pa.assessment_version, pa.score_kind,
             pa.score_method, pa.category_id, pa.category_name,
             pa.verified_information, pa.missing_information, pa.user_assumptions,
             pa.deterministic_estimates, pa.preliminary_risks, pa.limitations,
             pa.recommendations, pa.financial_result, pa.created_at
        into v_pre_id, v_pre_score, v_pre_label, v_pre_version, v_pre_score_kind,
             v_pre_score_method, v_pre_category_id, v_pre_category_name,
             v_pre_verified, v_pre_missing, v_pre_assumptions,
             v_pre_estimates, v_pre_risks, v_pre_limitations,
             v_pre_recommendations, v_pre_financial, v_pre_created_at
      from public.preliminary_assessments pa
      where pa.id = v_proj.preliminary_assessment_id
        and pa.project_id = v_proj.id;
    end if;

    if v_pre_id is not null then
      v_preliminary_result := jsonb_build_object(
        'assessment_id', v_pre_id,
        'score', v_pre_score,
        'label', v_pre_label,
        'assessment_version', v_pre_version,
        'score_kind', v_pre_score_kind,
        'score_method', v_pre_score_method,
        'category_id', v_pre_category_id,
        'category_name', v_pre_category_name,
        'verified_information', coalesce(v_pre_verified, '[]'::jsonb),
        'missing_information', coalesce(v_pre_missing, '[]'::jsonb),
        'user_assumptions', coalesce(v_pre_assumptions, '[]'::jsonb),
        'deterministic_estimates', coalesce(v_pre_estimates, '{}'::jsonb),
        'preliminary_risks', coalesce(v_pre_risks, '[]'::jsonb),
        'limitations', coalesce(v_pre_limitations, '[]'::jsonb),
        'recommendations', coalesce(v_pre_recommendations, '[]'::jsonb),
        'financial_result', coalesce(v_pre_financial, '{}'::jsonb),
        'created_at', v_pre_created_at
      );
    end if;

    -- Latest completed detailed feasibility report linked to the project.
    v_feas_id := null;
    v_feas_proc_id := null;
    v_feas_score := null;
    v_feas_classification := null;
    v_feas_mode := null;
    v_feas_risk := null;
    v_feas_model := null;
    v_feas_report_version := null;
    v_feas_status := null;
    v_feas_created_at := null;
    v_feas_agg_run := null;
    v_feas_agg_snap := null;
    select fr.id, fr.processing_run_id, fr.score_value, fr.classification,
           fr.scoring_mode, fr.risk_level, fr.model_version,
           fr.report_version, fr.status, fr.created_at,
           fr.aggregation_run_id, fr.aggregation_snapshot_id
      into v_feas_id, v_feas_proc_id, v_feas_score, v_feas_classification,
           v_feas_mode, v_feas_risk, v_feas_model,
           v_feas_report_version, v_feas_status, v_feas_created_at,
           v_feas_agg_run, v_feas_agg_snap
    from public.project_feasibility_runs fr
    where fr.project_id = v_proj.id
      and fr.status = 'completed'
    order by fr.created_at desc
    limit 1;

    if v_feas_id is not null then
      v_detailed_result := jsonb_build_object(
        'feasibility_report_id', v_feas_id,
        'score_value', v_feas_score,
        'classification', v_feas_classification,
        'scoring_mode', v_feas_mode,
        'risk_level', v_feas_risk,
        'model_version', v_feas_model,
        'report_version', v_feas_report_version,
        'status', v_feas_status,
        'created_at', v_feas_created_at
      );
    end if;

    -- Processing run and aggregation provenance.
    v_proc_id := null;
    v_proc_collection_id := null;
    v_proc_snapshot_id := null;
    if v_feas_proc_id is not null then
      select pr.id, pr.collection_run_id, pr.aggregation_snapshot_id
        into v_proc_id, v_proc_collection_id, v_proc_snapshot_id
      from public.project_processing_runs pr
      where pr.id = v_feas_proc_id
        and pr.project_id = v_proj.id;
    end if;
    if v_proc_id is null then
      select pr.id, pr.collection_run_id, pr.aggregation_snapshot_id
        into v_proc_id, v_proc_collection_id, v_proc_snapshot_id
      from public.project_processing_runs pr
      where pr.project_id = v_proj.id
      order by pr.created_at desc
      limit 1;
    end if;

    v_agg_run_id := coalesce(v_proc_collection_id, v_feas_agg_run);
    v_agg_snapshot_id := coalesce(v_proc_snapshot_id, v_feas_agg_snap);

    if v_agg_snapshot_id is null then
      select s.id, s.collection_run_id
        into v_snap_id, v_snap_collection_id
      from public.aggregation_snapshots s
      where s.project_id = v_proj.id
      order by s.created_at desc
      limit 1;
      v_agg_snapshot_id := v_snap_id;
      if v_agg_run_id is null then
        v_agg_run_id := v_snap_collection_id;
      end if;
    end if;

    v_freshness_summary := null;
    v_missing_data := null;
    v_scope_key := null;
    v_validation_status := null;
    v_has_stale := null;
    v_activated_at := null;
    v_expires_at := null;
    if v_agg_snapshot_id is not null then
      select s.freshness_summary, s.missing_data, s.scope_key,
             s.validation_status, s.has_stale_data, s.activated_at, s.expires_at
        into v_freshness_summary, v_missing_data, v_scope_key,
             v_validation_status, v_has_stale, v_activated_at, v_expires_at
      from public.aggregation_snapshots s
      where s.id = v_agg_snapshot_id;
    end if;
    v_freshness_summary := coalesce(v_freshness_summary, '{}'::jsonb);
    v_missing_data := coalesce(v_missing_data, '[]'::jsonb);

    v_submitted_at := case
      when v_attempt_status in ('submitted', 'analyzing', 'completed')
        then coalesce(v_proj.submitted_at, v_proj.created_at)
      else null
    end;
    v_completed_at := case
      when v_attempt_status = 'completed'
        then coalesce(v_feas_created_at, v_proj.updated_at, now())
      else null
    end;
    v_failed_at := case
      when v_attempt_status = 'failed'
        then coalesce(v_proj.updated_at, now())
      else null
    end;

    v_inputs := jsonb_build_object(
      'title', v_proj.title,
      'category', v_proj.category,
      'custom_category', v_proj.custom_category,
      'idea_description', v_proj.product_description,
      'target_location', v_proj.target_location,
      'city', v_proj.city,
      'district', v_proj.district,
      'region', v_proj.region,
      'country', coalesce(v_proj.country, 'Pakistan'),
      'lat', v_proj.lat,
      'lng', v_proj.lng,
      'radius_km', v_proj.radius_km,
      'budget_amount', v_proj.budget_amount,
      'budget_currency', v_proj.budget_currency,
      'budget_pkr', v_proj.budget_pkr,
      'business_model', v_proj.business_model,
      'business_scale', v_proj.business_scale::text,
      'storefront_footprint', v_proj.storefront_footprint,
      'target_audience', coalesce(v_proj.target_audience, '{}'::jsonb),
      'product_types', to_jsonb(coalesce(v_proj.product_types, '{}'::text[])),
      'financial_inputs', v_proj.metadata -> 'financial_inputs',
      'exchange_rate', v_proj.exchange_rate,
      'exchange_rate_source', v_proj.exchange_rate_source,
      'exchange_rate_timestamp', v_proj.exchange_rate_timestamp
    );

    insert into public.feasibility_attempts (
      project_id, owner_id, attempt_number, status, analysis_version,
      title, category, custom_category, idea_description, target_location,
      city, district, region, country, lat, lng, radius_km,
      budget_amount, budget_currency, budget_pkr, business_model,
      business_scale, storefront_footprint, target_audience, product_types,
      inputs, preliminary_assessment_id, aggregation_run_id,
      aggregation_snapshot_id, processing_run_id, feasibility_report_id,
      legacy_report_id, report_version, preliminary_result, detailed_result,
      risks_and_recommendations, report_version_refs, provenance,
      freshness, missing_data, submitted_at, completed_at, failed_at,
      created_at, updated_at
    ) values (
      v_proj.id, v_proj.owner_id, 1, v_attempt_status, 'attempt-v1',
      v_proj.title, v_proj.category, v_proj.custom_category,
      v_proj.product_description, v_proj.target_location,
      v_proj.city, v_proj.district, v_proj.region,
      coalesce(v_proj.country, 'Pakistan'), v_proj.lat, v_proj.lng,
      v_proj.radius_km, v_proj.budget_amount, v_proj.budget_currency,
      v_proj.budget_pkr, v_proj.business_model, v_proj.business_scale::text,
      v_proj.storefront_footprint, coalesce(v_proj.target_audience, '{}'::jsonb),
      coalesce(v_proj.product_types, '{}'::text[]), v_inputs,
      v_pre_id, v_agg_run_id, v_agg_snapshot_id, v_proc_id, v_feas_id,
      v_proj.report_id, v_feas_report_version, v_preliminary_result,
      v_detailed_result,
      case when v_feas_risk is not null
        then jsonb_build_object('risk_level', v_feas_risk)
        else '{}'::jsonb
      end,
      jsonb_build_object(
        'preliminary_assessment_id', v_pre_id,
        'aggregation_run_id', v_agg_run_id,
        'aggregation_snapshot_id', v_agg_snapshot_id,
        'processing_run_id', v_proc_id,
        'feasibility_report_id', v_feas_id,
        'legacy_report_id', v_proj.report_id,
        'report_version', v_feas_report_version
      ),
      jsonb_build_object(
        'source', 'legacy_backfill',
        'legacy_project_id', v_proj.id,
        'analysis_version', 'attempt-v1'
      ),
      jsonb_build_object(
        'scope_key', v_scope_key,
        'validation_status', v_validation_status,
        'has_stale_data', coalesce(v_has_stale, false),
        'activated_at', v_activated_at,
        'expires_at', v_expires_at,
        'freshness_summary', v_freshness_summary,
        'missing_data', v_missing_data
      ),
      v_missing_data, v_submitted_at, v_completed_at,
      v_failed_at, coalesce(v_proj.created_at, now()), now()
    );
  end loop;
end;
$$;

-- 3. RLS: owner isolation, admin visibility, owner-only mutation, no DELETE.
alter table public.feasibility_attempts enable row level security;
alter table public.feasibility_attempts force row level security;

drop policy if exists feasibility_attempts_select on public.feasibility_attempts;
create policy feasibility_attempts_select on public.feasibility_attempts
  for select
  using (public.can_access_project(project_id));

drop policy if exists feasibility_attempts_insert on public.feasibility_attempts;
create policy feasibility_attempts_insert on public.feasibility_attempts
  for insert
  with check (
    owner_id = (select auth.uid())
    and status = 'draft'
    and attempt_number >= 1
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.owner_id = (select auth.uid())
    )
  );

drop policy if exists feasibility_attempts_update on public.feasibility_attempts;
create policy feasibility_attempts_update on public.feasibility_attempts
  for update
  using (
    owner_id = (select auth.uid())
    and public.can_access_project(project_id)
  )
  with check (
    owner_id = (select auth.uid())
    and public.can_access_project(project_id)
  );

-- No DELETE policy: attempt history is append-only from the client perspective.

-- 4. Attempt immutability guard.
--    - Identity, input snapshot and creation timestamp never change.
--    - Once a link/result exists it cannot be replaced by a different value.
--    - Failed attempts are immutable; retries create a new attempt.
--    - Completed attempts may only append advisory metadata/version refs.
create or replace function public.enforce_feasibility_attempt_immutability()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.project_id is distinct from new.project_id
     or old.owner_id is distinct from new.owner_id
     or old.attempt_number is distinct from new.attempt_number
     or old.analysis_version is distinct from new.analysis_version
     or old.created_at is distinct from new.created_at
     or old.title is distinct from new.title
     or old.category is distinct from new.category
     or old.custom_category is distinct from new.custom_category
     or old.idea_description is distinct from new.idea_description
     or old.target_location is distinct from new.target_location
     or old.city is distinct from new.city
     or old.district is distinct from new.district
     or old.region is distinct from new.region
     or old.country is distinct from new.country
     or old.lat is distinct from new.lat
     or old.lng is distinct from new.lng
     or old.radius_km is distinct from new.radius_km
     or old.budget_amount is distinct from new.budget_amount
     or old.budget_currency is distinct from new.budget_currency
     or old.budget_pkr is distinct from new.budget_pkr
     or old.business_model is distinct from new.business_model
     or old.business_scale is distinct from new.business_scale
     or old.storefront_footprint is distinct from new.storefront_footprint
     or old.target_audience is distinct from new.target_audience
     or old.product_types is distinct from new.product_types
     or old.inputs is distinct from new.inputs
  then
    raise exception 'Feasibility attempt identity and input snapshot are immutable'
      using errcode = 'P0001';
  end if;

  if old.status = 'failed' then
    raise exception 'Failed feasibility attempts are immutable; create a new attempt to retry'
      using errcode = 'P0001';
  end if;

  if old.preliminary_assessment_id is not null
     and new.preliminary_assessment_id is distinct from old.preliminary_assessment_id then
    raise exception 'preliminary_assessment_id is write-once' using errcode = 'P0001';
  end if;
  if old.preliminary_result is not null
     and new.preliminary_result is distinct from old.preliminary_result then
    raise exception 'preliminary_result is write-once' using errcode = 'P0001';
  end if;
  if old.aggregation_run_id is not null
     and new.aggregation_run_id is distinct from old.aggregation_run_id then
    raise exception 'aggregation_run_id is write-once' using errcode = 'P0001';
  end if;
  if old.aggregation_snapshot_id is not null
     and new.aggregation_snapshot_id is distinct from old.aggregation_snapshot_id then
    raise exception 'aggregation_snapshot_id is write-once' using errcode = 'P0001';
  end if;
  if old.processing_run_id is not null
     and new.processing_run_id is distinct from old.processing_run_id then
    raise exception 'processing_run_id is write-once' using errcode = 'P0001';
  end if;
  if old.feasibility_report_id is not null
     and new.feasibility_report_id is distinct from old.feasibility_report_id then
    raise exception 'feasibility_report_id is write-once' using errcode = 'P0001';
  end if;
  if old.advisory_report_id is not null
     and new.advisory_report_id is distinct from old.advisory_report_id then
    raise exception 'advisory_report_id is write-once' using errcode = 'P0001';
  end if;
  if old.legacy_report_id is not null
     and new.legacy_report_id is distinct from old.legacy_report_id then
    raise exception 'legacy_report_id is write-once' using errcode = 'P0001';
  end if;
  if old.detailed_result is not null
     and new.detailed_result is distinct from old.detailed_result then
    raise exception 'detailed_result is write-once' using errcode = 'P0001';
  end if;
  if old.report_version is not null
     and new.report_version is distinct from old.report_version then
    raise exception 'report_version is write-once' using errcode = 'P0001';
  end if;

  if old.confirmed_category is not null
     and new.confirmed_category is distinct from old.confirmed_category then
    raise exception 'confirmed_category is write-once' using errcode = 'P0001';
  end if;
  if old.confirmed_at is not null
     and new.confirmed_at is distinct from old.confirmed_at then
    raise exception 'confirmed_at is write-once' using errcode = 'P0001';
  end if;
  if old.submitted_at is not null
     and new.submitted_at is distinct from old.submitted_at then
    raise exception 'submitted_at is write-once' using errcode = 'P0001';
  end if;
  if old.completed_at is not null
     and new.completed_at is distinct from old.completed_at then
    raise exception 'completed_at is write-once' using errcode = 'P0001';
  end if;
  if old.failed_at is not null
     and new.failed_at is distinct from old.failed_at then
    raise exception 'failed_at is write-once' using errcode = 'P0001';
  end if;
  if old.failure_reason is not null
     and new.failure_reason is distinct from old.failure_reason then
    raise exception 'failure_reason is write-once' using errcode = 'P0001';
  end if;

  if old.status = 'completed' then
    if new.status <> 'completed' then
      raise exception 'Completed feasibility attempts cannot change status'
        using errcode = 'P0001';
    end if;
  end if;

  if new.status = 'completed' and old.status <> 'completed' and new.completed_at is null then
    new.completed_at := now();
  end if;
  if new.status = 'failed' and old.status <> 'failed' and new.failed_at is null then
    new.failed_at := now();
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_feasibility_attempts_immutable on public.feasibility_attempts;
create trigger trg_feasibility_attempts_immutable
  before update on public.feasibility_attempts
  for each row execute function public.enforce_feasibility_attempt_immutability();

-- 4.1 Cross-entity linkage guard: every non-null link on an attempt must
--     reference a row belonging to the same project (same owner for legacy
--     feasibility_reports, which has no project_id column), and the attempt
--     owner must own the linked project.
create or replace function public.enforce_feasibility_attempt_linkage()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.project_id is not null and new.owner_id is not null and not exists (
    select 1 from public.projects p
    where p.id = new.project_id and p.owner_id = new.owner_id
  ) then
    raise exception 'Feasibility attempt owner must own the linked project'
      using errcode = '42501';
  end if;

  if new.preliminary_assessment_id is not null and not exists (
    select 1 from public.preliminary_assessments pa
    where pa.id = new.preliminary_assessment_id and pa.project_id = new.project_id
  ) then
    raise exception 'preliminary_assessment_id must belong to the same project as the attempt'
      using errcode = '23514';
  end if;

  if new.aggregation_run_id is not null and not exists (
    select 1 from public.project_collection_runs r
    where r.id = new.aggregation_run_id and r.project_id = new.project_id
  ) then
    raise exception 'aggregation_run_id must belong to the same project as the attempt'
      using errcode = '23514';
  end if;

  if new.aggregation_snapshot_id is not null and not exists (
    select 1 from public.aggregation_snapshots s
    where s.id = new.aggregation_snapshot_id and s.project_id = new.project_id
  ) then
    raise exception 'aggregation_snapshot_id must belong to the same project as the attempt'
      using errcode = '23514';
  end if;

  if new.processing_run_id is not null and not exists (
    select 1 from public.project_processing_runs pr
    where pr.id = new.processing_run_id and pr.project_id = new.project_id
  ) then
    raise exception 'processing_run_id must belong to the same project as the attempt'
      using errcode = '23514';
  end if;

  if new.feasibility_report_id is not null and not exists (
    select 1 from public.project_feasibility_runs fr
    where fr.id = new.feasibility_report_id and fr.project_id = new.project_id
  ) then
    raise exception 'feasibility_report_id must belong to the same project as the attempt'
      using errcode = '23514';
  end if;

  if new.advisory_report_id is not null and not exists (
    select 1 from public.project_advisory_reports ar
    where ar.id = new.advisory_report_id and ar.project_id = new.project_id
  ) then
    raise exception 'advisory_report_id must belong to the same project as the attempt'
      using errcode = '23514';
  end if;

  if new.legacy_report_id is not null and not exists (
    select 1 from public.feasibility_reports fr
    where fr.id = new.legacy_report_id and fr.owner_id = new.owner_id
  ) then
    raise exception 'legacy_report_id must belong to the same owner as the attempt'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

comment on function public.enforce_feasibility_attempt_linkage() is
  'BEFORE INSERT/UPDATE guard for feasibility_attempts: rejects cross-project (or cross-owner legacy report) links and owner/project mismatches.';

drop trigger if exists trg_feasibility_attempts_linkage on public.feasibility_attempts;
create trigger trg_feasibility_attempts_linkage
  before insert or update on public.feasibility_attempts
  for each row execute function public.enforce_feasibility_attempt_linkage();

-- 5. Link attempt_id onto every pipeline artefact (nullable for legacy rows).
alter table public.preliminary_assessments
  add column if not exists attempt_id uuid
    references public.feasibility_attempts(id) on delete set null;
alter table public.aggregation_snapshots
  add column if not exists attempt_id uuid
    references public.feasibility_attempts(id) on delete set null;
alter table public.project_collection_runs
  add column if not exists attempt_id uuid
    references public.feasibility_attempts(id) on delete set null;
alter table public.project_processing_runs
  add column if not exists attempt_id uuid
    references public.feasibility_attempts(id) on delete set null;
alter table public.project_feasibility_runs
  add column if not exists attempt_id uuid
    references public.feasibility_attempts(id) on delete set null;
alter table public.project_advisory_reports
  add column if not exists attempt_id uuid
    references public.feasibility_attempts(id) on delete set null;
alter table public.feasibility_reports
  add column if not exists attempt_id uuid
    references public.feasibility_attempts(id) on delete set null;

create index if not exists idx_preliminary_assessments_attempt
  on public.preliminary_assessments (attempt_id)
  where attempt_id is not null;
create index if not exists idx_aggregation_snapshots_attempt
  on public.aggregation_snapshots (attempt_id)
  where attempt_id is not null;
create index if not exists idx_collection_runs_attempt
  on public.project_collection_runs (attempt_id)
  where attempt_id is not null;
create index if not exists idx_processing_runs_attempt
  on public.project_processing_runs (attempt_id)
  where attempt_id is not null;
create index if not exists idx_feasibility_runs_attempt
  on public.project_feasibility_runs (attempt_id)
  where attempt_id is not null;
create index if not exists idx_advisory_reports_attempt
  on public.project_advisory_reports (attempt_id)
  where attempt_id is not null;
create index if not exists idx_feasibility_reports_attempt
  on public.feasibility_reports (attempt_id)
  where attempt_id is not null;

-- 5.1 Reverse linkage guard: any pipeline/report artefact that carries an
--     attempt_id must point at an attempt of the same project (same owner for
--     feasibility_reports, which has no project_id column).
create or replace function public.enforce_attempt_project_linkage()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_attempt_id uuid := nullif(v_row->>'attempt_id', '')::uuid;
  v_project_id uuid := nullif(v_row->>'project_id', '')::uuid;
  v_owner_id uuid := nullif(v_row->>'owner_id', '')::uuid;
  v_attempt public.feasibility_attempts;
begin
  if v_attempt_id is null then
    return new;
  end if;

  select *
    into v_attempt
  from public.feasibility_attempts
  where id = v_attempt_id;

  if not found then
    raise exception 'attempt_id must reference an existing feasibility attempt'
      using errcode = '23503';
  end if;

  if v_project_id is not null and v_attempt.project_id is distinct from v_project_id then
    raise exception 'attempt_id must belong to the same project as the linked row'
      using errcode = '23514';
  end if;

  if v_owner_id is not null and v_attempt.owner_id is distinct from v_owner_id then
    raise exception 'attempt_id must belong to the same owner as the linked row'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

comment on function public.enforce_attempt_project_linkage() is
  'BEFORE INSERT/UPDATE guard for artefact attempt_id links: rejects attempts from another project or owner.';

-- Idempotent trigger creation for all artefact tables.
do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'preliminary_assessments',
    'aggregation_snapshots',
    'project_collection_runs',
    'project_processing_runs',
    'project_feasibility_runs',
    'project_advisory_reports',
    'feasibility_reports'
  ]
  loop
    execute format('drop trigger if exists %I on public.%I',
      case v_table
        when 'preliminary_assessments' then 'trg_preliminary_assessments_attempt_linkage'
        when 'aggregation_snapshots' then 'trg_aggregation_snapshots_attempt_linkage'
        when 'project_collection_runs' then 'trg_collection_runs_attempt_linkage'
        when 'project_processing_runs' then 'trg_processing_runs_attempt_linkage'
        when 'project_feasibility_runs' then 'trg_feasibility_runs_attempt_linkage'
        when 'project_advisory_reports' then 'trg_advisory_reports_attempt_linkage'
        else 'trg_feasibility_reports_attempt_linkage'
      end,
      v_table);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.enforce_attempt_project_linkage()',
      case v_table
        when 'preliminary_assessments' then 'trg_preliminary_assessments_attempt_linkage'
        when 'aggregation_snapshots' then 'trg_aggregation_snapshots_attempt_linkage'
        when 'project_collection_runs' then 'trg_collection_runs_attempt_linkage'
        when 'project_processing_runs' then 'trg_processing_runs_attempt_linkage'
        when 'project_feasibility_runs' then 'trg_feasibility_runs_attempt_linkage'
        when 'project_advisory_reports' then 'trg_advisory_reports_attempt_linkage'
        else 'trg_feasibility_reports_attempt_linkage'
      end,
      v_table);
  end loop;
end;
$$;

-- 6. Atomic attempt creation with immutable input snapshot.
--    Identity is derived from auth.uid(); attempt_number is assigned under a
--    project row lock so concurrent creations cannot collide (>= 4 supported).
create or replace function public.create_feasibility_attempt(
  p_project_id uuid,
  p_inputs jsonb default '{}'::jsonb
)
returns public.feasibility_attempts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_proj record;
  v_next_number integer;
  v_input jsonb := coalesce(p_inputs, '{}'::jsonb);
  v_title text;
  v_category text;
  v_custom_category text;
  v_idea text;
  v_target_location text;
  v_city text;
  v_district text;
  v_region text;
  v_country text;
  v_lat double precision;
  v_lng double precision;
  v_radius numeric(6,2);
  v_budget_amount numeric(14,2);
  v_budget_currency text;
  v_budget_pkr bigint;
  v_fx_rate numeric(10,4);
  v_fx_source text;
  v_fx_timestamp timestamptz;
  v_budget_pkr_basis jsonb;
  v_business_model text;
  v_business_scale text;
  v_storefront_footprint text;
  v_target_audience jsonb;
  v_product_types text[];
  v_inputs jsonb;
  v_attempt public.feasibility_attempts;
begin
  if v_user_id is null then
    raise exception 'Authentication required: no authenticated session' using errcode = '28000';
  end if;

  select *
    into v_proj
  from public.projects
  where id = p_project_id
    and owner_id = v_user_id
  for update;

  if not found then
    raise exception 'Project not found or you do not have permission to create an attempt'
      using errcode = 'P0002';
  end if;

  v_title := coalesce(nullif(trim(v_input->>'title'), ''), v_proj.title);
  v_category := coalesce(nullif(trim(v_input->>'category'), ''), v_proj.category);
  v_custom_category := coalesce(nullif(trim(v_input->>'custom_category'), ''), v_proj.custom_category);
  v_idea := coalesce(
    v_input->>'idea_description',
    v_input->>'product_description',
    v_proj.product_description
  );
  v_target_location := coalesce(nullif(trim(v_input->>'target_location'), ''), v_proj.target_location);
  v_city := coalesce(nullif(trim(v_input->>'city'), ''), v_proj.city);
  v_district := coalesce(nullif(trim(v_input->>'district'), ''), v_proj.district);
  v_region := coalesce(nullif(trim(v_input->>'region'), ''), v_proj.region);
  v_country := coalesce(nullif(trim(v_input->>'country'), ''), coalesce(v_proj.country, 'Pakistan'));

  v_lat := case
    when (v_input->>'lat') ~ '^-?[0-9]+(\.[0-9]+)?$' then (v_input->>'lat')::double precision
    else v_proj.lat
  end;
  v_lng := case
    when (v_input->>'lng') ~ '^-?[0-9]+(\.[0-9]+)?$' then (v_input->>'lng')::double precision
    else v_proj.lng
  end;
  v_radius := case
    when (v_input->>'radius_km') ~ '^[0-9]+(\.[0-9]+)?$' then (v_input->>'radius_km')::numeric(6,2)
    else v_proj.radius_km
  end;

  v_budget_amount := case
    when (v_input->>'budget_amount') ~ '^[0-9]+(\.[0-9]+)?$' then (v_input->>'budget_amount')::numeric(14,2)
    else v_proj.budget_amount
  end;
  v_budget_currency := upper(coalesce(nullif(trim(v_input->>'budget_currency'), ''), v_proj.budget_currency));
  if v_budget_currency not in ('USD', 'PKR') then
    v_budget_currency := v_proj.budget_currency;
  end if;

  if v_budget_amount is null or v_budget_amount <= 0 then
    raise exception 'A positive budget amount is required to create a feasibility attempt'
      using errcode = '22023';
  end if;

  if v_budget_currency not in ('USD', 'PKR') then
    raise exception 'Unsupported budget currency: %', v_budget_currency
      using errcode = '22023';
  end if;

  -- Currency conversion is derived only from validated, provenance-backed
  -- project FX metadata. Client-supplied budget_pkr is ignored. If the project
  -- carries USD without verified exchange-rate provenance, creation is rejected
  -- instead of applying any implicit/hard-coded rate.
  v_fx_rate := v_proj.exchange_rate;
  v_fx_source := nullif(trim(coalesce(v_proj.exchange_rate_source, '')), '');
  v_fx_timestamp := v_proj.exchange_rate_timestamp;

  if v_budget_currency = 'USD' then
    if v_fx_rate is null or v_fx_rate <= 0 then
      raise exception 'Validated exchange-rate data is required to convert USD budgets to PKR (missing or non-positive projects.exchange_rate)'
        using errcode = '22023';
    end if;
    if v_fx_source is null or lower(v_fx_source) = 'canonical pkr' then
      raise exception 'Validated exchange-rate provenance is required to convert USD budgets to PKR (missing projects.exchange_rate_source)'
        using errcode = '22023';
    end if;
    if v_fx_timestamp is null then
      raise exception 'Validated exchange-rate timestamp is required to convert USD budgets to PKR (missing projects.exchange_rate_timestamp)'
        using errcode = '22023';
    end if;
    v_budget_pkr := round(v_budget_amount * v_fx_rate)::bigint;
    v_budget_pkr_basis := jsonb_build_object(
      'source_currency', v_budget_currency,
      'target_currency', 'PKR',
      'exchange_rate', v_fx_rate,
      'exchange_rate_source', v_fx_source,
      'exchange_rate_timestamp', v_fx_timestamp,
      'converted_at', now()
    );
  else
    v_budget_pkr := round(v_budget_amount)::bigint;
    v_budget_pkr_basis := jsonb_build_object(
      'source_currency', v_budget_currency,
      'target_currency', 'PKR',
      'conversion', 'identity',
      'exchange_rate', 1
    );
  end if;

  v_business_model := coalesce(nullif(trim(v_input->>'business_model'), ''), v_proj.business_model);
  v_business_scale := coalesce(nullif(trim(v_input->>'business_scale'), ''), v_proj.business_scale::text);
  v_storefront_footprint := coalesce(
    nullif(trim(v_input->>'storefront_footprint'), ''),
    v_proj.storefront_footprint
  );

  if jsonb_typeof(v_input->'target_audience') = 'object' then
    v_target_audience := v_input->'target_audience';
  else
    v_target_audience := coalesce(v_proj.target_audience, '{}'::jsonb);
  end if;

  if jsonb_typeof(v_input->'product_types') = 'array' then
    select coalesce(array_agg(value), '{}'::text[])
      into v_product_types
    from jsonb_array_elements_text(v_input->'product_types') as t(value);
  else
    v_product_types := coalesce(v_proj.product_types, '{}'::text[]);
  end if;

  select coalesce(max(attempt_number), 0) + 1
    into v_next_number
  from public.feasibility_attempts
  where project_id = p_project_id;

  v_inputs := v_input || jsonb_build_object(
    'title', v_title,
    'category', v_category,
    'custom_category', v_custom_category,
    'idea_description', v_idea,
    'target_location', v_target_location,
    'city', v_city,
    'district', v_district,
    'region', v_region,
    'country', v_country,
    'lat', v_lat,
    'lng', v_lng,
    'radius_km', v_radius,
    'budget_amount', v_budget_amount,
    'budget_currency', v_budget_currency,
    'budget_pkr', v_budget_pkr,
    'budget_pkr_basis', v_budget_pkr_basis,
    'business_model', v_business_model,
    'business_scale', v_business_scale,
    'storefront_footprint', v_storefront_footprint,
    'target_audience', v_target_audience,
    'product_types', to_jsonb(v_product_types),
    'financial_inputs', coalesce(v_input->'financial_inputs', v_proj.metadata->'financial_inputs'),
    'exchange_rate', v_proj.exchange_rate,
    'exchange_rate_source', v_proj.exchange_rate_source,
    'exchange_rate_timestamp', v_proj.exchange_rate_timestamp
  );

  insert into public.feasibility_attempts (
    project_id, owner_id, attempt_number, status, analysis_version,
    title, category, custom_category, idea_description, target_location,
    city, district, region, country, lat, lng, radius_km,
    budget_amount, budget_currency, budget_pkr, business_model,
    business_scale, storefront_footprint, target_audience, product_types,
    inputs, provenance
  ) values (
    p_project_id, v_user_id, v_next_number, 'draft', 'attempt-v1',
    v_title, v_category, v_custom_category, v_idea, v_target_location,
    v_city, v_district, v_region, v_country, v_lat, v_lng, v_radius,
    v_budget_amount, v_budget_currency, v_budget_pkr, v_business_model,
    v_business_scale, v_storefront_footprint, v_target_audience, v_product_types,
    v_inputs,
    jsonb_build_object(
      'source', 'create_feasibility_attempt',
      'analysis_version', 'attempt-v1',
      'created_by', v_user_id,
      'budget_pkr_basis', v_budget_pkr_basis
    )
  )
  returning * into v_attempt;

  return v_attempt;
end;
$$;

comment on function public.create_feasibility_attempt(uuid, jsonb) is
  'Atomically creates a new draft feasibility attempt with an immutable input snapshot and per-project attempt number.';

-- 7. Atomically confirm a preliminary assessment for a specific attempt.
--    Enforces the BR-04 confirmation gate at the database layer for attempts
--    (a preliminary assessment must exist and the confirmed category must match).
create or replace function public.confirm_feasibility_attempt(
  p_attempt_id uuid,
  p_confirmed_category text
)
returns public.feasibility_attempts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_attempt public.feasibility_attempts;
begin
  if v_user_id is null then
    raise exception 'Authentication required: no authenticated session' using errcode = '28000';
  end if;

  if p_attempt_id is null then
    raise exception 'Attempt id is required' using errcode = 'P0001';
  end if;

  select *
    into v_attempt
  from public.feasibility_attempts
  where id = p_attempt_id
    and owner_id = v_user_id
  for update;

  if not found then
    raise exception 'Feasibility attempt not found or you do not have permission to confirm it'
      using errcode = 'P0002';
  end if;

  if v_attempt.status in ('submitted', 'analyzing', 'completed') then
    return v_attempt;
  end if;

  if v_attempt.status = 'failed' then
    raise exception 'Failed feasibility attempts cannot be confirmed; create a new attempt'
      using errcode = 'P0001';
  end if;

  if v_attempt.status <> 'preliminary_ready' then
    raise exception 'A preliminary feasibility assessment must be generated before confirmation'
      using errcode = 'P0001';
  end if;

  if v_attempt.preliminary_assessment_id is null or not exists (
    select 1 from public.preliminary_assessments pa
    where pa.id = v_attempt.preliminary_assessment_id
      and pa.project_id = v_attempt.project_id
      and pa.owner_id = v_user_id
  ) then
    raise exception 'No valid preliminary assessment is linked to this attempt'
      using errcode = 'P0001';
  end if;

  if p_confirmed_category is null or trim(p_confirmed_category) = '' then
    raise exception 'Confirmed business category is required' using errcode = 'P0001';
  end if;

  if lower(trim(p_confirmed_category)) <> lower(trim(v_attempt.category)) then
    raise exception 'Confirmed business category does not match the attempt category'
      using errcode = 'P0001';
  end if;

  update public.feasibility_attempts
     set status = 'submitted',
         confirmed_category = trim(v_attempt.category),
         confirmed_at = now(),
         submitted_at = coalesce(submitted_at, now())
   where id = v_attempt.id
  returning * into v_attempt;

  return v_attempt;
end;
$$;

comment on function public.confirm_feasibility_attempt(uuid, text) is
  'Atomically confirms the preliminary assessment and business category for a feasibility attempt before aggregation starts.';

-- 8. Lock down execution privileges.
revoke all on function public.create_feasibility_attempt(uuid, jsonb) from public;
revoke all on function public.create_feasibility_attempt(uuid, jsonb) from anon;
grant execute on function public.create_feasibility_attempt(uuid, jsonb) to authenticated, service_role;

revoke all on function public.confirm_feasibility_attempt(uuid, text) from public;
revoke all on function public.confirm_feasibility_attempt(uuid, text) from anon;
grant execute on function public.confirm_feasibility_attempt(uuid, text) to authenticated, service_role;

-- Trigger helper functions are invoked by the trigger machinery only.
revoke all on function public.enforce_feasibility_attempt_linkage() from public;
revoke all on function public.enforce_feasibility_attempt_linkage() from anon;
revoke all on function public.enforce_feasibility_attempt_linkage() from authenticated;
revoke all on function public.enforce_attempt_project_linkage() from public;
revoke all on function public.enforce_attempt_project_linkage() from anon;
revoke all on function public.enforce_attempt_project_linkage() from authenticated;

notify pgrst, 'reload schema';

commit;

-- ============================================================================
-- SECTION 5: STOREFRONT DRAFT MANAGEMENT - LATEST DRAFT, RETENTION & SAFE SAVE RPC (BR-03 / BR-03A)
-- Source migration: supabase/migrations/20261223000000_module7_storefront_draft_retention.sql
-- Production status: PENDING.
-- Preflight: Section 0.1 base tables present; duplicates do not block this section, but the RPC
--   deliberately fails closed for an owner with multiple storefronts (manual resolution required).
-- Tables touched: store_draft_versions (new retention trigger/index, guard function update),
--   stores (read/update via RPC), store_wizard_sessions (ownership validation via RPC).
-- Data risk: NO existing rows are deleted when the section is applied. Retention pruning only runs
--   when a NEW draft version row is inserted afterwards (keeps latest current + 2 previous = 3).
-- Manifest dialects: validates both ThemeConfiguration (theme.v1) and compiler StoreManifest (v1.0);
--   the two dialects are NOT treated as schema-compatible.
-- Wrapped in its own explicit transaction inside the source file.
-- ============================================================================

-- ==============================================================================
-- Module 7: Storefront Draft Management (BR-03 / BR-03A)
-- Migration: 20261223000000_module7_storefront_draft_retention.sql
--
-- Forward-only and additive. Implements:
--   1. Structural validation of the two approved storefront draft manifest dialects
--      (ThemeConfiguration 'theme.v1' and compiler StoreManifest 'v1.0').
--   2. Latest-successful-draft retention: the current draft is always the latest
--      successfully saved version; the previous 1-2 versions are preserved for
--      recovery/history; older versions beyond the configured retention limit are
--      pruned automatically (same transaction, never overwrites newer data).
--   3. Transactional, lock-serialised RPC `save_store_draft_version` with:
--        - optimistic expected-version check (stale writes are rejected),
--        - owner/store/project validation,
--        - one-storefront-per-owner enforcement (reuses the owner's single
--          storefront; never creates a second storefront because of a new
--          conversational session),
--        - immutable version row + current theme_config update in one transaction.
--   4. Capability guard on the existing append-only trigger so ONLY the retention
--      trigger may DELETE old draft rows; UPDATE remains blocked.
--
-- This file does not delete any pre-existing production rows when it runs: the
-- retention trigger only prunes older rows when a NEW version row is inserted.
-- ==============================================================================

begin;

-- 1. Retention limit configuration (current draft + previous versions).
--    Default 3 => latest current draft + 2 previous versions (BR-03A).
--    Overridable per session/transaction with `app.store_draft_retention_limit`
--    (integer, clamped to 1..10) for controlled maintenance only.
create or replace function public.store_draft_retention_limit()
returns integer
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_raw text;
  v_limit integer;
begin
  v_raw := current_setting('app.store_draft_retention_limit', true);
  if v_raw is not null and v_raw ~ '^[0-9]+$' then
    v_limit := v_raw::integer;
    if v_limit between 1 and 10 then
      return v_limit;
    end if;
  end if;
  return 3;
end;
$$;

-- 2. ThemeConfiguration colour map validation helper.
create or replace function public.store_theme_colors_valid(p_colors jsonb)
returns boolean
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_token text;
begin
  if p_colors is null or jsonb_typeof(p_colors) <> 'object' then
    return false;
  end if;

  foreach v_token in array array['primary', 'secondary', 'surface', 'onPrimary', 'onSurface'] loop
    if jsonb_typeof(p_colors -> v_token) is distinct from 'string' then
      return false;
    end if;
    if (p_colors ->> v_token) !~ '^#[0-9A-Fa-f]{6}$' then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

-- 3. Contrast ratio map validation helper for ThemeConfiguration generation.
create or replace function public.store_theme_contrast_valid(p_contrast jsonb)
returns boolean
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_token text;
  v_value jsonb;
  v_num numeric;
begin
  if p_contrast is null or jsonb_typeof(p_contrast) <> 'object' then
    return false;
  end if;

  foreach v_token in array array['primaryOnSurface', 'secondaryOnSurface', 'onPrimaryOnPrimary', 'onSurfaceOnSurface'] loop
    v_value := p_contrast -> v_token;
    if v_value is null or jsonb_typeof(v_value) <> 'number' then
      return false;
    end if;
    v_num := (v_value #>> '{}')::numeric;
    if v_num < 1 or v_num > 21 then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

-- 4. Manifest dialect validator.
--    Accepts EXACTLY the two dialects persisted by application code:
--      * 'theme.v1'          -> ThemeConfiguration written by ThemeConfigurator
--      * 'store_manifest.v1' -> compiler StoreManifest (manifest_version 'v1.0')
--    Returns NULL for any other/invalid shape. The two dialects are intentionally
--    NOT treated as interchangeable: a compiler v1.0 manifest is not a valid
--    theme.v1 configuration and vice versa.
create or replace function public.store_draft_manifest_dialect(p_manifest jsonb)
returns text
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_token text;
  v_answers jsonb;
  v_generation jsonb;
  v_tokens jsonb;
begin
  if p_manifest is null or jsonb_typeof(p_manifest) <> 'object' then
    return null;
  end if;

  -- Dialect A: ThemeConfiguration ('theme.v1')
  if p_manifest ? 'schemaVersion' then
    if p_manifest ->> 'schemaVersion' is distinct from 'theme.v1' then
      return null;
    end if;

    if not (p_manifest ?& array['schemaVersion', 'storeName', 'storeCategory', 'answers', 'colors', 'generation']) then
      return null;
    end if;

    if jsonb_typeof(p_manifest -> 'storeName') is distinct from 'string'
       or char_length(p_manifest ->> 'storeName') not between 2 and 80 then
      return null;
    end if;
    if jsonb_typeof(p_manifest -> 'storeCategory') is distinct from 'string'
       or char_length(p_manifest ->> 'storeCategory') not between 2 and 80 then
      return null;
    end if;

    v_answers := p_manifest -> 'answers';
    if v_answers is null or jsonb_typeof(v_answers) <> 'object' then
      return null;
    end if;
    if not (v_answers ?& array['paletteId', 'navbarStyle', 'heroStyle', 'productGrid']) then
      return null;
    end if;
    foreach v_token in array array['paletteId', 'navbarStyle', 'heroStyle', 'productGrid'] loop
      if jsonb_typeof(v_answers -> v_token) is distinct from 'string'
         or btrim(v_answers ->> v_token) = '' then
        return null;
      end if;
    end loop;

    if not public.store_theme_colors_valid(p_manifest -> 'colors') then
      return null;
    end if;

    v_generation := p_manifest -> 'generation';
    if v_generation is null or jsonb_typeof(v_generation) <> 'object' then
      return null;
    end if;
    if not (v_generation ?& array['provider', 'model', 'fallback', 'promptVersion', 'generatedAt', 'attempts', 'adjustedColors', 'contrast', 'originalColors']) then
      return null;
    end if;

    if (v_generation ->> 'provider') is null
       or (v_generation ->> 'provider') not in ('groq', 'rule_fallback') then
      return null;
    end if;
    if jsonb_typeof(v_generation -> 'model') is distinct from 'string'
       or char_length(v_generation ->> 'model') not between 1 and 80 then
      return null;
    end if;
    if jsonb_typeof(v_generation -> 'fallback') is distinct from 'boolean' then
      return null;
    end if;
    if jsonb_typeof(v_generation -> 'promptVersion') is distinct from 'string'
       or btrim(v_generation ->> 'promptVersion') = '' then
      return null;
    end if;
    if jsonb_typeof(v_generation -> 'generatedAt') is distinct from 'string'
       or (v_generation ->> 'generatedAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$' then
      return null;
    end if;
    if jsonb_typeof(v_generation -> 'attempts') is distinct from 'number'
       or (v_generation ->> 'attempts') !~ '^[0-9]+$'
       or (v_generation ->> 'attempts')::integer not between 0 and 10 then
      return null;
    end if;
    if jsonb_typeof(v_generation -> 'adjustedColors') is distinct from 'array' then
      return null;
    end if;
    if exists (
      select 1
      from jsonb_array_elements(v_generation -> 'adjustedColors') e
      where jsonb_typeof(e) <> 'string'
         or (e #>> '{}') not in ('primary', 'secondary', 'surface', 'onPrimary', 'onSurface')
    ) then
      return null;
    end if;
    if not public.store_theme_contrast_valid(v_generation -> 'contrast') then
      return null;
    end if;
    if not public.store_theme_colors_valid(v_generation -> 'originalColors') then
      return null;
    end if;

    return 'theme.v1';
  end if;

  -- Dialect B: compiler StoreManifest (manifest_version field = 'v1.0')
  if p_manifest ? 'manifest_version' then
    if (p_manifest ->> 'manifest_version') is distinct from 'v1.0' then
      return null;
    end if;

    if not (p_manifest ?& array[
      'manifest_version', 'template_id', 'variants', 'pages', 'theme_tokens',
      'optional_sections', 'disabled_integration_sections', 'content_slots',
      'missing_requirements', 'compatibility_violations', 'generated_at'
    ]) then
      return null;
    end if;

    if jsonb_typeof(p_manifest -> 'template_id') is distinct from 'string'
       or btrim(p_manifest ->> 'template_id') = '' then
      return null;
    end if;
    if jsonb_typeof(p_manifest -> 'variants') is distinct from 'object' then
      return null;
    end if;
    if jsonb_typeof(p_manifest -> 'pages') is distinct from 'array' then
      return null;
    end if;

    v_tokens := p_manifest -> 'theme_tokens';
    if v_tokens is null or jsonb_typeof(v_tokens) <> 'object' then
      return null;
    end if;
    foreach v_token in array array['primary', 'secondary', 'surface', 'font_display', 'font_body', 'border_radius'] loop
      if jsonb_typeof(v_tokens -> v_token) is distinct from 'string'
         or btrim(v_tokens ->> v_token) = '' then
        return null;
      end if;
    end loop;

    if jsonb_typeof(p_manifest -> 'optional_sections') is distinct from 'array'
       or jsonb_typeof(p_manifest -> 'disabled_integration_sections') is distinct from 'array'
       or jsonb_typeof(p_manifest -> 'missing_requirements') is distinct from 'array'
       or jsonb_typeof(p_manifest -> 'compatibility_violations') is distinct from 'array' then
      return null;
    end if;
    if jsonb_typeof(p_manifest -> 'content_slots') is distinct from 'object' then
      return null;
    end if;
    if jsonb_typeof(p_manifest -> 'generated_at') is distinct from 'string'
       or (p_manifest ->> 'generated_at') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$' then
      return null;
    end if;

    return 'store_manifest.v1';
  end if;

  return null;
end;
$$;

-- 5. Extend the append-only guard: UPDATE stays blocked for non-service_role, and
--    DELETE is additionally allowed ONLY when invoked by the retention trigger
--    (transaction-local guard + nested trigger depth). Direct deletes remain blocked.
create or replace function public.prevent_store_draft_version_mutation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_setting('request.jwt.claim.role', true) = 'service_role' then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE'
     and current_setting('app.draft_retention_prune', true) = 'on'
     and pg_trigger_depth() >= 2 then
    return old;
  end if;

  raise exception 'theme history snapshots are append-only';
end;
$$;

-- 6. Retention pruning trigger function (SECURITY DEFINER, pinned search_path).
--    Keeps the latest `store_draft_retention_limit()` rows for the store ordered by
--    created_at desc (the save time of the draft), version_number desc nulls last,
--    id desc. Newest-first keeps the just-saved draft even when a legacy direct
--    writer stores a row without version_number. Removes only older rows of the
--    SAME store; never touches other stores/projects.
create or replace function public.prune_store_draft_versions()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_limit integer := public.store_draft_retention_limit();
begin
  if v_limit < 1 then
    return null;
  end if;

  perform set_config('app.draft_retention_prune', 'on', true);

  delete from public.store_draft_versions d
  using (
    select ranked.id
    from (
      select
        id,
        row_number() over (
          order by created_at desc, version_number desc nulls last, id desc
        ) as rn
      from public.store_draft_versions
      where store_id = new.store_id
    ) ranked
    where ranked.rn > v_limit
  ) doomed
  where d.id = doomed.id;

  perform set_config('app.draft_retention_prune', 'off', true);

  return null;
end;
$$;

drop trigger if exists trg_store_draft_versions_retention on public.store_draft_versions;
create trigger trg_store_draft_versions_retention
  after insert on public.store_draft_versions
  for each row execute function public.prune_store_draft_versions();

-- 7. Retention/version lookup index (additive).
create index if not exists idx_store_draft_versions_retention
  on public.store_draft_versions (store_id, created_at desc, version_number desc nulls last);

-- 8. Atomic, concurrency-safe draft save RPC.
--    - Reuses the owner's single storefront for this project; never creates a
--      second storefront because of a new conversational session.
--    - Serialises concurrent saves per project + per owner and rejects stale
--      expected-version writes.
--    - Rejects invalid/failed manifests before touching the current draft, so a
--      failed or invalid submission can never overwrite the last valid draft.
--    - Inserts the immutable version row and updates stores.theme_config in the
--      same transaction; the retention trigger prunes older versions in that
--      same transaction.
create or replace function public.save_store_draft_version(
  p_project_id uuid,
  p_manifest jsonb,
  p_manifest_version text default null,
  p_version_label text default null,
  p_wizard_session_id uuid default null,
  p_expected_version integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_project record;
  v_store record;
  v_owner_store_count integer := 0;
  v_dialect text;
  v_manifest_version text;
  v_expected_canonical text;
  v_current_version integer;
  v_max_version integer;
  v_next_version integer;
  v_version_id uuid;
  v_version_label text;
  v_retained integer := 0;
  v_limit integer;
  v_created_at timestamptz;
  v_store_created boolean := false;
  v_store_name text;
  v_slug_base text;
  v_slug text;
  v_slug_try integer;
begin
  if v_user_id is null then
    raise exception 'Authentication required: no authenticated session' using errcode = '28000';
  end if;

  if p_project_id is null then
    raise exception 'Project id is required' using errcode = '22023';
  end if;

  if p_expected_version is not null and p_expected_version < 0 then
    raise exception 'Expected version must be zero or greater' using errcode = '22023';
  end if;

  -- Validate and classify the manifest before any data is touched.
  v_dialect := public.store_draft_manifest_dialect(p_manifest);
  if v_dialect is null then
    raise exception 'Invalid storefront draft manifest: the previous valid draft was preserved'
      using errcode = '23514';
  end if;

  if v_dialect = 'theme.v1' then
    v_expected_canonical := 'theme.v1';
  else
    v_expected_canonical := 'v1.0';
  end if;

  if p_manifest_version is not null
     and btrim(p_manifest_version) <> ''
     and btrim(p_manifest_version) <> v_expected_canonical then
    raise exception 'manifest_version "%" does not match manifest dialect "%"',
      p_manifest_version, v_dialect
      using errcode = '22023';
  end if;
  v_manifest_version := v_expected_canonical;

  -- Lock the owned project row (serialises saves for the same project).
  select * into v_project
  from public.projects p
  where p.id = p_project_id
    and p.owner_id = v_user_id
  for update;

  if not found then
    if exists (select 1 from public.projects p where p.id = p_project_id) then
      raise exception 'Forbidden: you do not own this project' using errcode = '42501';
    end if;
    raise exception 'Project not found' using errcode = 'P0002';
  end if;

  -- Serialise all storefront mutations for the same owner even before B2 exists.
  perform pg_advisory_xact_lock(hashtext('store_owner:' || v_user_id::text)::bigint);

  -- Validate optional wizard session ownership (new session never creates a storefront).
  if p_wizard_session_id is not null then
    if not exists (
      select 1
      from public.store_wizard_sessions ws
      where ws.id = p_wizard_session_id
        and ws.owner_id = v_user_id
        and (ws.project_id is null or ws.project_id = p_project_id)
    ) then
      raise exception 'Wizard session not found for this owner and project' using errcode = 'P0002';
    end if;
  end if;

  select count(*) into v_owner_store_count
  from public.stores s
  where s.owner_id = v_user_id;

  if v_owner_store_count > 1 then
    raise exception 'Multiple storefronts exist for this owner; manual resolution is required before saving a draft'
      using errcode = 'P0001';
  end if;

  if v_owner_store_count = 1 then
    select * into v_store
    from public.stores s
    where s.owner_id = v_user_id
    for update;

    if v_store.project_id is distinct from p_project_id then
      raise exception 'This owner already has a storefront for another project; one storefront per entrepreneur (BR-03) - edit the existing storefront instead'
        using errcode = 'P0001';
    end if;
  else
    -- No storefront yet: provision the owner's single storefront only for an
    -- eligible (confirmed/submitted) project.
    if v_project.status::text not in ('submitted', 'analyzing', 'completed', 'failed') then
      raise exception 'Storefront cannot be provisioned for a draft or preliminary project'
        using errcode = 'P0001';
    end if;

    v_store_name := left(
      coalesce(
        nullif(btrim(v_project.title), ''),
        initcap(coalesce(nullif(btrim(v_project.category), ''), 'Retail')) || ' Store'
      ),
      80
    );
    if char_length(v_store_name) < 2 then
      v_store_name := 'Retail Store';
    end if;

    v_slug_base := lower(coalesce(nullif(btrim(v_project.title), ''), coalesce(v_project.category, 'store')));
    v_slug_base := regexp_replace(v_slug_base, '[^a-z0-9]+', '-', 'g');
    v_slug_base := trim(both '-' from v_slug_base);
    v_slug_base := left(coalesce(nullif(v_slug_base, ''), 'store'), 20);
    if char_length(v_slug_base) < 3 then
      v_slug_base := 'store-' || left(replace(p_project_id::text, '-', ''), 8);
    end if;

    for v_slug_try in 0..9 loop
      v_slug := left(v_slug_base, 21)
        || '-' || left(replace(p_project_id::text, '-', ''), 6)
        || case when v_slug_try = 0 then '' else v_slug_try::text end;
      v_slug := rtrim(left(v_slug, 30), '-');
      if v_slug !~ '^[a-z0-9](?:[a-z0-9-]{1,28})[a-z0-9]$' then
        v_slug := 'store-' || left(replace(p_project_id::text, '-', ''), 8)
          || case when v_slug_try = 0 then '' else '-' || v_slug_try::text end;
      end if;

      begin
        insert into public.stores (
          owner_id, project_id, name, slug, status,
          theme_config, theme_config_version, currency, seo_config
        ) values (
          v_user_id, p_project_id, v_store_name, v_slug, 'draft',
          '{}'::jsonb, 0, 'PKR', '{}'::jsonb
        )
        returning * into v_store;
        v_store_created := true;
        exit;
      exception when unique_violation then
        select * into v_store
        from public.stores s
        where s.owner_id = v_user_id
          and s.project_id = p_project_id
        for update;
        if found then
          exit;
        end if;
        if exists (select 1 from public.stores s where s.owner_id = v_user_id) then
          raise exception 'This owner already has a storefront; one storefront per entrepreneur (BR-03)'
            using errcode = 'P0001';
        end if;
        if v_slug_try = 9 then
          raise exception 'Unable to allocate a unique storefront slug' using errcode = 'P0001';
        end if;
      end;
    end loop;

    if v_store.id is null then
      raise exception 'Unable to provision the storefront' using errcode = 'P0001';
    end if;
  end if;

  v_limit := public.store_draft_retention_limit();
  v_current_version := coalesce(v_store.theme_config_version, 0);
  -- Captured after the project/store/advisory locks are held so retention ordering
  -- follows the serialised save order.
  v_created_at := clock_timestamp();

  -- Optimistic concurrency: stale submissions cannot overwrite a newer valid draft.
  if p_expected_version is not null and p_expected_version <> v_current_version then
    raise exception 'DRAFT_VERSION_CONFLICT: expected version %, current version is %; reload the latest draft and retry',
      p_expected_version, v_current_version
      using errcode = 'P0001';
  end if;

  select coalesce(max(d.version_number), 0)
  into v_max_version
  from public.store_draft_versions d
  where d.store_id = v_store.id;

  v_next_version := greatest(v_current_version, v_max_version) + 1;
  v_version_label := left(
    coalesce(nullif(btrim(p_version_label), ''), 'v' || v_next_version),
    80
  );

  insert into public.store_draft_versions (
    store_id, wizard_session_id, project_id, manifest, manifest_version,
    compile_status, compile_errors, approval_ref, version_label, version_number,
    created_at
  ) values (
    v_store.id, p_wizard_session_id, p_project_id, p_manifest, v_manifest_version,
    'compiled', null, null, v_version_label, v_next_version, v_created_at
  )
  returning id into v_version_id;

  update public.stores
  set theme_config = p_manifest,
      theme_config_version = v_next_version,
      theme_updated_at = v_created_at
  where id = v_store.id;

  select count(*) into v_retained
  from public.store_draft_versions d
  where d.store_id = v_store.id;

  return jsonb_build_object(
    'success', true,
    'store_id', v_store.id,
    'store_created', v_store_created,
    'version_id', v_version_id,
    'version_number', v_next_version,
    'version_label', v_version_label,
    'manifest_version', v_manifest_version,
    'manifest_dialect', v_dialect,
    'theme_config_version', v_next_version,
    'retained_versions', v_retained,
    'retention_limit', v_limit,
    'saved_at', v_created_at
  );
end;
$$;

-- 9. Privileges: helper/trigger functions are not part of the public API; the save
--    RPC is available to authenticated users (and service_role), never anon/public.
revoke all on function public.store_draft_retention_limit() from public, anon, authenticated;
grant execute on function public.store_draft_retention_limit() to service_role;

revoke all on function public.store_theme_colors_valid(jsonb) from public, anon, authenticated;
grant execute on function public.store_theme_colors_valid(jsonb) to service_role;

revoke all on function public.store_theme_contrast_valid(jsonb) from public, anon, authenticated;
grant execute on function public.store_theme_contrast_valid(jsonb) to service_role;

revoke all on function public.store_draft_manifest_dialect(jsonb) from public, anon, authenticated;
grant execute on function public.store_draft_manifest_dialect(jsonb) to service_role;

revoke all on function public.prune_store_draft_versions() from public, anon, authenticated;
grant execute on function public.prune_store_draft_versions() to service_role;

revoke all on function public.save_store_draft_version(uuid, jsonb, text, text, uuid, integer) from public, anon;
grant execute on function public.save_store_draft_version(uuid, jsonb, text, text, uuid, integer) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';

-- Manual rollback (only if this additive migration must be reversed; no existing
-- storefront drafts or version rows are removed by the rollback itself):
--   drop trigger if exists trg_store_draft_versions_retention on public.store_draft_versions;
--   drop function if exists public.save_store_draft_version(uuid, jsonb, text, text, uuid, integer);
--   drop function if exists public.prune_store_draft_versions();
--   drop function if exists public.store_draft_manifest_dialect(jsonb);
--   drop function if exists public.store_theme_contrast_valid(jsonb);
--   drop function if exists public.store_theme_colors_valid(jsonb);
--   drop function if exists public.store_draft_retention_limit();
--   drop index if exists public.idx_store_draft_versions_retention;
--   -- Restore the previous append-only guard body from
--   -- 20261126160000_module7_theme_configurator.sql if the guard extension must be removed.

-- ============================================================================
-- SECTION 6: POST-MIGRATION VERIFICATION (READ-ONLY)
-- Quick inline checks; the full verification suite is:
--   supabase/manual/SUPABASE_POST_MIGRATION_VERIFICATION.sql
-- Run only after every approved section above has completed successfully.
-- ============================================================================

-- 6.1 Object presence summary (B1-B4 + storefront draft phase + review corrections).
select
  to_regclass('public.preliminary_assessments') is not null as b1_table,
  to_regclass('public.aggregation_snapshots') is not null as b3_table,
  to_regclass('public.feasibility_attempts') is not null as b4_table,
  to_regclass('public.project_feasibility_report_counters') is not null as b3_report_counter_table,
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_stores_owner_id_one_storefront') as b2_unique_index,
  exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_project_feasibility_runs_project_version') as b3_report_version_index,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'activate_aggregation_snapshot') as b3_rpc,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'fail_aggregation_snapshot') as b3_fail_rpc,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'create_feasibility_attempt') as b4_create_rpc,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'confirm_feasibility_attempt') as b4_confirm_rpc,
  exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'save_store_draft_version') as draft_save_rpc,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'aggregation_snapshots' and t.tgname = 'trg_aggregation_snapshots_lifecycle' and not t.tgisinternal) as b3_lifecycle_trigger,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'project_feasibility_runs' and t.tgname = 'trg_project_feasibility_runs_version' and not t.tgisinternal) as b3_report_version_trigger,
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relname = 'feasibility_attempts' and t.tgname = 'trg_feasibility_attempts_linkage' and not t.tgisinternal) as b4_linkage_trigger;
-- Expected: all true.

-- 6.2 One-storefront-per-owner uniqueness (expected 0 rows).
select owner_id, count(*) as storefront_count
from public.stores
group by owner_id
having count(*) > 1;

-- 6.3 Draft retention trigger + RLS flags (expected all true / 3).
select
  exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
          where c.relname = 'store_draft_versions' and t.tgname = 'trg_store_draft_versions_retention' and not t.tgisinternal) as retention_trigger,
  (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.store_draft_versions'::regclass) as draft_table_forced_rls,
  (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.stores'::regclass) as stores_forced_rls,
  public.store_draft_retention_limit() as retention_limit;
-- Expected: retention_trigger=true, forced_rls=true for both, retention_limit=3.

-- 6.4 RPC privileges (expected anon=false, authenticated=true for guarded RPCs).
select
  has_function_privilege('anon', 'public.save_store_draft_version(uuid, jsonb, text, text, uuid, integer)', 'execute') as draft_save_anon,
  has_function_privilege('authenticated', 'public.save_store_draft_version(uuid, jsonb, text, text, uuid, integer)', 'execute') as draft_save_authenticated,
  has_function_privilege('anon', 'public.create_feasibility_attempt(uuid, jsonb)', 'execute') as create_attempt_anon,
  has_function_privilege('anon', 'public.activate_aggregation_snapshot(uuid, integer)', 'execute') as activate_snapshot_anon,
  has_function_privilege('anon', 'public.fail_aggregation_snapshot(uuid, text)', 'execute') as fail_snapshot_anon,
  has_function_privilege('authenticated', 'public.fail_aggregation_snapshot(uuid, text)', 'execute') as fail_snapshot_authenticated,
  has_function_privilege('authenticated', 'public.enforce_aggregation_snapshot_lifecycle()', 'execute') as lifecycle_helper_authenticated,
  has_function_privilege('authenticated', 'public.assign_project_feasibility_report_version()', 'execute') as version_helper_authenticated,
  has_function_privilege('authenticated', 'public.enforce_attempt_project_linkage()', 'execute') as attempt_link_helper_authenticated;
-- Expected: draft_save_anon=false, draft_save_authenticated=true, fail_snapshot_anon=false,
--          fail_snapshot_authenticated=true, helper functions all false.

-- 6.5 Storefront draft inventory after migration (read-only).
select
  store_id,
  count(*) as version_rows,
  max(version_number) as max_version_number,
  max(created_at) as latest_created_at
from public.store_draft_versions
group by store_id;

-- ============================================================================
-- SECTION 7: RECOVERY / ROLLBACK GUIDANCE (COMMENTED; DO NOT RUN WITHOUT APPROVAL)
-- ============================================================================
-- Each source migration file ends with its own commented manual rollback notes.
-- Summary:
--   * Section 5 (storefront draft retention): drop trigger trg_store_draft_versions_retention,
--     drop save_store_draft_version / prune_store_draft_versions / validator helpers, drop
--     idx_store_draft_versions_retention and restore the previous append-only guard body
--     (20261126160000_module7_theme_configurator.sql). No stored drafts are deleted.
--   * Section 4 (B4): additive columns/tables/backfill, linkage triggers and RPCs; reverse only with
--     explicit approval (see rollback notes at the bottom of the Section 4 source block). Removing
--     the attempt linkage triggers/functions does not touch any production data.
--   * Section 3 (B3): additive table/columns plus snapshot lifecycle triggers/RPCs, report version
--     counter table, version trigger and unique index; reverse only with explicit approval (see
--     rollback notes at the bottom of the Section 3 source block). Renumbered legacy duplicate
--     report_version values are data changes made non-destructively and are not reverted automatically.
--   * Section 2 (B2): drop trigger trg_stores_provisioning_eligibility and index
--     uq_stores_owner_id_one_storefront only with explicit approval (this removes the
--     database-level one-storefront guarantee).
--   * Section 1 (B1): already applied on production; do not roll back enum/policies.
--
-- Recovery rule: if a section fails inside its transaction, nothing from that section
-- is persisted; fix the reported issue and re-run only that section. Never skip ahead.
-- ============================================================================

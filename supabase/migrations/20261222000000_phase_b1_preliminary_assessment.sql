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

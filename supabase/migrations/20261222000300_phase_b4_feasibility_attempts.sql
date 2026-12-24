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

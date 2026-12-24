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

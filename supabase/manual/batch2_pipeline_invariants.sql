-- ==============================================================================
-- Batch 2: Data-collection / processing / feasibility / ML pipeline invariants
-- Manual SQL-editor copy: supabase/manual/batch2_pipeline_invariants.sql
--
-- WHERE TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste this entire file -> Run.
--   This is the standalone version for the live database, which is behind several
--   checked-in migrations. It contains the SAME executable SQL as
--   supabase/migrations/20261127050000_batch2_pipeline_invariants.sql.
--
-- Forward-only and additive. This file is written to work on BOTH the current
-- repository schema and the deployed database, which is known to be behind several
-- checked-in migrations (no competitor_query_cache, no enriched rent_cache
-- columns, no store_lifecycle_events / advisory_action_states /
-- store_order_rate_limits, and no rent_cache.rent_min_pkr).
--
-- Rules honoured here:
--   * No table, row, policy, trigger or constraint is dropped.
--   * No project data is rewritten or deleted.
--   * Every uniqueness guard is conditional: if legacy rows already violate it,
--     a NOTICE is raised and the index is SKIPPED rather than failing or deleting.
--   * New columns have no backfill and no implied-provenance defaults, so no data
--     is fabricated for legacy rows.
--   * Every object is guarded so the file is safe to run repeatedly.
-- ==============================================================================

-- ==============================================================================
-- 1. Collection: worker/lease columns, atomic claim RPC, active-run guard
-- ==============================================================================

-- 1a. Add the worker lease columns only when information_schema says they are
--     absent. The application passes a text worker id (randomUUID), so the
--     worker column is text rather than uuid.
do $$
begin
  if to_regclass('public.project_collection_runs') is null then
    raise notice 'SKIP collection worker columns: public.project_collection_runs is absent';
    return;
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'project_collection_runs'
      and column_name = 'worker_id'
  ) then
    alter table public.project_collection_runs add column worker_id text;
    comment on column public.project_collection_runs.worker_id is
      'Opaque id of the worker that currently owns the lease on this collection run.';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'project_collection_runs'
      and column_name = 'lease_expires_at'
  ) then
    alter table public.project_collection_runs add column lease_expires_at timestamptz;
    comment on column public.project_collection_runs.lease_expires_at is
      'Lease expiry for the owning worker; a running run is genuinely stuck only after this time (or 5 minutes from started_at for legacy rows with no lease).';
  end if;
end
$$;

-- 1b. Atomic claim RPC.
--     Security definer with a pinned search_path. RLS/ownership is preserved:
--     the caller must satisfy public.can_access_project(p_project_id) before any
--     row is locked or updated, and the table's forced RLS policy is still
--     evaluated. FOR UPDATE SKIP LOCKED prevents two workers from taking the
--     same run. Only 'pending' runs or genuinely stuck 'running' runs
--     (lease expired, or legacy no-lease run older than 5 minutes) are eligible;
--     a live leased run is never stolen. Returns the claimed row (as a set, so
--     PostgREST yields an array that the orchestrator already understands).
create or replace function public.claim_collection_run(
  p_project_id uuid,
  p_worker_id text
)
returns setof public.project_collection_runs
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_run public.project_collection_runs;
begin
  if p_project_id is null
     or p_worker_id is null
     or btrim(p_worker_id) = '' then
    return;
  end if;

  -- Ownership gate. Returning no rows keeps the RPC non-enumerating; the
  -- orchestrator interprets an empty result as a claim conflict.
  if not public.can_access_project(p_project_id) then
    return;
  end if;

  select r.*
    into v_run
  from public.project_collection_runs r
  where r.project_id = p_project_id
    and (
      (
        r.status = 'pending'
        and (r.lease_expires_at is null or r.lease_expires_at <= now())
      )
      or (
        r.status = 'running'
        and coalesce(r.lease_expires_at, r.started_at + interval '5 minutes') < now()
      )
    )
  order by
    case when r.status = 'pending' then 0 else 1 end,
    r.started_at asc nulls last,
    r.created_at asc nulls last
  limit 1
  for update skip locked;

  if not found then
    return;
  end if;

  -- Re-check in the UPDATE so a concurrent lease extension cannot be lost.
  update public.project_collection_runs r
     set status = 'running',
         worker_id = p_worker_id,
         lease_expires_at = now() + interval '5 minutes',
         started_at = now(),
         providers_status = coalesce(r.providers_status, '{}'::jsonb)
   where r.id = v_run.id
     and (
       (
         r.status = 'pending'
         and (r.lease_expires_at is null or r.lease_expires_at <= now())
       )
       or (
         r.status = 'running'
         and coalesce(r.lease_expires_at, r.started_at + interval '5 minutes') < now()
       )
     )
  returning r.* into v_run;

  if found then
    return next v_run;
  end if;

  return;
end;
$$;

comment on function public.claim_collection_run(uuid, text) is
  'Atomically claims one pending or genuinely stuck (5-minute) collection run for a project the caller can access; never steals a live leased run.';

revoke all on function public.claim_collection_run(uuid, text) from public;
revoke all on function public.claim_collection_run(uuid, text) from anon;
grant execute on function public.claim_collection_run(uuid, text) to authenticated, service_role;

-- 1c. At most one active (pending/running) collection run per project.
--     SKIP CONDITION: if the live data already contains two or more active runs
--     for any project, the index is NOT created. A NOTICE is raised instead and
--     no row is failed, merged or deleted. After a manual deduplication the
--     file can simply be re-run to add the guard.
do $$
declare
  v_conflicting_projects bigint;
begin
  if to_regclass('public.project_collection_runs') is null then
    raise notice 'SKIP uq_collection_runs_active_project: table is absent';
    return;
  end if;

  if exists (
    select 1
    from pg_indexes
    where schemaname = 'public'
      and tablename = 'project_collection_runs'
      and indexname = 'uq_collection_runs_active_project'
  ) then
    return;
  end if;

  select count(*)
    into v_conflicting_projects
  from (
    select 1
    from public.project_collection_runs
    where status in ('pending', 'running')
    group by project_id
    having count(*) > 1
  ) d;

  if v_conflicting_projects > 0 then
    raise notice 'SKIP uq_collection_runs_active_project: % project(s) already have duplicate active collection runs; no rows were changed. Deduplicate manually, then re-run.', v_conflicting_projects;
  else
    create unique index uq_collection_runs_active_project
      on public.project_collection_runs (project_id)
      where status in ('pending', 'running');
  end if;
end
$$;

-- ==============================================================================
-- 2. Processing / features: supporting indexes and conditional uniqueness
-- ==============================================================================

-- 2a. Supporting indexes on project_id / run_id / status. Each is skipped with
--     a NOTICE when its table is absent on an older deployment.
do $$
declare
  v_spec record;
begin
  for v_spec in
    select *
    from (values
      ('idx_collection_runs_project_status', 'project_collection_runs', 'project_id, status, created_at desc', null::text),
      ('idx_processing_runs_project_status', 'project_processing_runs', 'project_id, status, created_at desc', null::text),
      ('idx_processing_runs_collection_status', 'project_processing_runs', 'collection_run_id, status', 'collection_run_id is not null'),
      ('idx_features_project_run', 'project_features', 'project_id, processing_run_id', null::text),
      ('idx_feasibility_runs_processing_status', 'project_feasibility_runs', 'processing_run_id, status', null::text),
      ('idx_feasibility_runs_status', 'project_feasibility_runs', 'status, created_at desc', null::text),
      ('idx_ml_training_jobs_status', 'ml_training_jobs', 'status, created_at desc', null::text)
    ) as x(index_name, table_name, columns_sql, predicate_sql)
  loop
    if to_regclass('public.' || v_spec.table_name) is null then
      raise notice 'SKIP index %: public.% is absent', v_spec.index_name, v_spec.table_name;
      continue;
    end if;

    execute format(
      'create index if not exists %I on public.%I (%s)%s',
      v_spec.index_name,
      v_spec.table_name,
      v_spec.columns_sql,
      case when v_spec.predicate_sql is null then '' else ' where ' || v_spec.predicate_sql end
    );
  end loop;
end
$$;

-- 2b. At most one completed/partial processing run per collection run.
--     SKIP CONDITION: any collection_run_id already having more than one
--     completed or partial processing run disables this guard with a NOTICE.
--     Historical failed/pending runs and all project records remain untouched.
do $$
declare
  v_conflicting_runs bigint;
begin
  if to_regclass('public.project_processing_runs') is null then
    raise notice 'SKIP uq_processing_runs_collection_completed: table is absent';
    return;
  end if;

  if exists (
    select 1
    from pg_indexes
    where schemaname = 'public'
      and tablename = 'project_processing_runs'
      and indexname = 'uq_processing_runs_collection_completed'
  ) then
    return;
  end if;

  select count(*)
    into v_conflicting_runs
  from (
    select 1
    from public.project_processing_runs
    where status in ('completed', 'partial')
      and collection_run_id is not null
    group by collection_run_id
    having count(*) > 1
  ) d;

  if v_conflicting_runs > 0 then
    raise notice 'SKIP uq_processing_runs_collection_completed: % collection run(s) already have multiple completed/partial processing runs; no rows were changed.', v_conflicting_runs;
  else
    create unique index uq_processing_runs_collection_completed
      on public.project_processing_runs (collection_run_id)
      where status in ('completed', 'partial') and collection_run_id is not null;
  end if;
end
$$;

-- 2c. One feature row/set per processing run. The application reads features
--     with .single() by processing_run_id, so multiple rows would be ambiguous.
--     SKIP CONDITION: any processing_run_id with more than one feature row
--     disables this guard with a NOTICE; no feature row is deleted.
do $$
declare
  v_conflicting_runs bigint;
begin
  if to_regclass('public.project_features') is null then
    raise notice 'SKIP uq_features_processing_run: table is absent';
    return;
  end if;

  if exists (
    select 1
    from pg_indexes
    where schemaname = 'public'
      and tablename = 'project_features'
      and indexname = 'uq_features_processing_run'
  ) then
    return;
  end if;

  select count(*)
    into v_conflicting_runs
  from (
    select 1
    from public.project_features
    where processing_run_id is not null
    group by processing_run_id
    having count(*) > 1
  ) d;

  if v_conflicting_runs > 0 then
    raise notice 'SKIP uq_features_processing_run: % processing run(s) already have multiple feature rows; no rows were changed.', v_conflicting_runs;
  else
    create unique index uq_features_processing_run
      on public.project_features (processing_run_id)
      where processing_run_id is not null;
  end if;
end
$$;

-- ==============================================================================
-- 3. Feasibility: one completed run per processing run
-- ==============================================================================

-- SKIP CONDITION: any processing_run_id already having more than one completed
-- feasibility run disables this guard with a NOTICE. Failed/pending runs and
-- every existing row are preserved.
do $$
declare
  v_conflicting_runs bigint;
begin
  if to_regclass('public.project_feasibility_runs') is null then
    raise notice 'SKIP uq_feasibility_runs_processing_completed: table is absent';
    return;
  end if;

  if exists (
    select 1
    from pg_indexes
    where schemaname = 'public'
      and tablename = 'project_feasibility_runs'
      and indexname = 'uq_feasibility_runs_processing_completed'
  ) then
    return;
  end if;

  select count(*)
    into v_conflicting_runs
  from (
    select 1
    from public.project_feasibility_runs
    where status = 'completed'
    group by processing_run_id
    having count(*) > 1
  ) d;

  if v_conflicting_runs > 0 then
    raise notice 'SKIP uq_feasibility_runs_processing_completed: % processing run(s) already have multiple completed feasibility runs; no rows were changed.', v_conflicting_runs;
  else
    create unique index uq_feasibility_runs_processing_completed
      on public.project_feasibility_runs (processing_run_id)
      where status = 'completed';
  end if;
end
$$;

-- ==============================================================================
-- 4. ML registry / jobs: natural key and status documentation
-- ==============================================================================

-- Natural key of the registry is (name, version). Inspect information_schema
-- and pg_constraint first. SKIP CONDITION: if either column is absent, if an
-- equivalent unique constraint already exists, or if duplicate (name, version)
-- pairs already exist, nothing is changed and a NOTICE is raised.
do $$
declare
  v_key_cols smallint[];
  v_conflicting_keys bigint;
begin
  if to_regclass('public.model_registry') is null then
    raise notice 'SKIP uq_model_registry_natural_key: table is absent';
    return;
  end if;

  if (
    select count(*)
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'model_registry'
      and column_name in ('name', 'version')
  ) < 2 then
    raise notice 'SKIP uq_model_registry_natural_key: name/version column is absent';
    return;
  end if;

  select array[
    (select a.attnum from pg_attribute a
      where a.attrelid = 'public.model_registry'::regclass
        and a.attname = 'name' and not a.attisdropped),
    (select a.attnum from pg_attribute a
      where a.attrelid = 'public.model_registry'::regclass
        and a.attname = 'version' and not a.attisdropped)
  ]::smallint[] into v_key_cols;

  if exists (
    select 1
    from pg_constraint
    where conrelid = 'public.model_registry'::regclass
      and contype = 'u'
      and conkey = v_key_cols
  ) then
    raise notice 'SKIP uq_model_registry_natural_key: an equivalent unique(name, version) constraint already exists';
    return;
  end if;

  select count(*)
    into v_conflicting_keys
  from (
    select 1
    from public.model_registry
    where name is not null and version is not null
    group by name, version
    having count(*) > 1
  ) d;

  if v_conflicting_keys > 0 then
    raise notice 'SKIP uq_model_registry_natural_key: % duplicate (name, version) key(s) already exist; no rows were changed.', v_conflicting_keys;
  else
    create unique index uq_model_registry_natural_key
      on public.model_registry (name, version);
  end if;
end
$$;

-- Do not drop or replace the existing status CHECK. Document the authoritative
-- stored values and the application mapping so 'queued' is never written to the
-- database directly.
do $$
begin
  if to_regclass('public.ml_training_jobs') is null then
    raise notice 'SKIP ml_training_jobs status documentation: table is absent';
    return;
  end if;

  execute $ddl$
    comment on column public.ml_training_jobs.status is
      'Database values (existing CHECK, never dropped): pending, running, completed, failed, cancelled. Application-level ''queued'' is persisted as pending; do not write ''queued'' directly.'
  $ddl$;
end
$$;

-- ==============================================================================
-- 5. Cache/rent: competitor cache table and enriched rent_cache columns
-- ==============================================================================

-- 5a. Seven-day competitor cache. IF NOT EXISTS keeps already-deployed copies
--     untouched. No rows are seeded.
create table if not exists public.competitor_query_cache (
  id              uuid primary key default gen_random_uuid(),
  cache_key       text not null unique,
  category        text not null,
  lat_rounded     numeric(8,3) not null,
  lng_rounded     numeric(8,3) not null,
  radius_km       numeric(5,2) not null,
  provider        text not null default 'overpass_osm',
  query_version   text not null default 'v1',
  item_count      integer not null default 0,
  payload         jsonb not null default '[]'::jsonb,
  provenance      text not null default 'external_api'
                    check (provenance in ('external_api', 'synthetic_demo', 'licensed_dataset', 'manual_estimate')),
  attribution     text not null default '© OpenStreetMap contributors',
  retrieved_at    timestamptz not null default now(),
  expires_at      timestamptz not null,
  created_at      timestamptz not null default now()
);

create index if not exists idx_competitor_query_cache_expires
  on public.competitor_query_cache (expires_at);

create index if not exists idx_competitor_query_cache_lookup
  on public.competitor_query_cache (category, lat_rounded, lng_rounded, radius_km);

alter table public.competitor_query_cache enable row level security;
alter table public.competitor_query_cache force row level security;

-- Shared cache entries contain no PII; writes remain service-role only.
-- Create the read policy only when absent so an existing policy is preserved.
do $$
begin
  if not exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'competitor_query_cache'
      and policyname = 'competitor_cache_read_auth'
  ) then
    create policy competitor_cache_read_auth on public.competitor_query_cache
      for select
      to authenticated
      using (true);
  end if;
end
$$;

-- 5b. Enriched rent_cache columns required by RENT_MAP_SELECT and RentCacheRow.
--     information_schema guard means no failure when a newer deployment already
--     has them. New columns are nullable with NO DEFAULT and NO BACKFILL:
--     legacy rows stay honest about their unknown provenance/confidence.
do $$
declare
  v_col record;
begin
  if to_regclass('public.rent_cache') is null then
    raise notice 'SKIP rent_cache enrichment: public.rent_cache is absent';
    return;
  end if;

  for v_col in
    select *
    from (values
      ('rent_min_pkr', 'numeric(12,2)', 'Minimum observed PKR per square foot; null when the source reported no range.'),
      ('rent_max_pkr', 'numeric(12,2)', 'Maximum observed PKR per square foot; null when the source reported no range.'),
      ('rent_avg_pkr', 'numeric(12,2)', 'Average PKR per square foot used by analysis; null means use rent_per_sqft_pkr.'),
      ('district', 'text', 'District of the cached area estimate; null when the source did not provide one.'),
      ('province', 'text', 'Canonical province of the cached area estimate; null when unverified.'),
      ('lat', 'double precision', 'Centroid latitude of the cached area; null when no coordinate was sourced.'),
      ('lng', 'double precision', 'Centroid longitude of the cached area; null when no coordinate was sourced.'),
      ('recorded_at', 'timestamptz', 'Time a curated/manual estimate was recorded; distinct from scraped_at.'),
      ('confidence', 'text check (confidence in (''high'', ''medium'', ''low'', ''none''))', 'Confidence grade of the cached estimate; null means ungraded.'),
      ('provenance', 'text check (provenance in (''external_api'', ''synthetic_demo'', ''licensed_dataset'', ''manual_estimate''))', 'Provenance of the cached estimate; null means unknown, and analysis treats unknown as manual_estimate.'),
      ('notes', 'text', 'Source notes and caveats for the cached estimate.'),
      ('currency', 'text', 'Currency of the rent values; PKR for Pakistan-scoped estimates, null when unknown.')
    ) as x(column_name, column_type, column_comment)
  loop
    if not exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'rent_cache'
        and column_name = v_col.column_name
    ) then
      execute format(
        'alter table public.rent_cache add column %I %s',
        v_col.column_name,
        v_col.column_type
      );
      execute format(
        'comment on column public.rent_cache.%I is %L',
        v_col.column_name,
        v_col.column_comment
      );
    end if;
  end loop;
end
$$;

-- 5c. Indexes for the province/city/district scoped rent-cache queries in
--     src/lib/visualization/rent-cache-query.ts. The exact-column indexes serve
--     PostgREST .eq()/order(); lower() indexes mirror earlier repo migrations.
do $$
declare
  v_spec record;
begin
  if to_regclass('public.rent_cache') is null then
    raise notice 'SKIP rent_cache scoped indexes: table is absent';
    return;
  end if;

  for v_spec in
    select *
    from (values
      ('idx_rent_cache_city_area', 'lower(city), lower(area)', null::text),
      ('idx_rent_cache_district', 'lower(coalesce(district, city))', null::text),
      ('idx_rent_cache_coords', 'lat, lng', 'lat is not null and lng is not null'),
      ('idx_rent_cache_lookup_city_area', 'city, area', null::text),
      ('idx_rent_cache_lookup_district_city', 'district, city, area', 'district is not null'),
      ('idx_rent_cache_lookup_province_city_area', 'province, city, area', null::text),
      ('idx_rent_cache_lookup_province_district_city', 'province, district, city, area', 'district is not null')
    ) as x(index_name, columns_sql, predicate_sql)
  loop
    execute format(
      'create index if not exists %I on public.rent_cache (%s)%s',
      v_spec.index_name,
      v_spec.columns_sql,
      case when v_spec.predicate_sql is null then '' else ' where ' || v_spec.predicate_sql end
    );
  end loop;
end
$$;

-- Make all new columns, the RPC and the cache table visible to PostgREST now.
notify pgrst, 'reload schema';

-- ==============================================================================
-- Phase B2 — READ-ONLY storefront ownership audit (non-destructive)
--
-- Purpose: inspect existing public.stores records BEFORE applying the
-- owner-level uniqueness migration (20261222000100_phase_b2_one_storefront_per_owner.sql).
--
-- SAFETY: every statement below is a SELECT. No INSERT/UPDATE/DELETE/MERGE is
-- performed. Do not edit rows to force the unique index; resolve duplicates
-- manually and with approval after reviewing this report.
-- ==============================================================================

-- 1. Overall inventory.
select
  count(*) as total_stores,
  count(distinct owner_id) as distinct_owners,
  count(*) filter (where project_id is null) as stores_without_project,
  count(*) filter (where status = 'published') as published_stores
from public.stores;

-- 2. Duplicate owners (these block the owner-level unique index).
select
  s.owner_id,
  count(*) as store_count,
  jsonb_agg(
    jsonb_build_object(
      'store_id', s.id,
      'slug', s.slug,
      'name', s.name,
      'status', s.status,
      'project_id', s.project_id,
      'created_at', s.created_at
    )
    order by s.created_at nulls last, s.id
  ) as stores
from public.stores s
group by s.owner_id
having count(*) > 1
order by store_count desc, s.owner_id;

-- 3. Orphaned stores with no linked feasibility project.
select
  s.id as store_id,
  s.owner_id,
  s.slug,
  s.name,
  s.status,
  s.created_at
from public.stores s
where s.project_id is null
order by s.created_at nulls last, s.id;

-- 4. Project relationships: stores linked to a project owned by another user.
select
  s.id as store_id,
  s.owner_id as store_owner_id,
  s.project_id,
  p.owner_id as project_owner_id,
  p.status as project_status
from public.stores s
left join public.projects p on p.id = s.project_id
where s.project_id is not null
  and (p.id is null or p.owner_id <> s.owner_id)
order by s.id;

-- 5. Projects referenced by more than one store (should already be impossible
--    because of uq_stores_project_id_task9; reported for completeness).
select
  s.project_id,
  count(*) as store_count,
  jsonb_agg(s.id order by s.created_at nulls last, s.id) as store_ids
from public.stores s
where s.project_id is not null
group by s.project_id
having count(*) > 1;

-- 6. Stores linked to draft/preliminary projects (pre-existing records can be
--    kept, but no NEW storefront may be provisioned for these statuses).
select
  s.id as store_id,
  s.owner_id,
  s.project_id,
  p.status as project_status,
  s.slug,
  s.status as store_status
from public.stores s
join public.projects p on p.id = s.project_id
where p.status::text in ('draft', 'preliminary_ready')
order by s.created_at nulls last, s.id;

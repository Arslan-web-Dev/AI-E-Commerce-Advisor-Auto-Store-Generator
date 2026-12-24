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

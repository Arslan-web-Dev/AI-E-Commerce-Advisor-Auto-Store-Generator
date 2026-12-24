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

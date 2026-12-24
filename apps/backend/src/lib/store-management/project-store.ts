/**
 * One independent storefront per entrepreneur (BR-03) and one project ↔ store
 * resolution keyed by project_id, never by owner_id alone.
 *
 * Enforcement layers:
 *   1. Server-side resolution in this module (clear 409 conflicts, no auto-select
 *      or auto-merge of duplicate legacy stores).
 *   2. Database-level atomic uniqueness: `uq_stores_owner_id_one_storefront`
 *      (plus `uq_stores_project_id_task9` for project linkage).
 *   3. Database guard trigger preventing storefront provisioning for draft /
 *      preliminary_ready feasibility projects.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { isValidStoreSlug } from './tenant';

export interface ProjectStoreResolution {
  ok: boolean;
  status: 200 | 201 | 401 | 403 | 404 | 409 | 500;
  store?: Record<string, unknown>;
  is_new?: boolean;
  error?: string;
  existing_store_id?: string;
  existing_store_slug?: string;
}

interface ProjectRow {
  id: string;
  owner_id: string;
  title?: string | null;
  category?: string | null;
  status?: string | null;
}

interface OwnerStoreRow {
  id?: string;
  owner_id?: string;
  project_id?: string | null;
  name?: string | null;
  slug?: string | null;
  status?: string | null;
}

/** Project statuses that may receive a new storefront (post-confirmation). */
export const STORE_PROVISIONING_ALLOWED_PROJECT_STATUSES = [
  'submitted',
  'analyzing',
  'completed',
  'failed',
] as const;

/** Draft and preliminary projects must never provision a storefront. */
export const STORE_PROVISIONING_BLOCKED_PROJECT_STATUSES = [
  'draft',
  'preliminary_ready',
] as const;

export function isProjectStatusEligibleForStoreProvisioning(
  status: string | null | undefined,
): boolean {
  return (
    typeof status === 'string' &&
    (STORE_PROVISIONING_ALLOWED_PROJECT_STATUSES as readonly string[]).includes(status)
  );
}

function slugCandidates(projectId: string, title?: string | null): string[] {
  const base = `store-${projectId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toLowerCase() || 'shop'}`;
  const names = [base];
  const fromTitle = (title ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  if (isValidStoreSlug(fromTitle)) names.unshift(fromTitle);
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    names.push(`${base.slice(0, 24)}-${attempt}`);
  }
  return [...new Set(names)].filter(isValidStoreSlug);
}

async function listOwnerStores(
  supabase: SupabaseClient,
  ownerId: string,
): Promise<{ rows: OwnerStoreRow[]; error?: string }> {
  const { data, error } = await supabase
    .from('stores')
    .select('id, owner_id, project_id, name, slug, status')
    .eq('owner_id', ownerId)
    .limit(2);
  if (error) return { rows: [], error: error.message };
  return { rows: Array.isArray(data) ? (data as unknown as OwnerStoreRow[]) : [] };
}

function ownerStoreConflict(rows: OwnerStoreRow[]): ProjectStoreResolution {
  if (rows.length > 1) {
    return {
      ok: false,
      status: 409,
      error:
        'Multiple storefronts already exist for this owner. Manual resolution is required; ' +
        'no existing storefront was automatically selected, merged or modified.',
    };
  }
  const existing = rows[0];
  return {
    ok: false,
    status: 409,
    error:
      'You already own a storefront. Only one independent storefront per entrepreneur is allowed; ' +
      'edit your existing storefront instead of creating a second one.',
    existing_store_id: existing?.id ? String(existing.id) : undefined,
    existing_store_slug: existing?.slug ? String(existing.slug) : undefined,
  };
}

/**
 * Resolve the single storefront for a project.
 *
 * - Existing storefront linked to this project is reused (is_new: false).
 * - Existing storefront for the same owner on another project is rejected with
 *   409 (never auto-selected, reassigned or duplicated).
 * - Duplicate legacy storefronts for the same owner are rejected with 409 until
 *   manually resolved (no automatic selection).
 * - Provisioning is refused (409) unless the project is confirmed/submitted.
 * - Concurrent provisioning is made safe by the DB unique indexes; on a unique
 *   violation the winner is resolved and reused, otherwise a conflict is returned.
 */
export async function resolveProjectStore(
  supabase: SupabaseClient,
  projectId: string,
  actorId: string,
  isAdmin: boolean,
): Promise<ProjectStoreResolution> {
  const { data: project, error: projectError } = await supabase
    .from('projects')
    .select('id, owner_id, title, category, status')
    .eq('id', projectId)
    .maybeSingle();

  if (projectError || !project) return { ok: false, status: 404, error: 'Project not found' };
  const row = project as unknown as ProjectRow;
  if (row.owner_id !== actorId && !isAdmin) {
    return { ok: false, status: 403, error: 'Forbidden: You do not own this project' };
  }

  const { data: existing, error: lookupError } = await supabase
    .from('stores')
    .select('*')
    .eq('project_id', projectId)
    .eq('owner_id', row.owner_id)
    .limit(1)
    .maybeSingle();

  if (lookupError) return { ok: false, status: 500, error: lookupError.message };
  if (existing) {
    return { ok: true, status: 200, store: existing as Record<string, unknown>, is_new: false };
  }

  // Never auto-select among legacy duplicates, and never create a second store.
  const ownerStores = await listOwnerStores(supabase, row.owner_id);
  if (ownerStores.error) {
    return { ok: false, status: 500, error: ownerStores.error };
  }
  if (ownerStores.rows.length > 0) {
    return ownerStoreConflict(ownerStores.rows);
  }

  // Draft / preliminary projects cannot provision storefronts.
  if (!isProjectStatusEligibleForStoreProvisioning(row.status)) {
    return {
      ok: false,
      status: 409,
      error:
        'Storefront cannot be provisioned until the project has been confirmed and submitted ' +
        'for feasibility analysis. Draft and preliminary projects are not eligible.',
    };
  }

  let lastError: string | null = null;
  let lastCode: string | null = null;
  for (const slug of slugCandidates(projectId, row.title)) {
    const { data, error } = await supabase
      .from('stores')
      .insert({
        owner_id: row.owner_id,
        project_id: projectId,
        name: row.title?.trim() || `${row.category || 'Retail'} Store`,
        slug,
        status: 'draft',
        currency: 'PKR',
        theme_config: {},
        theme_config_version: 0,
        seo_config: {},
      })
      .select('*')
      .single();

    if (!error && data) {
      return { ok: true, status: 201, store: data as Record<string, unknown>, is_new: true };
    }

    lastError = error?.message ?? 'Unknown store provisioning error.';
    lastCode = (error as { code?: string } | null)?.code ?? null;

    if (lastCode === '23505') {
      // Unique violation: either the same project store won a race (reuse it),
      // or the owner already has a storefront (clear 409 conflict), or the slug
      // collided (try the next slug candidate).
      const { data: racedProjectStore } = await supabase
        .from('stores')
        .select('*')
        .eq('project_id', projectId)
        .eq('owner_id', row.owner_id)
        .limit(1)
        .maybeSingle();
      if (racedProjectStore) {
        return {
          ok: true,
          status: 200,
          store: racedProjectStore as Record<string, unknown>,
          is_new: false,
        };
      }

      const racedOwnerStores = await listOwnerStores(supabase, row.owner_id);
      if (racedOwnerStores.error) {
        return { ok: false, status: 500, error: racedOwnerStores.error };
      }
      if (racedOwnerStores.rows.length > 0) {
        return ownerStoreConflict(racedOwnerStores.rows);
      }
      continue;
    }
    break;
  }

  return {
    ok: false,
    status: lastCode === '23505' ? 409 : 500,
    error: lastError ?? 'Unable to provision store.',
  };
}

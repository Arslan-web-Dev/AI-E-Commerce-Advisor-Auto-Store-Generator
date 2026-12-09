/**
 * Shared project authorization policy for server routes.
 *
 * Identity and role always come from the trusted Supabase session and the
 * profiles table. Client-supplied owner/role fields are never accepted. RLS
 * remains the second line of defence; this explicit check keeps behaviour
 * consistent and produces non-disclosing 401/403/404 responses.
 */

import { hasProjectAccess } from '@/lib/visualization/access';

export type ProjectAuthorizationStatus = 200 | 400 | 401 | 403 | 404 | 500;

export interface ProjectAuthorizationResult {
  authorized: boolean;
  status: ProjectAuthorizationStatus;
  error?: string;
  project?: { id: string; owner_id: string | null };
  isAdmin?: boolean;
}

interface ProjectAuthorizationRow {
  data: Record<string, unknown> | null;
  error: { message: string } | null;
}

interface ProjectAuthorizationQuery {
  eq(column: string, value: unknown): ProjectAuthorizationQuery;
  maybeSingle(): Promise<ProjectAuthorizationRow>;
}

/** Structural client contract so the real policy can be tested with a mock. */
export interface ProjectAuthorizationClient {
  from(table: string): {
    select(columns: string): ProjectAuthorizationQuery;
  };
}

const PROJECT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
export const ACTION_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}$/;

export function isValidProjectId(value: unknown): value is string {
  return typeof value === 'string' && PROJECT_ID_PATTERN.test(value);
}

export function isValidActionId(value: unknown): value is string {
  return typeof value === 'string' && ACTION_ID_PATTERN.test(value);
}

export async function authorizeProjectRequest(
  client: ProjectAuthorizationClient,
  projectId: string,
  userId: string | null | undefined
): Promise<ProjectAuthorizationResult> {
  if (!userId) {
    return { authorized: false, status: 401, error: 'Unauthorized' };
  }
  if (!isValidProjectId(projectId)) {
    return { authorized: false, status: 400, error: 'Invalid project identifier.' };
  }

  const projectResult = await client
    .from('projects')
    .select('id, owner_id')
    .eq('id', projectId)
    .maybeSingle();
  if (projectResult.error) {
    return { authorized: false, status: 500, error: 'Project access could not be verified.' };
  }
  if (!projectResult.data) {
    return { authorized: false, status: 404, error: 'Project not found.' };
  }

  const project = {
    id: String(projectResult.data.id),
    owner_id:
      typeof projectResult.data.owner_id === 'string' ? projectResult.data.owner_id : null,
  };

  const profileResult = await client
    .from('profiles')
    .select('role')
    .eq('id', userId)
    .maybeSingle();
  if (profileResult.error) {
    return { authorized: false, status: 500, error: 'Project access could not be verified.' };
  }
  const role = typeof profileResult.data?.role === 'string' ? profileResult.data.role : null;

  if (!hasProjectAccess({ userId, ownerId: project.owner_id, role })) {
    return { authorized: false, status: 403, error: 'Access denied.' };
  }

  return { authorized: true, status: 200, project, isAdmin: role === 'admin' };
}

/** Verify an action id exists in the report selected for the requested project. */
export function actionBelongsToMetadata(metadata: unknown, actionId: string): boolean {
  if (!metadata || typeof metadata !== 'object') return false;
  const matrix = (metadata as Record<string, unknown>).action_matrix;
  if (!Array.isArray(matrix)) return false;
  return matrix.some((item) => {
    if (!item || typeof item !== 'object') return false;
    return (item as Record<string, unknown>).id === actionId;
  });
}

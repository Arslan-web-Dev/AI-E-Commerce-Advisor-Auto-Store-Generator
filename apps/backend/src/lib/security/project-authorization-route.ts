/** Route-level adapter for the shared project authorization policy. */

import { NextResponse } from 'next/server';
import {
  authorizeProjectRequest,
  type ProjectAuthorizationClient,
  type ProjectAuthorizationResult,
} from './project-authorization';

export interface ProjectAuthorizationGate {
  result: ProjectAuthorizationResult;
  response: NextResponse | null;
}

export async function requireProjectAccess(
  supabase: unknown,
  projectId: string,
  userId: string
): Promise<ProjectAuthorizationGate> {
  const result = await authorizeProjectRequest(
    supabase as ProjectAuthorizationClient,
    projectId,
    userId
  );
  if (result.authorized) return { result, response: null };

  return {
    result,
    response: NextResponse.json(
      { error: result.error ?? 'Access denied.' },
      { status: result.status }
    ),
  };
}

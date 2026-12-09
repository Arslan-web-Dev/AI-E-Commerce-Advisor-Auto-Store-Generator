/**
 * Task 8 — OAuth redirect safety and shared project authorization.
 *
 * Run with: node --test tests/task8-oauth-project-authorization.test.mjs
 *
 * Behavioral checks import the real TypeScript helpers through the project's
 * ts-loader. Static checks are supplementary wiring checks only.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import './helpers/ts-loader.mjs';

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const BASE = 'https://app.example.com';
const FALLBACK = '/account/security';

const {
  resolveSafeRedirect,
  SAFE_REDIRECT_FALLBACK,
} = await import('../apps/backend/src/lib/security/safe-redirect.ts');
const {
  actionBelongsToMetadata,
  authorizeProjectRequest,
  isValidActionId,
  isValidProjectId,
} = await import('../apps/backend/src/lib/security/project-authorization.ts');

console.log('\n================ TASK 8 OAUTH / PROJECT AUTHZ ================');

// ---------------------------------------------------------------------------
console.log('\n[1] OAuth redirect policy...');

assert.equal(SAFE_REDIRECT_FALLBACK, FALLBACK);
assert.equal(
  resolveSafeRedirect('/projects/project-1/advisory?tab=1#top', BASE),
  '/projects/project-1/advisory?tab=1#top'
);
assert.equal(resolveSafeRedirect('/account/security', BASE), '/account/security');
assert.equal(resolveSafeRedirect('/wizard/project-1', BASE), '/wizard/project-1');

for (const raw of [
  'https://evil.example/path',
  'http://evil.example',
  '//evil.example/path',
  '/\\evil.example',
  '\\evil.example',
  '%2f%2fevil.example',
  '%2F%2Fevil.example',
  '%252f%252fevil.example',
  'https%3A%2F%2Fevil.example',
  'javascript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  '/foo%0d%0aLocation:%20https://evil.example',
  '/projects%5c..%5cevil.example',
]) {
  assert.equal(resolveSafeRedirect(raw, BASE), FALLBACK, `must reject: ${raw}`);
}

for (const raw of [null, undefined, '', '   ', '%ZZ', '\u0000/projects']) {
  assert.equal(resolveSafeRedirect(raw, BASE), FALLBACK, `must fall back: ${String(raw)}`);
}

assert.equal(
  resolveSafeRedirect('%2Fprojects%2Fproject-1', BASE),
  '/projects/project-1',
  'encoded internal path must normalize to an internal path'
);

// ---------------------------------------------------------------------------
console.log('\n[2] Shared project authorization policy...');

function createAuthClient({ projects = [], profiles = [], projectError = null, profileError = null } = {}) {
  return {
    from(table) {
      const rows = table === 'projects' ? projects : profiles;
      const forcedError = table === 'projects' ? projectError : profileError;
      const equal = [];
      const builder = {
        eq(column, value) {
          equal.push([column, value]);
          return builder;
        },
        async maybeSingle() {
          if (forcedError) return { data: null, error: { message: forcedError } };
          const row = rows.find((candidate) =>
            equal.every(([column, value]) => candidate[column] === value)
          );
          return { data: row ?? null, error: null };
        },
      };
      return {
        select() {
          return builder;
        },
      };
    },
  };
}

const ownedProject = { id: 'project-1', owner_id: 'owner-1' };

const ownerGate = await authorizeProjectRequest(
  createAuthClient({ projects: [ownedProject], profiles: [{ id: 'owner-1', role: 'user' }] }),
  'project-1',
  'owner-1'
);
assert.equal(ownerGate.authorized, true);
assert.equal(ownerGate.status, 200);
assert.equal(ownerGate.project.owner_id, 'owner-1');

const adminGate = await authorizeProjectRequest(
  createAuthClient({ projects: [ownedProject], profiles: [{ id: 'admin-1', role: 'admin' }] }),
  'project-1',
  'admin-1'
);
assert.equal(adminGate.authorized, true);
assert.equal(adminGate.isAdmin, true);

const strangerGate = await authorizeProjectRequest(
  createAuthClient({ projects: [ownedProject], profiles: [{ id: 'stranger', role: 'user' }] }),
  'project-1',
  'stranger'
);
assert.equal(strangerGate.authorized, false);
assert.equal(strangerGate.status, 403);
assert.equal(strangerGate.error, 'Access denied.');

const anonymousGate = await authorizeProjectRequest(
  createAuthClient({ projects: [ownedProject] }),
  'project-1',
  null
);
assert.equal(anonymousGate.authorized, false);
assert.equal(anonymousGate.status, 401);

const missingProjectGate = await authorizeProjectRequest(
  createAuthClient({ projects: [], profiles: [{ id: 'owner-1', role: 'user' }] }),
  'project-1',
  'owner-1'
);
assert.equal(missingProjectGate.authorized, false);
assert.equal(missingProjectGate.status, 404);

const malformedProjectGate = await authorizeProjectRequest(
  createAuthClient({ projects: [ownedProject] }),
  '../other-project?id=1',
  'owner-1'
);
assert.equal(malformedProjectGate.authorized, false);
assert.equal(malformedProjectGate.status, 400);

const brokenGate = await authorizeProjectRequest(
  createAuthClient({ projectError: 'permission denied for table projects' }),
  'project-1',
  'owner-1'
);
assert.equal(brokenGate.authorized, false);
assert.equal(brokenGate.status, 500);
assert.ok(!brokenGate.error.includes('permission denied'), 'backend detail must not be disclosed');

assert.equal(isValidProjectId('project-1'), true);
assert.equal(isValidProjectId('../../secret'), false);
assert.equal(isValidActionId('reduce-rent-2'), true);
assert.equal(isValidActionId('../admin'), false);
assert.equal(isValidActionId('UPPER_CASE'), false);

const projectAMetadata = {
  action_matrix: [
    { id: 'a-1', title: 'Project A action' },
    { id: 'a-shared', title: 'Shared title' },
  ],
};
assert.equal(actionBelongsToMetadata(projectAMetadata, 'a-1'), true);
assert.equal(actionBelongsToMetadata(projectAMetadata, 'b-1'), false, 'cross-project action must be rejected');
assert.equal(actionBelongsToMetadata(null, 'a-1'), false);
assert.equal(actionBelongsToMetadata({}, 'a-1'), false);

// ---------------------------------------------------------------------------
console.log('\n[3] Route wiring (supplementary static checks)...');

assert.ok(read('apps/frontend/src/app/auth/callback/route.ts').includes('resolveSafeRedirect('));
for (const route of [
  'apps/backend/src/app/api/projects/[id]/advisory/route.ts',
  'apps/backend/src/app/api/projects/[id]/advisory/simulation/route.ts',
  'apps/backend/src/app/api/projects/[id]/advisory/actions/[actionId]/route.ts',
  'apps/backend/src/app/api/projects/[id]/feasibility/route.ts',
]) {
  const source = read(route);
  assert.ok(source.includes('requireProjectAccess('), `${route} must use the shared gate`);
  assert.ok(!source.includes('profile?.role'), `${route} must not reimplement ad-hoc role checks`);
}

console.log('PASS: Task 8 OAuth redirect and project authorization checks completed.');

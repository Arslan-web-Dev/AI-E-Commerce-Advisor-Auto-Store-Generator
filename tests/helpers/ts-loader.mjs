/**
 * Minimal loader for Node's built-in TypeScript type stripping.
 * Resolves `@/` aliases relative to the importing app (`apps/frontend/src` or
 * `apps/backend/src`) or repository root `src/` (while root legacy files remain).
 */
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const frontendRoot = path.join(projectRoot, 'apps', 'frontend');
const backendRoot = path.join(projectRoot, 'apps', 'backend');
const frontendSrc = path.join(frontendRoot, 'src');
const backendSrc = path.join(backendRoot, 'src');
const legacyRootSrc = path.join(projectRoot, 'src');
const sharedSrc = path.join(projectRoot, 'packages', 'shared', 'src');
const fallbackAppAnchors = [backendRoot, frontendRoot]
  .filter((dir) => existsSync(path.join(dir, 'node_modules')))
  .map((dir) => pathToFileURL(path.join(dir, 'package.json')).href);

function resolveAliasBase(parentURL) {
  if (!parentURL) return existsSync(legacyRootSrc) ? legacyRootSrc : backendSrc;
  try {
    const parentPath = path.resolve(fileURLToPath(parentURL));
    if (parentPath.startsWith(frontendRoot + path.sep)) {
      return frontendSrc;
    }
    if (parentPath.startsWith(backendRoot + path.sep)) {
      return backendSrc;
    }
  } catch {
    // Fall back to default root below.
  }
  return existsSync(legacyRootSrc) ? legacyRootSrc : backendSrc;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    let target = null;

    if (specifier === 'server-only') {
      return {
        url: pathToFileURL(path.join(projectRoot, 'tests/helpers/server-only-stub.mjs')).href,
        shortCircuit: true,
      };
    }

    // Node's ESM resolver needs explicit files for these Next.js subpaths.
    const normalizedSpecifier =
      specifier === 'next/server' || specifier === 'next/headers'
        ? `${specifier}.js`
        : specifier;

    if (specifier.startsWith('@shared/')) {
      target = path.join(sharedSrc, specifier.slice('@shared/'.length));
    } else if (specifier.startsWith('@/')) {
      target = path.join(resolveAliasBase(context.parentURL), specifier.slice(2));
    } else if (specifier.startsWith('.') && context.parentURL) {
      target = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
    }

    if (target) {
      const candidates = [`${target}.ts`, `${target}.tsx`, path.join(target, 'index.ts')];
      const match = candidates.find(existsSync);
      if (match) {
        return { url: pathToFileURL(match).href, shortCircuit: true };
      }
    }

    try {
      return nextResolve(normalizedSpecifier, context);
    } catch (error) {
      // Allow root `tests/*.test.mjs` to resolve bare dependencies (e.g. `next/server.js`)
      // from installed app workspaces when running isolated `frontend-ci` / `backend-ci` without root `node_modules`.
      if (
        error &&
        error.code === 'ERR_MODULE_NOT_FOUND' &&
        !normalizedSpecifier.startsWith('.') &&
        !normalizedSpecifier.startsWith('/') &&
        !normalizedSpecifier.startsWith('node:')
      ) {
        for (const anchor of fallbackAppAnchors) {
          try {
            return nextResolve(normalizedSpecifier, { ...context, parentURL: anchor });
          } catch {
            // Try next installed app workspace anchor.
          }
        }
      }
      throw error;
    }
  },
  load(url, context, nextLoad) {
    // App source imports JSON modules without `with { type: 'json' }` (Next.js
    // bundles them fine, but Node's ESM loader rejects them). Surface JSON
    // files as plain ES modules during tests.
    if (url.startsWith('file:') && url.endsWith('.json')) {
      const source = readFileSync(fileURLToPath(url), 'utf8');
      return {
        format: 'module',
        source: `export default ${source};`,
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});

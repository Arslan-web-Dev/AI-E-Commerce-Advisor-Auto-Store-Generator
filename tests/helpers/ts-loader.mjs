/**
 * Minimal loader for Node's built-in TypeScript type stripping.
 * Resolves `@/` aliases relative to the importing app (`apps/frontend/src` or
 * `apps/backend/src`) or repository root `src/` (while root legacy files remain).
 */
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const frontendSrc = path.join(projectRoot, 'apps', 'frontend', 'src');
const backendSrc = path.join(projectRoot, 'apps', 'backend', 'src');
const legacyRootSrc = path.join(projectRoot, 'src');

function resolveAliasBase(parentURL) {
  if (!parentURL) return existsSync(legacyRootSrc) ? legacyRootSrc : backendSrc;
  try {
    const parentPath = path.resolve(fileURLToPath(parentURL));
    if (parentPath.startsWith(path.join(projectRoot, 'apps', 'frontend') + path.sep)) {
      return frontendSrc;
    }
    if (parentPath.startsWith(path.join(projectRoot, 'apps', 'backend') + path.sep)) {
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
    if (specifier === 'next/server' || specifier === 'next/headers') {
      return nextResolve(`${specifier}.js`, context);
    }

    if (specifier.startsWith('@/')) {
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

    return nextResolve(specifier, context);
  },
});

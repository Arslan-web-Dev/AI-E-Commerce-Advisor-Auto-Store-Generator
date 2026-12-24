#!/usr/bin/env node

/**
 * Phase B2 / BR-03 — non-destructive storefront ownership audit.
 *
 * Modes:
 *   node scripts/audit-storefront-ownership.mjs --input <stores.json> [--projects <projects.json>] [--output <report.md>]
 *       Analyses an exported JSON array of store rows (and optional project rows).
 *   node scripts/audit-storefront-ownership.mjs --local-db [--output <report.md>]
 *       Read-only query against an explicitly LOCAL development/test Supabase instance.
 *       Refuses non-local hosts because production DB access is not authorized here.
 *
 * SAFETY: this script never deletes, merges, inserts, updates or reassigns any
 * record. It only produces a manual duplicate-resolution report.
 */

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);

function readArg(name) {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : null;
}

function usage() {
  console.log(
    [
      'Usage:',
      '  node scripts/audit-storefront-ownership.mjs --input <stores.json> [--projects <projects.json>] [--output <report.md>]',
      '  node scripts/audit-storefront-ownership.mjs --local-db [--output <report.md>]',
      '',
      'The report is read-only. No storefront is deleted, merged, reassigned or selected automatically.',
      'For approved non-local environments, run supabase/manual/b2_storefront_duplicate_audit.sql and export JSON rows.',
    ].join('\n')
  );
}

function loadJsonRows(filePath, label) {
  if (!filePath) return [];
  const parsed = JSON.parse(fs.readFileSync(path.resolve(filePath), 'utf8'));
  const rows = Array.isArray(parsed) ? parsed : parsed?.[label];
  if (!Array.isArray(rows)) {
    throw new Error(`${filePath} must contain a JSON array of ${label} rows.`);
  }
  return rows;
}

function isLocalHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

async function loadLocalDbRows() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for --local-db.');
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL is not a valid URL.');
  }
  if (!isLocalHost(parsed.hostname)) {
    throw new Error(
      `Refusing to query non-local Supabase host "${parsed.hostname}". Production database access is not authorized by this script.`
    );
  }
  // Loaded lazily: offline --input mode must not require @supabase/supabase-js
  // (CI runs this script from a repo checkout without root node_modules).
  const { createClient } = await import('@supabase/supabase-js');
  const supabase = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: stores, error: storesError } = await supabase
    .from('stores')
    .select('id, owner_id, project_id, slug, name, status, created_at');
  if (storesError) throw new Error(`Failed to read stores: ${storesError.message}`);
  const { data: projects, error: projectsError } = await supabase
    .from('projects')
    .select('id, owner_id, status, title');
  if (projectsError) throw new Error(`Failed to read projects: ${projectsError.message}`);
  return { stores: stores ?? [], projects: projects ?? [] };
}

function buildReport(stores, projects) {
  const storesByOwner = new Map();
  const storesByProject = new Map();
  for (const store of stores) {
    if (!storesByOwner.has(store.owner_id)) storesByOwner.set(store.owner_id, []);
    storesByOwner.get(store.owner_id).push(store);
    if (store.project_id) {
      if (!storesByProject.has(store.project_id)) storesByProject.set(store.project_id, []);
      storesByProject.get(store.project_id).push(store);
    }
  }
  const projectsById = new Map(projects.map((project) => [project.id, project]));

  const duplicateOwners = [...storesByOwner.entries()]
    .filter(([, rows]) => rows.length > 1)
    .map(([ownerId, rows]) => ({ ownerId, rows }));
  const orphanStores = stores.filter((store) => !store.project_id);
  const projectRelationshipIssues = stores
    .filter((store) => store.project_id)
    .map((store) => ({ store, project: projectsById.get(store.project_id) ?? null }))
    .filter(({ store, project }) => !project || project.owner_id !== store.owner_id);
  const duplicateProjects = [...storesByProject.entries()]
    .filter(([, rows]) => rows.length > 1)
    .map(([projectId, rows]) => ({ projectId, rows }));
  const draftProjectStores = stores
    .filter((store) => store.project_id)
    .map((store) => ({ store, project: projectsById.get(store.project_id) ?? null }))
    .filter(({ project }) => project && ['draft', 'preliminary_ready'].includes(String(project.status)));

  const lines = [];
  lines.push('# Storefront Ownership Duplicate-Resolution Report (Phase B2 / BR-03)');
  lines.push('');
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push(`- Total stores: ${stores.length}`);
  lines.push(`- Distinct owners: ${storesByOwner.size}`);
  lines.push(`- Owners with duplicate storefronts: ${duplicateOwners.length}`);
  lines.push(`- Stores without a linked project: ${orphanStores.length}`);
  lines.push(`- Stores/projects with owner mismatch or missing project: ${projectRelationshipIssues.length}`);
  lines.push(`- Projects referenced by more than one store: ${duplicateProjects.length}`);
  lines.push(`- Stores linked to draft/preliminary projects: ${draftProjectStores.length}`);
  lines.push('');
  lines.push('## Duplicate owners (manual resolution required)');
  lines.push('');
  if (duplicateOwners.length === 0) {
    lines.push('None. The owner-level unique index preflight will pass.');
  } else {
    for (const { ownerId, rows } of duplicateOwners) {
      lines.push(`### Owner \`${ownerId}\` — ${rows.length} storefronts`);
      lines.push('');
      lines.push('| Store ID | Slug | Name | Status | Project ID | Created |');
      lines.push('| --- | --- | --- | --- | --- | --- |');
      for (const row of rows) {
        lines.push(
          `| ${row.id ?? ''} | ${row.slug ?? ''} | ${row.name ?? ''} | ${row.status ?? ''} | ${row.project_id ?? '(none)'} | ${row.created_at ?? ''} |`
        );
      }
      lines.push('');
      lines.push('Recommended manual resolution: choose which single storefront to keep, then archive or migrate the other rows only after explicit approval. This script does not select, merge, reassign or delete any record.');
      lines.push('');
    }
  }
  lines.push('## Orphaned storefronts (no project_id)');
  lines.push('');
  if (orphanStores.length === 0) {
    lines.push('None.');
  } else {
    lines.push('| Store ID | Owner ID | Slug | Status |');
    lines.push('| --- | --- | --- | --- |');
    for (const store of orphanStores) {
      lines.push(`| ${store.id ?? ''} | ${store.owner_id ?? ''} | ${store.slug ?? ''} | ${store.status ?? ''} |`);
    }
  }
  lines.push('');
  lines.push('## Project relationship issues');
  lines.push('');
  if (projectRelationshipIssues.length === 0) {
    lines.push('No owner/project mismatches detected (based on supplied project rows).');
  } else {
    for (const { store, project } of projectRelationshipIssues) {
      lines.push(
        `- Store \`${store.id}\` (owner \`${store.owner_id}\`, project \`${store.project_id}\`): ${
          project
            ? `linked project owner is \`${project.owner_id}\` (status \`${project.status ?? 'unknown'}\`)`
            : 'linked project row not found in supplied data'
        }`
      );
    }
  }
  lines.push('');
  lines.push('## Projects referenced by multiple stores');
  lines.push('');
  if (duplicateProjects.length === 0) {
    lines.push('None.');
  } else {
    for (const { projectId, rows } of duplicateProjects) {
      lines.push(`- Project \`${projectId}\`: ${rows.length} stores (${rows.map((row) => row.id).join(', ')})`);
    }
  }
  lines.push('');
  lines.push('## Existing stores linked to draft/preliminary projects');
  lines.push('');
  if (draftProjectStores.length === 0) {
    lines.push('None.');
  } else {
    for (const { store, project } of draftProjectStores) {
      lines.push(`- Store \`${store.id}\` -> project \`${store.project_id}\` (status \`${project?.status}\`). Kept untouched; no NEW storefront may be provisioned for this project status.`);
    }
  }
  lines.push('');
  lines.push('## Safety statement');
  lines.push('');
  lines.push('This report is read-only. No storefront was deleted, merged, reassigned or automatically selected. Resolve duplicate owners manually with approval before applying the Phase B2 unique index migration; the migration fails closed while duplicates exist.');
  lines.push('');
  return {
    markdown: lines.join('\n'),
    summary: {
      totalStores: stores.length,
      distinctOwners: storesByOwner.size,
      duplicateOwners: duplicateOwners.length,
      orphanStores: orphanStores.length,
      projectRelationshipIssues: projectRelationshipIssues.length,
      duplicateProjects: duplicateProjects.length,
      draftProjectStores: draftProjectStores.length,
    },
  };
}

async function main() {
  if (args.includes('--help') || args.includes('-h')) {
    usage();
    return;
  }
  let stores;
  let projects;
  if (args.includes('--local-db')) {
    const result = await loadLocalDbRows();
    stores = result.stores;
    projects = result.projects;
  } else {
    const inputPath = readArg('--input');
    if (!inputPath) {
      usage();
      process.exitCode = 1;
      return;
    }
    stores = loadJsonRows(inputPath, 'stores');
    projects = loadJsonRows(readArg('--projects'), 'projects');
  }

  const report = buildReport(stores, projects);
  const outputPath = readArg('--output');
  if (outputPath) {
    fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
    fs.writeFileSync(path.resolve(outputPath), report.markdown, 'utf8');
    console.log(`Report written to ${path.resolve(outputPath)}`);
  } else {
    console.log(report.markdown);
  }
  console.log(JSON.stringify(report.summary));
}

main().catch((error) => {
  console.error(`[audit-storefront-ownership] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});

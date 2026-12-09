import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..', '..');
const testsDir = path.join(repoRoot, 'tests');

if (!fs.existsSync(testsDir)) {
  console.error(`Backend test runner could not locate tests directory at: ${testsDir}`);
  process.exit(1);
}

const requestedArgs = process.argv.slice(2);
const testTargets =
  requestedArgs.length > 0
    ? requestedArgs
    : fs
        .readdirSync(testsDir)
        .filter((file) => file.endsWith('.test.mjs'))
        .sort()
        .map((file) => path.join('tests', file));

if (testTargets.length === 0) {
  console.error(`No *.test.mjs files found under: ${testsDir}`);
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test', ...testTargets], {
  cwd: repoRoot,
  stdio: 'inherit',
});

if (result.error) {
  console.error('Failed to launch node --test:', result.error);
  process.exit(1);
}

process.exit(result.status ?? 1);

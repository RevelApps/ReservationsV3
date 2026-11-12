#!/usr/bin/env node
// Runs one CI suite across every workspace: `npm run test:<suite>` (block B01).
// A suite that finds no test files FAILS — a suite that runs zero checks must
// never report green (docs/testing/TEST-STRATEGY.md § What a test must never be).
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VITEST_SUITES, fileInSuite } from './vitest-suites.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ALL = [...VITEST_SUITES, 'e2e'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'test-results', 'playwright-report']);

function workspaces() {
  const { workspaces: list } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  return list.map((w) => join(ROOT, w));
}

function findFiles(dir, suite, found = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry) || entry.startsWith('.')) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) findFiles(path, suite, found);
    else if (fileInSuite(entry, suite)) found.push(path);
  }
  return found;
}

function runSuite(suite) {
  const targets = workspaces()
    .map((ws) => ({ ws, files: findFiles(ws, suite) }))
    .filter((t) => t.files.length > 0);

  if (targets.length === 0) {
    console.error(
      `\n✗ suite "${suite}": no test files found — not green. (Expected suffix: see scripts/vitest-suites.mjs)`,
    );
    return 'empty';
  }

  for (const { ws, files } of targets) {
    console.log(`\n▶ ${suite} · ${relative(ROOT, ws)} (${files.length} file${files.length === 1 ? '' : 's'})`);
    const cmd = suite === 'e2e' ? ['playwright', 'test'] : ['vitest', 'run'];
    const result = spawnSync('npx', ['--no-install', ...cmd], {
      cwd: ws,
      stdio: 'inherit',
      env: { ...process.env, TEST_SUITE: suite },
    });
    if (result.status !== 0) return 'failed';
  }
  return 'passed';
}

const requested = process.argv[2];
if (!requested || (requested !== 'all' && !ALL.includes(requested))) {
  console.error(`usage: node scripts/run-suite.mjs <${ALL.join('|')}|all>`);
  process.exit(2);
}

// Shared workspace packages are consumed through their built output (dist/,
// not committed). `npm ci` builds them through their `prepare` script; they
// are rebuilt here as well so a suite never runs against a stale build after
// a schema change. Same step locally and in CI.
const prepared = spawnSync('npm', ['run', 'build', '-w', '@guestit/contracts'], { cwd: ROOT, stdio: 'inherit' });
if (prepared.status !== 0) {
  console.error('\n✗ could not build @guestit/contracts — no suite was run.');
  process.exit(1);
}

if (requested !== 'all') process.exit(runSuite(requested) === 'passed' ? 0 : 1);

const summary = ALL.map((suite) => [suite, runSuite(suite)]);
console.log('\nSuite summary');
for (const [suite, state] of summary) console.log(`  ${state.padEnd(7)} ${suite}`);
process.exit(summary.every(([, s]) => s === 'passed') ? 0 : 1);

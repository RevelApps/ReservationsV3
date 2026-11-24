#!/usr/bin/env node
// Runs one CI suite across every workspace: `npm run test:<suite>` (block B01).
// A suite that is REQUIRED at the current stage and finds no test files FAILS —
// a suite that runs zero checks must never report green
// (docs/testing/TEST-STRATEGY.md § What a test must never be, § Suite activation).
// A suite with test files always runs. Only an empty suite whose activating
// block has not started is reported as not applicable (scripts/suite-activation.mjs).
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify, isGreen, parseBlockStatuses, suiteRequirements } from './suite-activation.mjs';
import { VITEST_SUITES, fileInSuite } from './vitest-suites.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ALL = [...VITEST_SUITES, 'e2e'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'test-results', 'playwright-report']);

// SUITE_WORKSPACES_ROOT exists only for the runner's own regression tests: a
// fixture repository whose workspaces have no test files (block B12 gave the
// last empty suite its tests). CI and `npm run` never set it.
const WORKSPACES_ROOT = process.env.SUITE_WORKSPACES_ROOT ?? ROOT;

function workspaces() {
  const { workspaces: list } = JSON.parse(readFileSync(join(WORKSPACES_ROOT, 'package.json'), 'utf8'));
  return list.map((w) => join(WORKSPACES_ROOT, w));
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

function readOrNull(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

// SUITE_STATUS_FILE exists only for the runner's own regression tests
// (scripts/tests/suite-activation.test.mjs); CI and `npm run` never set it.
const statusText = readOrNull(process.env.SUITE_STATUS_FILE ?? join(ROOT, 'DEVELOPMENT-STATUS.md'));
const activationText = readOrNull(join(ROOT, 'scripts', 'test-suite-activation.json'));
const requirements = suiteRequirements(
  ALL,
  activationText ? JSON.parse(activationText) : null,
  statusText ? parseBlockStatuses(statusText) : null,
);

function runSuite(suite) {
  const { required, reason } = requirements.get(suite);
  const targets = workspaces()
    .map((ws) => ({ ws, files: findFiles(ws, suite) }))
    .filter((t) => t.files.length > 0);

  if (targets.length === 0) {
    const outcome = classify({ required, fileCount: 0 });
    if (outcome === 'empty') {
      console.error(
        `\n✗ suite "${suite}" is required (${reason}) but has no test files — not green. ` +
          '(Expected suffix: see scripts/vitest-suites.mjs)',
      );
    } else {
      console.log(`\n○ suite "${suite}": not applicable yet — no test files; ${reason}.`);
    }
    return outcome;
  }

  for (const { ws, files } of targets) {
    console.log(`\n▶ ${suite} · ${relative(ROOT, ws)} (${files.length} file${files.length === 1 ? '' : 's'})`);
    const cmd = suite === 'e2e' ? ['playwright', 'test'] : ['vitest', 'run'];
    const result = spawnSync('npx', ['--no-install', ...cmd], {
      cwd: ws,
      stdio: 'inherit',
      env: { ...process.env, TEST_SUITE: suite },
    });
    if (result.status !== 0) return classify({ required, fileCount: files.length, ran: false });
    // The presentation checks with synthetic API answers (apps/web/browser-checks) run with the e2e suite.
    if (suite === 'e2e' && existsSync(join(ws, 'playwright.ui.config.ts'))) {
      console.log(`\n▶ e2e presentation checks · ${relative(ROOT, ws)}`);
      const ui = spawnSync('npx', ['--no-install', 'playwright', 'test', '-c', 'playwright.ui.config.ts'], {
        cwd: ws,
        stdio: 'inherit',
        env: { ...process.env, TEST_SUITE: suite },
      });
      if (ui.status !== 0) return classify({ required, fileCount: files.length, ran: false });
    }
  }
  return classify({ required, fileCount: targets.length, ran: true });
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
const prepared = spawnSync('npm', ['run', 'build:packages'], { cwd: ROOT, stdio: 'inherit' });
if (prepared.status !== 0) {
  console.error('\n✗ could not build the shared packages — no suite was run.');
  process.exit(1);
}

if (requested !== 'all') process.exit(isGreen([runSuite(requested)]) ? 0 : 1);

const LABEL = { passed: 'passed', failed: 'FAILED', empty: 'FAILED (required, no tests)', 'n/a': 'not applicable' };
const summary = ALL.map((suite) => [suite, runSuite(suite)]);
console.log('\nSuite summary');
for (const [suite, state] of summary) {
  console.log(`  ${LABEL[state].padEnd(28)} ${suite.padEnd(17)} ${requirements.get(suite).reason}`);
}
const count = (s) => summary.filter(([, state]) => state === s).length;
console.log(
  `\n  ${count('passed')} passed, ${count('failed') + count('empty')} failed, ${count('n/a')} not applicable`,
);
process.exit(isGreen(summary.map(([, s]) => s)) ? 0 : 1);

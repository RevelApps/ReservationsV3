// Regression tests for the suite activation rules and scripts/run-suite.mjs.
// Run: node --test "scripts/tests/*.test.mjs"   (part of npm run test:scripts)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { classify, isGreen, parseBlockStatuses, suiteRequirements } from '../suite-activation.mjs';
import { VITEST_SUITES, fileInSuite } from '../vitest-suites.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ACTIVATION = JSON.parse(readFileSync(join(ROOT, 'scripts/test-suite-activation.json'), 'utf8'));
const ALL = [...VITEST_SUITES, 'e2e'];

const statusRows = (rows) =>
  ['| Block | Name | Status | PR | Tests | Note |', '|---|---|---|---|---|---|']
    .concat(Object.entries(rows).map(([b, s]) => `| ${b} | Some block | ${s} | | | |`))
    .join('\n');

test('an empty required suite fails; an empty future suite is not applicable', () => {
  assert.equal(classify({ required: true, fileCount: 0 }), 'empty');
  assert.equal(classify({ required: false, fileCount: 0 }), 'n/a');
  assert.equal(isGreen(['passed', 'empty']), false);
  assert.equal(isGreen(['passed', 'n/a']), true);
});

test('a suite with tests always counts, whatever its activation', () => {
  assert.equal(classify({ required: false, fileCount: 2, ran: false }), 'failed');
  assert.equal(classify({ required: false, fileCount: 2, ran: true }), 'passed');
  assert.equal(isGreen(['passed', 'failed', 'n/a']), false);
});

test('a suite becomes required when its block starts, and stays required', () => {
  for (const status of ['In progress', 'In review', 'Merged']) {
    const r = suiteRequirements(['integration'], ACTIVATION, parseBlockStatuses(statusRows({ B03: status })));
    assert.equal(r.get('integration').required, true, status);
  }
  for (const status of ['Not started', 'Blocked']) {
    const r = suiteRequirements(['integration'], ACTIVATION, parseBlockStatuses(statusRows({ B03: status })));
    assert.equal(r.get('integration').required, false, status);
  }
});

test('anything unreadable or unknown fails closed (required)', () => {
  assert.equal(suiteRequirements(['integration'], ACTIVATION, null).get('integration').required, true);
  assert.equal(suiteRequirements(['integration'], null, new Map()).get('integration').required, true);
  const missingRow = suiteRequirements(['integration'], ACTIVATION, new Map());
  assert.equal(missingRow.get('integration').required, true);
  const odd = suiteRequirements(['integration'], ACTIVATION, new Map([['B03', 'Done-ish']]));
  assert.equal(odd.get('integration').required, true);
  const unlisted = suiteRequirements(['smoke'], ACTIVATION, new Map());
  assert.equal(unlisted.get('smoke').required, true);
});

test('every CI suite has an activation entry', () => {
  assert.deepEqual(Object.keys(ACTIVATION.suites).sort(), [...ALL].sort());
  assert.deepEqual([...ALL].sort(), [
    'concurrency',
    'contract',
    'e2e',
    'integration',
    'migration',
    'performance',
    'security',
    'tenant-isolation',
    'unit',
  ]);
});

// The runner tests need a suite that has no test files yet. Which suites are
// still empty changes as blocks deliver tests, so it is looked up, not fixed.
function workspaceDirs() {
  const { workspaces } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  return workspaces.map((w) => join(ROOT, w));
}

function hasFiles(dir, suite) {
  for (const entry of readdirSync(dir)) {
    if (['node_modules', 'dist', 'build', 'coverage', 'test-results', 'playwright-report'].includes(entry)) continue;
    if (entry.startsWith('.')) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory() ? hasFiles(path, suite) : fileInSuite(entry, suite)) return true;
  }
  return false;
}

function emptySuite() {
  const suite = ALL.find((s) => !workspaceDirs().some((dir) => hasFiles(dir, s)));
  assert.ok(
    suite,
    'every suite has test files now: rewrite these runner tests with a fixture workspace instead of an empty suite',
  );
  return { suite, block: ACTIVATION.suites[suite].activatedBy };
}

function runSuite(suite, rows, statusFile) {
  let file = statusFile;
  if (!file) {
    const dir = mkdtempSync(join(tmpdir(), 'suite-activation-'));
    file = join(dir, 'DEVELOPMENT-STATUS.md');
    writeFileSync(file, statusRows(rows));
  }
  return spawnSync(process.execPath, [join(ROOT, 'scripts/run-suite.mjs'), suite], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, SUITE_STATUS_FILE: file },
  });
}

test('runner: an empty suite FAILS once its activating block has started', () => {
  const { suite, block } = emptySuite();
  const out = runSuite(suite, { [block]: 'In progress' });
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.ok(
    out.stderr.includes(`suite "${suite}" is required (activated by ${block} (In progress)) but has no test files`),
    out.stderr,
  );
});

test('runner: an empty suite is not applicable while its activating block has not started', () => {
  const { suite, block } = emptySuite();
  const out = runSuite(suite, { [block]: 'Not started' });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.ok(out.stdout.includes(`suite "${suite}": not applicable yet`), out.stdout);
});

test('runner: without a readable status file an empty suite fails', () => {
  const { suite } = emptySuite();
  const out = runSuite(suite, {}, join(tmpdir(), 'does-not-exist', 'STATUS.md'));
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stderr, /status file unreadable/);
});

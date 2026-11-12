// Regression tests for the suite activation rules and scripts/run-suite.mjs.
// Run: node --test "scripts/tests/*.test.mjs"   (part of npm run test:scripts)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { classify, isGreen, parseBlockStatuses, suiteRequirements } from '../suite-activation.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ACTIVATION = JSON.parse(readFileSync(join(ROOT, 'scripts/test-suite-activation.json'), 'utf8'));
const ALL = Object.keys(ACTIVATION.suites);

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

function runSuite(suite, rows) {
  const dir = mkdtempSync(join(tmpdir(), 'suite-activation-'));
  const file = join(dir, 'DEVELOPMENT-STATUS.md');
  writeFileSync(file, statusRows(rows));
  return spawnSync(process.execPath, [join(ROOT, 'scripts/run-suite.mjs'), suite], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, SUITE_STATUS_FILE: file },
  });
}

test('runner: the empty integration suite FAILS once block B03 has started', () => {
  const out = runSuite('integration', { B03: 'In progress' });
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(
    out.stderr,
    /suite "integration" is required \(activated by B03 \(In progress\)\) but has no test files/,
  );
});

test('runner: the empty integration suite is not applicable while block B03 has not started', () => {
  const out = runSuite('integration', { B03: 'Not started' });
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.match(out.stdout, /suite "integration": not applicable yet/);
});

test('runner: without a readable status file an empty suite fails', () => {
  const out = spawnSync(process.execPath, [join(ROOT, 'scripts/run-suite.mjs'), 'integration'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, SUITE_STATUS_FILE: join(tmpdir(), 'does-not-exist', 'STATUS.md') },
  });
  assert.equal(out.status, 1, out.stdout + out.stderr);
  assert.match(out.stderr, /status file unreadable/);
});

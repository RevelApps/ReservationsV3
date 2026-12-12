// FEAT-025 (DR-171 j): the PAY. sandbox check stops cleanly, before any call to
// PAY., when credentials are missing, in production or with a bad option, and
// never prints a credential. No test here reaches the network: every case
// stops before the adapter is loaded.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const ROOT = resolve(import.meta.dirname, '../..');
const SCRIPT = join(ROOT, 'scripts/paynl-sandbox-check.mjs');
const FAKE = {
  PAYNL_TOKEN_CODE: 'AT-0000-0000',
  PAYNL_API_TOKEN: 'fake-token-never-printed',
  PAYNL_SERVICE_ID: 'SL-0000-0000',
};

const run = (env, args = []) =>
  spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ...env },
    timeout: 10_000,
  });

test('without credentials it names the missing variables and the env file, and sends nothing', () => {
  const result = run({});
  assert.equal(result.status, 2);
  assert.match(result.stderr, /missing PAYNL_TOKEN_CODE, PAYNL_API_TOKEN, PAYNL_SERVICE_ID/);
  assert.match(result.stderr, /Nothing was sent to PAY\./);
  assert.match(result.stderr, /~\/\.config\/paynl\/sandbox\.env/);
  assert.match(result.stderr, /node --env-file=/);
});

test('with only some credentials it names the rest and never prints the token', () => {
  const result = run({ PAYNL_API_TOKEN: FAKE.PAYNL_API_TOKEN });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /missing PAYNL_TOKEN_CODE, PAYNL_SERVICE_ID\./);
  assert.ok(!`${result.stdout}${result.stderr}`.includes(FAKE.PAYNL_API_TOKEN));
});

test('refused in production, before anything is loaded or sent', () => {
  const result = run({ ...FAKE, NODE_ENV: 'production' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /refused with NODE_ENV=production/);
  assert.ok(!`${result.stdout}${result.stderr}`.includes(FAKE.PAYNL_API_TOKEN));
});

test('an unknown option or a malformed sales location stops it', () => {
  assert.match(run(FAKE, ['--live']).stderr, /Unknown option\(s\): --live/);
  assert.match(run(FAKE, ['--sales-location', 'SL-12']).stderr, /--sales-location needs a code like SL-1234-5678/);
});

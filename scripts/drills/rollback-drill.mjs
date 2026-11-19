#!/usr/bin/env node
// Rollback drill (block B26 acceptance 4; runbook docs/operations/runbooks/rollback.md).
//
// A rollback redeploys the previous release on the schema the new release
// migrated to (expand → migrate → contract; no down migration). This drill
// proves that the previous release works on that schema:
//   1. a fresh database, migrated to THIS checkout and seeded with this build;
//   2. the previous release (a git ref) built in a temporary worktree;
//   3. the previous api started on that database;
//   4. smoke checks against it: /health reports the previous commit,
//      /health/ready, sign-in of the seeded staff user, /me, and a public
//      booking page.
//
//   DRILL_ADMIN_URL=postgres://… node scripts/drills/rollback-drill.mjs [--previous main] [--keep]
//
// DRILL_ADMIN_URL: a login that may create databases (the drill database is
// dropped afterwards unless --keep). On staging the same checks follow the
// provider's image rollback (GO-NO-GO.md); the images themselves need Docker.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import pg from 'pg';

const ROOT = resolve(import.meta.dirname, '../..');
const { values } = parseArgs({
  options: { previous: { type: 'string', default: 'main' }, keep: { type: 'boolean', default: false } },
});
const admin = process.env.DRILL_ADMIN_URL;
if (!admin) {
  console.error('DRILL_ADMIN_URL is not set (a login that may create databases)');
  process.exit(2);
}
const git = (args, cwd = ROOT) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const previousSha = git(['rev-parse', values.previous]);
const currentSha = git(['rev-parse', 'HEAD']);
if (previousSha === currentSha) {
  console.error(`--previous ${values.previous} is the current commit; nothing to roll back to`);
  process.exit(2);
}
const name = `guestit_rollback_drill_${Date.now().toString(36)}`;
const dbUrl = new URL(admin);
dbUrl.pathname = `/${name}`;
dbUrl.searchParams.set('sslmode', 'disable');
const report = {
  current: currentSha.slice(0, 12),
  previous: `${values.previous} (${previousSha.slice(0, 12)})`,
  database: name,
};
const failures = [];
const step = (label, fn) => {
  const started = performance.now();
  const result = fn();
  report[label] = `${Math.round((performance.now() - started) / 1000)} s`;
  return result;
};
const run = (cmd, args, cwd, env = {}) =>
  execFileSync(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

async function sql(url, text, params = []) {
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    return (await client.query(text, params)).rows;
  } finally {
    await client.end();
  }
}

async function waitFor(url, timeoutMs = 60_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`no answer from ${url}`);
}

const work = mkdtempSync(join(tmpdir(), 'guestit-rollback-drill-'));
const tree = join(work, 'previous');
let api = null;
let created = false;
try {
  await sql(admin, `CREATE DATABASE "${name}"`);
  created = true;
  const env = { DATABASE_URL: dbUrl.toString(), DATABASE_MIGRATION_URL: dbUrl.toString(), NODE_ENV: 'development' };
  step('migrate current', () => run('npm', ['run', 'db:up'], ROOT, env));
  const seeded = step('seed with current build', () => run('npm', ['run', 'db:seed'], ROOT, env));
  const password = /Demo staff sign-in \(shown once\): \S+ \/ (\S+)/.exec(seeded)?.[1];
  if (!password) throw new Error('the seed did not create the demo staff user');

  step('build previous release', () => {
    run('git', ['worktree', 'add', '--detach', tree, previousSha], ROOT);
    run('npm', ['ci', '--no-audit', '--no-fund'], tree);
    run('npm', ['run', 'build:packages'], tree);
    run('npm', ['run', 'build', '-w', '@guestit/api'], tree);
  });

  const port = 39_500 + Math.floor(Math.random() * 400);
  api = spawn('node', ['apps/api/dist/main.js'], {
    cwd: tree,
    env: { ...process.env, ...env, PORT: String(port), COMMIT_SHA: previousSha, LOG_LEVEL: 'warn', API_JOBS: 'off' },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  await waitFor(`${base}/health`);

  const health = await (await fetch(`${base}/health`)).json();
  if (health.commitSha !== previousSha)
    failures.push(`/health reports ${health.commitSha}, expected the previous release`);
  const ready = await fetch(`${base}/health/ready`);
  if (ready.status !== 200) failures.push(`/health/ready answered ${ready.status}`);

  const login = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'staff@haven.demo.invalid', password }),
  });
  if (login.status !== 200) failures.push(`sign-in answered ${login.status}`);
  const cookies = login.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
  const me = await fetch(`${base}/me`, { headers: { Cookie: cookies } });
  if (me.status !== 200) failures.push(`/me answered ${me.status}`);

  const [location] = await sql(dbUrl, 'SELECT public_slug FROM location WHERE public_slug IS NOT NULL LIMIT 1');
  if (location) {
    const page = await fetch(`${base}/public/book/${location.public_slug}`);
    if (page.status !== 200) failures.push(`the public booking page answered ${page.status}`);
  } else {
    failures.push('the seed created no location with a public page');
  }
  report.checks = 'health, ready, sign-in, /me, public booking page';
} catch (error) {
  failures.push(String(error.stderr ?? error.message ?? error).slice(0, 800));
} finally {
  api?.kill();
  try {
    git(['worktree', 'remove', '--force', tree]);
  } catch {
    // never added
  }
  rmSync(work, { recursive: true, force: true });
  if (created && !values.keep) {
    await new Promise((done) => setTimeout(done, 500));
    await sql(admin, `DROP DATABASE "${name}" WITH (FORCE)`).catch(() => {});
  }
}
report.outcome = failures.length ? 'FAIL' : 'PASS';
console.log(JSON.stringify(report, null, 2));
for (const failure of failures) console.error(`  ${failure}`);
process.exit(failures.length ? 1 : 0);

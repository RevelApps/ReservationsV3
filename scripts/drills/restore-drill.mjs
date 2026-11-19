#!/usr/bin/env node
// Database restore drill (block B26 acceptance 3; runbook
// docs/operations/runbooks/database-restore.md; register DR-106 a).
//
// Takes a logical backup of the database (pg_dump, custom format), restores it
// into a NEW database next to it — never over the source — and compares every
// table's row count and the applied migrations, timing each step. The restored
// copy is dropped afterwards unless --keep.
//
//   DATABASE_MIGRATION_URL=… node scripts/drills/restore-drill.mjs [--keep]
//
// The migration login needs CREATEDB on the server. Point-in-time recovery is
// the database provider's own tool; it is rehearsed on staging as a launch step
// (GO-NO-GO.md), with this comparison run against its result.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import pg from 'pg';

const { values } = parseArgs({ options: { keep: { type: 'boolean', default: false } } });
const source = process.env.DATABASE_MIGRATION_URL;
if (!source) {
  console.error('DATABASE_MIGRATION_URL is not set');
  process.exit(2);
}
const sourceUrl = new URL(source);
const sourceName = sourceUrl.pathname.slice(1);
const copyName = `${sourceName}_restore_drill_${Date.now().toString(36)}`.slice(0, 63);
const copyUrl = new URL(source);
copyUrl.pathname = `/${copyName}`;
const adminUrl = new URL(source);
adminUrl.pathname = '/postgres';

const report = { source: sourceName, copy: copyName };
const timed = (label, step) => {
  const started = performance.now();
  const result = step();
  report[label] = `${Math.round(performance.now() - started)} ms`;
  return result;
};
async function query(url, text) {
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    return (await client.query(text)).rows;
  } finally {
    await client.end();
  }
}
async function counts(url) {
  const tables = await query(
    url,
    "SELECT format('%I.%I', schemaname, relname) AS t FROM pg_stat_user_tables WHERE schemaname IN ('public', 'pgboss') ORDER BY 1",
  );
  const result = {};
  for (const { t } of tables) result[t] = Number((await query(url, `SELECT count(*) AS n FROM ${t}`))[0].n);
  return result;
}

const dir = mkdtempSync(join(tmpdir(), 'guestit-restore-drill-'));
const dump = join(dir, 'backup.dump');
const failures = [];
let created = false;
try {
  const before = await counts(sourceUrl);
  const migrationsBefore = await query(sourceUrl, 'SELECT version FROM schema_migrations ORDER BY version');
  timed('backup', () => execFileSync('pg_dump', ['--format=custom', '--no-owner', `--file=${dump}`, source]));
  report.backupBytes = statSync(dump).size;
  await query(adminUrl, `CREATE DATABASE "${copyName}"`);
  created = true;
  timed('restore', () =>
    execFileSync('pg_restore', ['--no-owner', '--exit-on-error', `--dbname=${copyUrl}`, dump], { stdio: 'pipe' }),
  );
  const started = performance.now();
  const after = await counts(copyUrl);
  const migrationsAfter = await query(copyUrl, 'SELECT version FROM schema_migrations ORDER BY version');
  report.compare = `${Math.round(performance.now() - started)} ms`;
  report.tables = Object.keys(before).length;
  report.rows = Object.values(before).reduce((a, b) => a + b, 0);
  report.migrations = migrationsBefore.length;
  for (const [table, n] of Object.entries(before)) {
    if (after[table] !== n)
      failures.push(`${table}: ${n} rows in the source, ${after[table] ?? 'missing'} in the copy`);
  }
  if (JSON.stringify(migrationsBefore) !== JSON.stringify(migrationsAfter)) failures.push('applied migrations differ');
} catch (error) {
  failures.push(String(error.stderr ?? error.message ?? error).slice(0, 500));
} finally {
  if (created && !values.keep) await query(adminUrl, `DROP DATABASE "${copyName}"`).catch(() => {});
  rmSync(dir, { recursive: true, force: true });
}
if (values.keep && created) report.kept = copyName;
report.outcome = failures.length ? 'FAIL' : 'PASS';
console.log(JSON.stringify(report, null, 2));
for (const failure of failures.slice(0, 20)) console.error(`  ${failure}`);
process.exit(failures.length ? 1 : 0);

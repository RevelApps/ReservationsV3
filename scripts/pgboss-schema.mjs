#!/usr/bin/env node
// The pg-boss schema as plain SQL for a dbmate migration (block B07; decision T2):
// pg-boss runs with its own migrations switched off, so dbmate stays the only
// migration authority. Prints the construction SQL of the installed pg-boss
// version without its own BEGIN/COMMIT (dbmate wraps every migration in one
// transaction). For a pg-boss upgrade, write a new migration from
// getMigrationPlans (docs/engineering/MIGRATION-STANDARD.md § pg-boss).
// The migration test compares 20261113190000_pgboss_schema.sql with this output.
import { createRequire } from 'node:module';

export const PGBOSS_SCHEMA = 'pgboss';

export function constructionSql() {
  const require = createRequire(import.meta.url);
  const { getConstructionPlans } = require('pg-boss');
  return getConstructionPlans(PGBOSS_SCHEMA)
    .split('\n')
    .filter((line) => !/^\s*(BEGIN|COMMIT);\s*$/.test(line))
    .join('\n')
    .trim();
}

if (import.meta.url === `file://${process.argv[1]}`) process.stdout.write(`${constructionSql()}\n`);

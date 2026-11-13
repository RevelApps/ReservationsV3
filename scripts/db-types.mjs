#!/usr/bin/env node
// `npm run db:types` — regenerates the Kysely types from the migrated schema
// (docs/engineering/MIGRATION-STANDARD.md). Reads DATABASE_URL from the
// environment or from .env. Output: packages/backend/src/database/db.generated.ts.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

if (!process.env.DATABASE_URL && existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    const match = /^\s*DATABASE_URL\s*=\s*(.+?)\s*$/.exec(line);
    if (match) process.env.DATABASE_URL = match[1].replace(/^["']|["']$/g, '');
  }
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set (environment or .env).');
  process.exit(1);
}

const result = spawnSync(
  'npx',
  [
    '--no-install',
    'kysely-codegen',
    '--dialect',
    'postgres',
    '--include-pattern',
    'public.*',
    '--exclude-pattern',
    'public.schema_migrations',
    '--out-file',
    'packages/backend/src/database/db.generated.ts',
  ],
  { stdio: 'inherit', env: process.env },
);
process.exit(result.status ?? 1);

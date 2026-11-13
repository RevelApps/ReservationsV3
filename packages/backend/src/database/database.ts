import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import type { DB } from './db.generated.ts';

/**
 * The one Kysely instance per process (decision T2). Queries are typed by
 * the generated `DB` interface (`npm run db:types`). Connect with the
 * application role (DATABASE_URL), never with the migration role.
 */
export type Database = Kysely<DB>;

export interface DatabaseOptions {
  /** Pool size per process. */
  maxConnections?: number;
}

export function createDatabase(connectionString: string, options: DatabaseOptions = {}): Database {
  const pool = new Pool({
    connectionString,
    max: options.maxConnections ?? 10,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  });
  return new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
}

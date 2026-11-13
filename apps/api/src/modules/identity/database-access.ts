import type { Database } from '../../database/database';

/** The pool is optional at start-up (readiness reports it); using it without one is a configuration error. */
export function requireDatabase(db: Database | null): Database {
  if (!db) throw new Error('DATABASE_URL is not configured');
  return db;
}

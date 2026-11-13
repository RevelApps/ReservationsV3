import { sql, type Expression, type SqlBool, type Transaction } from 'kysely';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import { withTenantContext, type TenantContext } from '../../database/tenant-context';

/** Tables whose rows belong to one organisation. */
export type OrganisationScopedTable = {
  [T in keyof DB]: DB[T] extends { organisation_id: unknown } ? T : never;
}[keyof DB];

/**
 * Base of every tenant repository (lock 2 of ADR 0002). It owns the only
 * way in: `inScope` opens a transaction with the tenant context set, so
 * row-level security (lock 3) applies to every statement, and
 * `organisationFilter` adds the explicit scope condition, so a forgotten
 * policy would still not leak. A repository never accepts a scope from
 * anything but the request context (or a job's explicit scope).
 */
export abstract class ScopedRepository {
  protected constructor(private readonly database: Database | null) {}

  protected get db(): Database {
    // The API starts without DATABASE_URL (readiness reports it); queries cannot.
    if (!this.database) throw new Error('DATABASE_URL is not configured');
    return this.database;
  }

  protected inScope<T>(scope: TenantContext, work: (trx: Transaction<DB>) => Promise<T>): Promise<T> {
    return withTenantContext(this.db, scope, work);
  }

  protected organisationFilter(table: OrganisationScopedTable, scope: TenantContext): Expression<SqlBool> {
    return sql<SqlBool>`${sql.ref(`${table}.organisation_id`)} = ${scope.organisationId}`;
  }
}

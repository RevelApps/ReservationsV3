import { sql, type Transaction } from 'kysely';
import { z } from 'zod';
import type { Database } from './database.ts';
import type { DB } from './db.generated.ts';

/**
 * Tenant scope of one transaction: the third lock of tenant isolation
 * (ADR 0002). The values become `app.organisation_id` and `app.location_id`
 * for this transaction only (set_config(..., true) — the parameterised form
 * of SET LOCAL), and the RLS helpers app_current_organisation_id() and
 * app_current_location_id() read them. They vanish at commit or rollback, so
 * a pooled connection never carries one request's scope into the next.
 */
export interface TenantContext {
  organisationId: string;
  /** Omitted for organisation-wide work (HQ); policies decide what that allows. */
  locationId?: string;
}

const TenantContextSchema = z.object({
  organisationId: z.uuid(),
  locationId: z.uuid().optional(),
});

export async function withTenantContext<T>(
  db: Database,
  context: TenantContext,
  work: (trx: Transaction<DB>) => Promise<T>,
): Promise<T> {
  // Validate before touching the database: a malformed scope is a programming
  // error, never a reason to run without isolation.
  const scope = TenantContextSchema.parse(context);
  return db.transaction().execute(async (trx) => {
    await applyTenantContext(trx, scope);
    return work(trx);
  });
}

/**
 * Sets (or changes) the scope inside a transaction that is already open — for
 * work that must do something before the scope is known, such as onboarding,
 * which creates the organisation the scope refers to. Prefer withTenantContext.
 */
export async function applyTenantContext(trx: Transaction<DB>, context: TenantContext): Promise<void> {
  const scope = TenantContextSchema.parse(context);
  await sql`SELECT set_config('app.organisation_id', ${scope.organisationId}, true)`.execute(trx);
  await sql`SELECT set_config('app.location_id', ${scope.locationId ?? ''}, true)`.execute(trx);
}

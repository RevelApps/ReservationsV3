import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import { requireDatabase } from '../identity/database-access';
import { ScopeResolver, type ScopeSource, type ScopeTarget } from '../tenancy/access';

/**
 * Scope of a record named by id, before anything is loaded (block B06;
 * SECURITY DEFINER functions that return ids only). Unknown → null → 404,
 * the same answer as out of scope.
 */
@Injectable()
export class DatabaseScopeResolver extends ScopeResolver {
  constructor(@Inject(DATABASE) private readonly database: Database | null) {
    super();
  }

  async resolve(source: ScopeSource, id: string): Promise<ScopeTarget | null> {
    switch (source) {
      case 'membership': {
        const { rows } = await sql<{ organisation_id: string; location_id: string | null }>`
          SELECT organisation_id, location_id FROM app_membership_scope(${id})`.execute(requireDatabase(this.database));
        const row = rows[0];
        if (!row) return null;
        return { organisationId: row.organisation_id, ...(row.location_id ? { locationId: row.location_id } : {}) };
      }
    }
  }
}

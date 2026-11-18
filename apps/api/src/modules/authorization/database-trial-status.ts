import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import { requireDatabase } from '../identity/database-access';
import { TrialStatus } from '../tenancy/access';

/**
 * Read-only after a trial (block B28b; DR-83 a): asked before the request has
 * a tenant context, so it reads through a SECURITY DEFINER function that
 * returns a boolean only.
 */
@Injectable()
export class DatabaseTrialStatus extends TrialStatus {
  constructor(@Inject(DATABASE) private readonly database: Database | null) {
    super();
  }

  async readOnly(organisationId: string): Promise<boolean> {
    const { rows } = await sql<{ read_only: boolean }>`
      SELECT app_trial_read_only(${organisationId}::uuid) AS read_only`.execute(requireDatabase(this.database));
    return rows[0]?.read_only === true;
  }
}

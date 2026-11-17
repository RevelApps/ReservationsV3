import { Inject, Injectable } from '@nestjs/common';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import { withTenantContext } from '../../database/tenant-context';
import { requireDatabase } from '../identity/database-access';
import { GrantReader } from './grants';

/**
 * Memberships for PIN switching (block B05; register DR-39). A PIN works only
 * on a trusted device of a location where the person has a membership
 * (docs/security/AUTHENTICATION.md § PIN quick switch). Block B06 binds the
 * database implementation; NoMembershipLookup is the fail-closed default.
 */
export abstract class MembershipLookup {
  /** Does the user hold an active membership covering this location? */
  abstract hasLocationAccess(userId: string, organisationId: string, locationId: string): Promise<boolean>;
  /** Users with an active membership covering this location. */
  abstract staffAtLocation(organisationId: string, locationId: string): Promise<string[]>;
}

/** Nobody has a membership (fail-closed default; tests). */
export class NoMembershipLookup extends MembershipLookup {
  hasLocationAccess(): Promise<boolean> {
    return Promise.resolve(false);
  }

  staffAtLocation(): Promise<string[]> {
    return Promise.resolve([]);
  }
}

/**
 * Active memberships (block B06): an organisation-wide membership covers every
 * location. Platform roles do not count — PIN switching is for a location's staff.
 */
@Injectable()
export class DatabaseMembershipLookup extends MembershipLookup {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(GrantReader) private readonly grants: GrantReader,
  ) {
    super();
  }

  async hasLocationAccess(userId: string, organisationId: string, locationId: string): Promise<boolean> {
    const grants = await this.grants.grants(userId);
    // A support access grant (block B27a) is platform scope, not a membership: no PIN switching.
    return grants.some(
      (grant) =>
        grant.scopeType !== 'platform' &&
        grant.organisationId === organisationId &&
        (grant.locationId === null || grant.locationId === locationId),
    );
  }

  async staffAtLocation(organisationId: string, locationId: string): Promise<string[]> {
    const rows = await withTenantContext(requireDatabase(this.database), { organisationId }, (trx) =>
      trx
        .selectFrom('membership')
        .select('user_id')
        .distinct()
        .where('status', '=', 'active')
        .where((eb) => eb.or([eb('location_id', 'is', null), eb('location_id', '=', locationId)]))
        .execute(),
    );
    return rows.map((row) => row.user_id);
  }
}

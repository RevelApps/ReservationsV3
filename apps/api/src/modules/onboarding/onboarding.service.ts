import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { mapDatabaseError } from '../../common/database-errors';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import { applyTenantContext } from '../../database/tenant-context';
import { LocationRepository } from '../tenancy/location.repository';
import { CreateOrganisationCommand, type CreatedOrganisation } from './create-organisation.command';
import {
  detectDuplicates,
  DUPLICATE_SIGNAL_SOURCES,
  type DuplicateSignalSource,
  PossibleDuplicateOrganisationError,
} from './duplicate-detection';

/**
 * Serialises onboarding: the duplicate check and the insert must not
 * interleave with another onboarding, or two requests for the same
 * restaurant could both pass the check. Onboarding is rare, so one
 * transaction-scoped advisory lock for all of it is enough.
 */
const ONBOARDING_LOCK = 4_202_604;

/**
 * The one onboarding service (decision B4; block B04, acceptance 6). It is the
 * only code that creates an organisation — a static check enforces that —
 * so validation, duplicate detection and (from block B06) the owner
 * membership and (from block B07) the audit event exist once for every channel.
 *
 * Everything happens in one transaction: lock, duplicate check, organisation,
 * first location. A failure anywhere leaves nothing behind.
 */
@Injectable()
export class OnboardingService {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(LocationRepository) private readonly locations: LocationRepository,
    @Inject(DUPLICATE_SIGNAL_SOURCES) private readonly sources: readonly DuplicateSignalSource[],
  ) {}

  async createOrganisation(input: CreateOrganisationCommand): Promise<CreatedOrganisation> {
    const command = CreateOrganisationCommand.parse(input);
    if (!this.database) throw new Error('DATABASE_URL is not configured');

    return this.database.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(${ONBOARDING_LOCK})`.execute(trx);

      const matches = await detectDuplicates(this.sources, trx, command);
      if (matches.length > 0) throw new PossibleDuplicateOrganisationError(matches);

      // The id is drawn first: the organisation's row-level-security policy
      // only accepts a row inside its own tenant context.
      const { rows } = await sql<{ id: string }>`SELECT app_uuid_v7() AS id`.execute(trx);
      const organisationId = rows[0]?.id;
      if (!organisationId) throw new Error('app_uuid_v7() returned no id');
      const scope = { organisationId };
      await applyTenantContext(trx, scope);

      try {
        await trx
          .insertInto('organisation')
          .values({
            id: organisationId,
            name: command.organisation.name,
            slug: command.organisation.slug,
            country: command.organisation.country,
            onboarding_channel: command.channel,
          })
          .execute();
      } catch (error) {
        mapDatabaseError(error);
      }

      const location = await this.locations.insert(trx, scope, command.firstLocation);
      return { organisationId, locationId: location.id };
    });
  }
}

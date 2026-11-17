import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { mapDatabaseError } from '../../common/database-errors';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import { applyTenantContext } from '../../database/tenant-context';
import { Clock } from '../../common/clock';
import { AuditWriter } from '../audit/audit-writer';
import { MembershipWriter } from '../authorization/membership-writer';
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
 * so validation, duplicate detection, the owner invitation (block B06) and
 * the organisation's audit event (block B07) exist once for every channel.
 *
 * Everything happens in one transaction: lock, duplicate check, organisation,
 * first location, owner invitation, audit event. A failure anywhere leaves
 * nothing behind.
 */
@Injectable()
export class OnboardingService {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(LocationRepository) private readonly locations: LocationRepository,
    @Inject(DUPLICATE_SIGNAL_SOURCES) private readonly sources: readonly DuplicateSignalSource[],
    @Inject(MembershipWriter) private readonly memberships: MembershipWriter,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {}

  async createOrganisation(input: CreateOrganisationCommand): Promise<CreatedOrganisation> {
    const command = CreateOrganisationCommand.parse(input);
    if (!this.database) throw new Error('DATABASE_URL is not configured');

    return this.database.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(${ONBOARDING_LOCK})`.execute(trx);

      const matches = await detectDuplicates(this.sources, trx, command);
      // Only a Guestit Admin with a written reason creates a suspected duplicate (DR-79 a).
      if (matches.length > 0 && !(command.duplicateReason && command.actorUserId)) {
        throw new PossibleDuplicateOrganisationError(matches);
      }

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

      // The owner is invited as organisation_admin of the whole organisation;
      // they set their password through the invitation (FEAT-002, block B27).
      const owner = await this.memberships.findRole(trx, organisationId, 'organisation_admin');
      if (!owner) throw new Error('the standard role organisation_admin is missing');
      await this.memberships.invite(
        trx,
        {
          organisationId,
          locationId: null,
          role: owner,
          email: command.ownerEmail,
          // Provisional until the owner accepts and chooses a name (register DR-45).
          name: command.ownerEmail.split('@')[0] || command.ownerEmail,
          locale: 'nl',
          invitedBy: command.actorUserId ?? null,
        },
        this.clock.now(),
      );
      // The signed-in Guestit Admin (block B27a), else the channel (seed, self-registration, import).
      await this.audit.tenant(
        trx,
        {
          organisationId,
          actorType: command.actorUserId ? 'staff' : 'system',
          actorId: command.actorUserId ?? null,
          action: 'organisation.created',
          entityType: 'organisation',
          entityId: organisationId,
          after: {
            name: command.organisation.name,
            slug: command.organisation.slug,
            country: command.organisation.country,
            channel: command.channel,
            firstLocationId: location.id,
            ...(matches.length > 0 ? { duplicateOf: matches } : {}),
          },
          ...(matches.length > 0 && command.duplicateReason ? { reason: command.duplicateReason.trim() } : {}),
        },
        this.clock.now(),
      );
      return { organisationId, locationId: location.id };
    });
  }
}

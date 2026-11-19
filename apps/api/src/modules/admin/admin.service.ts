import { CONVERTIBLE_TRIAL_STATES } from '@guestit/contracts';
import { Inject, Injectable } from '@nestjs/common';
import type {
  AdminLocation,
  AdminOrganisation,
  AdminPosConnection,
  CloseExternalLinkRequest,
  ConvertTrialRequest,
  CreateAdminOrganisationRequest,
  CreatedAdminOrganisation,
  CreateOrganisationFromExternalRequest,
  ExternalLink,
  ExternalRecord,
  ExternalSyncStatus,
  OpenSupportAccessRequest,
  ProposeExternalLinkRequest,
  SupportAccess,
  VerifyExternalLinkRequest,
} from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import { applyTenantContext } from '../../database/tenant-context';
import { AuditWriter } from '../audit/audit-writer';
import { PossibleDuplicateOrganisationError } from '../onboarding/duplicate-detection';
import { OnboardingService } from '../onboarding/onboarding.service';
import { posConnectionOf, type PosConnectionRow } from '../integrations/pos-connections.service';
import { ExternalDataService } from '../integrations/external-restaurant/external-data.service';

interface OrganisationRow {
  id: string;
  name: string;
  slug: string;
  country: string;
  onboarding_channel: string;
  created_at: Date;
  archived_at: Date | null;
  location_count: number;
  first_location_id: string | null;
  town: string | null;
  owner_email: string | null;
  owner_status: string | null;
  trial_state: string | null;
  trial_ends_at: Date | null;
  grace_ends_at: Date | null;
  deletion_due_at: Date | null;
  converted_at: Date | null;
  trial_version: number | null;
  duplicate_reason: string | null;
}

interface LocationRow {
  id: string;
  organisation_id: string;
  organisation_name: string;
  name: string;
  town: string;
  address_line: string | null;
  postal_code: string | null;
  phone: string | null;
  archived_at: Date | null;
}

interface LinkRow {
  id: string;
  organisation_id: string;
  organisation_name: string;
  location_id: string;
  location_name: string;
  location_town: string;
  location_address: string | null;
  external_restaurant_id: string;
  external_name: string;
  external_town: string | null;
  external_address: string | null;
  status: string;
  verified_at: Date | null;
  closed_at: Date | null;
  closed_reason: string | null;
  version: number;
  created_at: Date;
}

/** Postgres unique violation (the verified-record and open-link indexes). */
const UNIQUE_VIOLATION = '23505';
const isUniqueViolation = (error: unknown, index: string) =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: string }).code === UNIQUE_VIOLATION &&
  (error as { constraint?: string }).constraint === index;

const recordLinked = () =>
  ApiError.conflict('EXTERNAL_RECORD_LINKED', 'This external record is already verified for another location.');
const linkOpen = () =>
  ApiError.conflict('EXTERNAL_LINK_OPEN', 'This location already has a proposed or verified link.');

interface GrantRow {
  id: string;
  organisation_id: string;
  organisation_name: string;
  user_id: string;
  user_name: string;
  user_email: string;
  reason: string;
  granted_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
}

/**
 * The Guestit Admin console (block B27a; ADM-001; register DR-79): the
 * organisation list, creation through the one onboarding service (decision
 * B4) with the duplicate warning an admin may override with a reason, and
 * time-bound support access per organisation (decision B5). Cross-tenant
 * reads go through SECURITY DEFINER functions that return what the console
 * shows; writes to an organisation run in its tenant context. Every write is
 * audited; the routes require step-up.
 */
@Injectable()
export class AdminService {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(OnboardingService) private readonly onboarding: OnboardingService,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(ExternalDataService) private readonly external: ExternalDataService,
  ) {}

  private get db(): Database {
    if (!this.database) throw new Error('DATABASE_URL is not configured');
    return this.database;
  }

  async organisations(): Promise<AdminOrganisation[]> {
    const { rows } = await sql<OrganisationRow>`SELECT * FROM app_admin_organisations()`.execute(this.db);
    return rows.map(organisationOf);
  }

  /**
   * Converts a trial into a customer (block B28a; decision B5; register DR-11:
   * manual, no billing): `trial`, `grace`, `read_only` or (block B28b)
   * `deletion_scheduled` becomes `active` at once. Version-checked and audited; the route needs `trial.convert` and
   * step-up, so only a platform_admin converts.
   */
  async convertTrial(userId: string, organisationId: string, body: ConvertTrialRequest): Promise<AdminOrganisation> {
    const now = this.clock.now();
    await this.db.transaction().execute(async (trx) => {
      await applyTenantContext(trx, { organisationId });
      const current = await trx
        .selectFrom('trial_state')
        .select(['state', 'version'])
        .where('organisation_id', '=', organisationId)
        .forUpdate()
        .executeTakeFirst();
      if (!current) throw ApiError.notFound();
      if (current.version !== body.version) {
        throw ApiError.conflict('STALE_VERSION', 'The trial was changed by someone else; reload and try again.');
      }
      if (!(CONVERTIBLE_TRIAL_STATES as readonly string[]).includes(current.state)) {
        throw ApiError.conflict(
          'TRIAL_NOT_CONVERTIBLE',
          'Only an organisation in a trial, grace, read-only or deletion-scheduled period can be converted.',
        );
      }
      await trx
        .updateTable('trial_state')
        .set((eb) => ({ state: 'active', converted_at: now, converted_by: userId, version: eb('version', '+', 1) }))
        .where('organisation_id', '=', organisationId)
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId,
          actorType: 'staff',
          actorId: userId,
          action: 'trial.converted',
          entityType: 'organisation',
          entityId: organisationId,
          before: { state: current.state },
          after: { state: 'active' },
        },
        now,
      );
    });
    const organisation = (await this.organisations()).find((o) => o.id === organisationId);
    if (!organisation) throw ApiError.notFound();
    return organisation;
  }

  async createOrganisation(userId: string, body: CreateAdminOrganisationRequest): Promise<CreatedAdminOrganisation> {
    try {
      return await this.onboarding.createOrganisation({
        channel: 'admin',
        organisation: body.organisation,
        firstLocation: body.firstLocation,
        ownerEmail: body.ownerEmail,
        actorUserId: userId,
        ...(body.duplicateReason ? { duplicateReason: body.duplicateReason } : {}),
      });
    } catch (error) {
      throw await this.duplicateError(error);
    }
  }

  /**
   * Creates an organisation and its first location from an external record
   * (block B34; decision B4, third channel; DR-98 c). The record is read again
   * from the provider; the one onboarding service runs its duplicate check
   * (including the external record) and creates organisation, location and
   * owner invitation; in the same transaction the location gets the VAT and
   * Chamber of Commerce numbers, the link is created `verified` (audited) and
   * its first synchronisation is queued.
   */
  async createOrganisationFromExternal(
    userId: string,
    body: CreateOrganisationFromExternalRequest,
  ): Promise<CreatedAdminOrganisation> {
    const record = await this.external.record(body.externalRestaurantId);
    const now = this.clock.now();
    try {
      return await this.db.transaction().execute(async (trx) => {
        const created = await this.onboarding.createOrganisation(
          {
            channel: 'external_import',
            organisation: { name: record.name, slug: body.slug, country: record.country },
            firstLocation: {
              name: record.name,
              slug: body.slug,
              publicSlug: body.publicSlug,
              timezone: body.timezone,
              address: { line: record.street, postalCode: record.postcode, town: record.town, country: record.country },
              phone: record.phone,
              email: body.email ?? null,
            },
            ownerEmail: body.ownerEmail,
            externalReference: { system: 'external_restaurant', recordId: record.externalId },
            actorUserId: userId,
            ...(body.duplicateReason ? { duplicateReason: body.duplicateReason } : {}),
          },
          trx,
        );
        await trx
          .updateTable('location')
          .set({ vat_number: record.vatNumber, coc_number: record.cocNumber })
          .where('organisation_id', '=', created.organisationId)
          .where('id', '=', created.locationId)
          .execute();
        const link = await trx
          .insertInto('external_restaurant_link')
          .values({
            organisation_id: created.organisationId,
            location_id: created.locationId,
            external_restaurant_id: record.externalId,
            external_name: record.name,
            external_town: record.town,
            external_address: [record.street, record.postcode].filter(Boolean).join(', ') || null,
            status: 'verified',
            proposed_by: userId,
            verified_by: userId,
            verified_at: now,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await this.audit.tenant(
          trx,
          {
            organisationId: created.organisationId,
            locationId: created.locationId,
            actorType: 'staff',
            actorId: userId,
            action: 'externallink.verified',
            entityType: 'external_restaurant_link',
            entityId: link.id,
            after: { status: 'verified', externalRestaurantId: record.externalId, channel: 'external_import' },
          },
          now,
        );
        await this.external.enqueueSync(trx, { id: link.id, ...created });
        return created;
      });
    } catch (error) {
      if (isUniqueViolation(error, 'external_restaurant_link_verified_key')) throw recordLinked();
      throw await this.duplicateError(error);
    }
  }

  /** Records matching the query in the third-party system, each with the location it is verified for. */
  async searchExternalRecords(query: string): Promise<ExternalRecord[]> {
    const links = await this.externalLinks();
    const linked = new Map(links.filter((l) => l.status === 'verified').map((l) => [l.external.id, l.location.id]));
    return this.external.search(query, linked);
  }

  get externalSyncEnabled(): boolean {
    return this.external.enabled;
  }

  /** Onboarding's duplicate refusal as the console shows it (DR-79 a); any other error unchanged. */
  private async duplicateError(error: unknown): Promise<unknown> {
    if (!(error instanceof PossibleDuplicateOrganisationError)) return error;
    // The admin sees which organisations match, to invite or link instead, or to give a reason (DR-79 a).
    const known = new Map((await this.organisations()).map((o) => [o.id, o]));
    return ApiError.possibleDuplicate(
      error.matches.map((match) => ({
        organisationId: match.organisationId,
        name: known.get(match.organisationId)?.name ?? '',
        town: known.get(match.organisationId)?.town ?? null,
        signal: match.signal,
      })),
    );
  }

  /** One support user's access (support.access), or every one (support.manage). */
  async supportAccess(userId: string | null): Promise<SupportAccess[]> {
    const { rows } = await sql<GrantRow>`SELECT * FROM app_support_grants(${userId}, NULL)`.execute(this.db);
    return rows.map((row) => grantOf(row, this.clock.now()));
  }

  /** A support user opens access to one organisation: a reason and at most 8 hours (DR-79 b). */
  async openSupportAccess(userId: string, body: OpenSupportAccessRequest): Promise<SupportAccess> {
    const now = this.clock.now();
    const organisation = (await this.organisations()).find((o) => o.id === body.organisationId);
    if (!organisation || organisation.archived) throw ApiError.notFound();
    const live = (await this.supportAccess(userId)).find(
      (g) => g.organisationId === body.organisationId && g.status === 'live',
    );
    if (live) throw ApiError.conflict('SUPPORT_ACCESS_LIVE', 'You already have live access to this organisation.');
    const id = await this.db.transaction().execute(async (trx) => {
      await applyTenantContext(trx, { organisationId: body.organisationId });
      const expiresAt = new Date(now.getTime() + body.minutes * 60_000);
      const row = await trx
        .insertInto('support_access_grant')
        .values({
          organisation_id: body.organisationId,
          user_id: userId,
          reason: body.reason.trim(),
          granted_at: now,
          expires_at: expiresAt,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.write(trx, body.organisationId, userId, 'support.access_opened', row.id, {
        after: { expiresAt: expiresAt.toISOString(), minutes: body.minutes },
        reason: body.reason.trim(),
      });
      return row.id;
    });
    return this.grant(id);
  }

  /** Ends access early: one's own (`end`, support.access) or anyone's (`revoke`, support.manage). */
  async endSupportAccess(userId: string, id: string, how: 'end' | 'revoke'): Promise<SupportAccess> {
    const found = await this.grant(id).catch(() => null);
    if (!found || (how === 'end' && found.user.id !== userId)) throw ApiError.notFound();
    if (found.status !== 'live') {
      throw ApiError.conflict('SUPPORT_ACCESS_ENDED', 'This support access has already ended.');
    }
    const now = this.clock.now();
    await this.db.transaction().execute(async (trx) => {
      await applyTenantContext(trx, { organisationId: found.organisationId });
      await trx
        .updateTable('support_access_grant')
        .set({ revoked_at: now, revoked_by: userId })
        .where('id', '=', id)
        .where('revoked_at', 'is', null)
        .execute();
      await this.write(
        trx,
        found.organisationId,
        userId,
        how === 'end' ? 'support.access_ended' : 'support.access_revoked',
        id,
        { after: { endedAt: now.toISOString(), supportUserId: found.user.id } },
      );
    });
    return this.grant(id);
  }

  /** Every location of a live organisation, for the console's forms (organisation.read). */
  async locations(): Promise<AdminLocation[]> {
    const { rows } = await sql<LocationRow>`SELECT * FROM app_admin_locations()`.execute(this.db);
    return rows.map((row) => ({
      id: row.id,
      organisationId: row.organisation_id,
      organisationName: row.organisation_name,
      name: row.name,
      town: row.town,
      address: [row.address_line, row.postal_code].filter(Boolean).join(', ') || null,
      phone: row.phone,
      archived: row.archived_at !== null,
    }));
  }

  /** POS connection records of every organisation (integration.manage on a platform role). */
  async posConnections(): Promise<AdminPosConnection[]> {
    const { rows } = await sql<PosConnectionRow & { organisation_name: string; location_name: string }>`
      SELECT * FROM app_admin_pos_connections()
    `.execute(this.db);
    return rows.map((row) => ({
      ...posConnectionOf(row),
      organisationName: row.organisation_name,
      locationName: row.location_name,
    }));
  }

  /** Every external restaurant link (external_link.verify). */
  async externalLinks(): Promise<ExternalLink[]> {
    const { rows } = await sql<LinkRow>`SELECT * FROM app_admin_external_links(NULL)`.execute(this.db);
    return this.withSync(rows);
  }

  /** Adds each link's sync status (block B34). */
  private async withSync(rows: LinkRow[]): Promise<ExternalLink[]> {
    const statuses = await this.external.statuses(
      rows.map((row) => ({ id: row.id, status: row.status as ExternalLink['status'] })),
    );
    return rows.map((row) => linkOf(row, statuses.get(row.id)!));
  }

  /**
   * Proposes a link entered by hand (block B27b; ADM-002; DR-79 c): no
   * provider call (DR-02). A location has one open link; a record verified
   * for another location cannot be proposed again.
   */
  async proposeExternalLink(userId: string, body: ProposeExternalLinkRequest): Promise<ExternalLink> {
    const location = (await this.locations()).find((l) => l.id === body.locationId);
    if (!location || location.archived) throw ApiError.notFound();
    const all = await this.externalLinks();
    if (all.some((l) => l.location.id === body.locationId && (l.status === 'proposed' || l.status === 'verified'))) {
      throw linkOpen();
    }
    if (all.some((l) => l.external.id === body.externalRestaurantId && l.status === 'verified')) {
      throw recordLinked();
    }
    let id: string;
    try {
      id = await this.db.transaction().execute(async (trx) => {
        await applyTenantContext(trx, { organisationId: location.organisationId });
        const row = await trx
          .insertInto('external_restaurant_link')
          .values({
            organisation_id: location.organisationId,
            location_id: location.id,
            external_restaurant_id: body.externalRestaurantId,
            external_name: body.externalName,
            external_town: body.externalTown ?? null,
            external_address: body.externalAddress ?? null,
            proposed_by: userId,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await this.audit.tenant(
          trx,
          {
            organisationId: location.organisationId,
            locationId: location.id,
            actorType: 'staff',
            actorId: userId,
            action: 'externallink.proposed',
            entityType: 'external_restaurant_link',
            entityId: row.id,
            after: { status: 'proposed', externalRestaurantId: body.externalRestaurantId },
          },
          this.clock.now(),
        );
        return row.id;
      });
    } catch (error) {
      if (isUniqueViolation(error, 'external_restaurant_link_open_key')) throw linkOpen();
      throw error;
    }
    return this.externalLink(id);
  }

  /**
   * Verifies a proposed link, rejects it, or unlinks a verified one; only an
   * admin action makes a link `verified` (ADM-002). Version-checked; reject
   * and unlink need a written reason. Audited.
   */
  async decideExternalLink(
    userId: string,
    id: string,
    action: 'verify' | 'reject' | 'unlink',
    body: VerifyExternalLinkRequest | CloseExternalLinkRequest,
  ): Promise<ExternalLink> {
    const found = await this.externalLink(id);
    const from = action === 'unlink' ? 'verified' : 'proposed';
    const to = action === 'verify' ? 'verified' : action === 'reject' ? 'rejected' : 'unlinked';
    const reason = 'reason' in body ? body.reason.trim() : null;
    const now = this.clock.now();
    try {
      await this.db.transaction().execute(async (trx) => {
        await applyTenantContext(trx, { organisationId: found.organisationId });
        const current = await trx
          .selectFrom('external_restaurant_link')
          .select(['status', 'version'])
          .where('organisation_id', '=', found.organisationId)
          .where('id', '=', id)
          .forUpdate()
          .executeTakeFirst();
        if (!current) throw ApiError.notFound();
        if (current.version !== body.version) {
          throw ApiError.conflict('STALE_VERSION', 'The link was changed by someone else; reload and try again.');
        }
        if (current.status !== from) {
          throw ApiError.conflict('EXTERNAL_LINK_STATE', `Only a ${from} link can be changed this way.`);
        }
        await trx
          .updateTable('external_restaurant_link')
          .set((eb) => ({
            status: to,
            version: eb('version', '+', 1),
            ...(action === 'verify'
              ? { verified_by: userId, verified_at: now }
              : { closed_by: userId, closed_at: now, closed_reason: reason }),
          }))
          .where('id', '=', id)
          .execute();
        // A newly verified link synchronises at once instead of waiting for the hourly sweep (block B34).
        if (action === 'verify') {
          await this.external.enqueueSync(trx, {
            id,
            organisationId: found.organisationId,
            locationId: found.location.id,
          });
        }
        await this.audit.tenant(
          trx,
          {
            organisationId: found.organisationId,
            locationId: found.location.id,
            actorType: 'staff',
            actorId: userId,
            action: `externallink.${action === 'verify' ? 'verified' : action === 'reject' ? 'rejected' : 'unlinked'}`,
            entityType: 'external_restaurant_link',
            entityId: id,
            before: { status: current.status },
            after: { status: to, externalRestaurantId: found.external.id },
            ...(reason ? { reason } : {}),
          },
          now,
        );
      });
    } catch (error) {
      if (isUniqueViolation(error, 'external_restaurant_link_verified_key')) throw recordLinked();
      throw error;
    }
    return this.externalLink(id);
  }

  private async externalLink(id: string): Promise<ExternalLink> {
    const { rows } = await sql<LinkRow>`SELECT * FROM app_admin_external_links(${id})`.execute(this.db);
    if (!rows[0]) throw ApiError.notFound();
    return (await this.withSync(rows))[0]!;
  }

  private async grant(id: string): Promise<SupportAccess> {
    const { rows } = await sql<GrantRow>`SELECT * FROM app_support_grants(NULL, ${id})`.execute(this.db);
    if (!rows[0]) throw ApiError.notFound();
    return grantOf(rows[0], this.clock.now());
  }

  private async write(
    trx: Transaction<DB>,
    organisationId: string,
    userId: string,
    action: string,
    entityId: string,
    extra: { after: Record<string, unknown>; reason?: string },
  ): Promise<void> {
    await this.audit.tenant(
      trx,
      {
        organisationId,
        actorType: 'staff',
        actorId: userId,
        action,
        entityType: 'support_access_grant',
        entityId,
        after: extra.after,
        ...(extra.reason ? { reason: extra.reason } : {}),
      },
      this.clock.now(),
    );
  }
}

function organisationOf(row: OrganisationRow): AdminOrganisation {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    country: row.country,
    channel: row.onboarding_channel,
    createdAt: new Date(row.created_at).toISOString(),
    archived: row.archived_at !== null,
    locationCount: row.location_count,
    firstLocationId: row.first_location_id,
    town: row.town,
    owner:
      row.owner_email && (row.owner_status === 'invited' || row.owner_status === 'active')
        ? { email: row.owner_email, status: row.owner_status }
        : null,
    trial: {
      state: (row.trial_state ?? 'active') as AdminOrganisation['trial']['state'],
      trialEndsAt: iso(row.trial_ends_at),
      graceEndsAt: iso(row.grace_ends_at),
      deletionDueAt: iso(row.deletion_due_at),
      convertedAt: iso(row.converted_at),
      duplicateReason: row.duplicate_reason,
      version: row.trial_version ?? 1,
    },
  };
}

const iso = (value: Date | null) => (value ? new Date(value).toISOString() : null);

function linkOf(row: LinkRow, sync: ExternalSyncStatus): ExternalLink {
  return {
    id: row.id,
    organisationId: row.organisation_id,
    organisationName: row.organisation_name,
    location: {
      id: row.location_id,
      name: row.location_name,
      town: row.location_town,
      address: row.location_address || null,
    },
    external: {
      id: row.external_restaurant_id,
      name: row.external_name,
      town: row.external_town,
      address: row.external_address,
    },
    status: row.status as ExternalLink['status'],
    verifiedAt: iso(row.verified_at),
    closedAt: iso(row.closed_at),
    closedReason: row.closed_reason,
    version: row.version,
    createdAt: new Date(row.created_at).toISOString(),
    sync,
  };
}

function grantOf(row: GrantRow, now: Date): SupportAccess {
  const expires = new Date(row.expires_at);
  return {
    id: row.id,
    organisationId: row.organisation_id,
    organisationName: row.organisation_name,
    user: { id: row.user_id, name: row.user_name, email: row.user_email },
    reason: row.reason,
    grantedAt: new Date(row.granted_at).toISOString(),
    expiresAt: expires.toISOString(),
    revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null,
    status: row.revoked_at ? 'revoked' : expires.getTime() <= now.getTime() ? 'expired' : 'live',
  };
}

import { Inject, Injectable } from '@nestjs/common';
import type {
  AdminOrganisation,
  CreateAdminOrganisationRequest,
  CreatedAdminOrganisation,
  OpenSupportAccessRequest,
  SupportAccess,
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
}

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
  ) {}

  private get db(): Database {
    if (!this.database) throw new Error('DATABASE_URL is not configured');
    return this.database;
  }

  async organisations(): Promise<AdminOrganisation[]> {
    const { rows } = await sql<OrganisationRow>`SELECT * FROM app_admin_organisations()`.execute(this.db);
    return rows.map(organisationOf);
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
      if (!(error instanceof PossibleDuplicateOrganisationError)) throw error;
      // The admin sees which organisations match, to invite or link instead, or to give a reason (DR-79 a).
      const known = new Map((await this.organisations()).map((o) => [o.id, o]));
      throw ApiError.possibleDuplicate(
        error.matches.map((match) => ({
          organisationId: match.organisationId,
          name: known.get(match.organisationId)?.name ?? '',
          town: known.get(match.organisationId)?.town ?? null,
          signal: match.signal,
        })),
      );
    }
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

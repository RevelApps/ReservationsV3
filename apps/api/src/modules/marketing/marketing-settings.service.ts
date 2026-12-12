import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { MarketingSettings, MarketingVersionRequest, UpdateMarketingSettingsRequest } from '@guestit/contracts';
import {
  domainOf,
  marketingSettings,
  type MarketingSettingsRow,
  NOTIFICATION_LOCALES,
  ownAddressProblem,
  selectSender,
  type SenderDomainVerifier,
} from '@guestit/backend';
import { randomBytes } from 'node:crypto';
import type { Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { MARKETING_FROM, type MarketingSenderConfig, SENDER_DOMAIN, verificationUnavailable } from './marketing.config';

/**
 * The organisation's marketing settings (FEAT-026; DR-175): the sender — by
 * default Guestit's no-reply address with "<restaurant> via Guestit", or the
 * organisation's own address once the e-mail adapter verified its domain —
 * the reply-to, the footer address, the quiet hours, the frequency cap, the
 * attribution window, the approval step and soft opt-in (off). One row per
 * organisation; no row = the defaults (version 0). Every change is audited
 * (without the addresses: they are business data, but the audit keeps the
 * shape only) and version-checked.
 */
@Injectable()
export class MarketingSettingsService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(MARKETING_FROM) private readonly sender: MarketingSenderConfig,
    @Inject(SENDER_DOMAIN) private readonly verifier: SenderDomainVerifier,
  ) {
    super(database);
  }

  /** At a location: the sender shows that location's name; at organisation level the organisation's. */
  get(scope: TenantContext): Promise<MarketingSettings> {
    return this.inScope(scope, async (trx) => {
      const settings = await marketingSettings(trx, scope.organisationId);
      return this.toSettings(settings, await this.senderName(trx, scope));
    });
  }

  update(scope: TenantContext, body: UpdateMarketingSettingsRequest, actor: AuditActor): Promise<MarketingSettings> {
    return this.inScope(scope, async (trx) => {
      const before = await marketingSettings(trx, scope.organisationId, true);
      if (before.version !== body.version) {
        throw ApiError.conflict('STALE_VERSION', 'The settings were changed by someone else; reload and try again.');
      }
      const address = body.ownFromAddress?.trim().toLowerCase() ?? null;
      if (address) {
        const problem = ownAddressProblem(address, this.sender.fromAddress);
        if (problem) {
          throw new ApiError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'validation',
            problem === 'freemail' ? 'MARKETING_FREEMAIL_ADDRESS' : 'MARKETING_GUESTIT_ADDRESS',
            problem === 'freemail'
              ? 'An address at a free e-mail service cannot be connected; use an address at your own domain.'
              : 'A Guestit address cannot be connected as your own.',
            [
              {
                field: 'ownFromAddress',
                code: problem === 'freemail' ? 'MARKETING_FREEMAIL_ADDRESS' : 'MARKETING_GUESTIT_ADDRESS',
              },
            ],
          );
        }
      }
      // A new or changed address starts unverified with a token of its own; the same address keeps its state.
      const same = address !== null && address === before.ownFromAddress;
      const own = !address
        ? { own_from_address: null, own_domain: null, own_domain_token: null, own_domain_status: 'none' }
        : same
          ? {}
          : {
              own_from_address: address,
              own_domain: domainOf(address),
              own_domain_token: randomBytes(12).toString('hex'),
              own_domain_status: 'pending',
            };
      const resetChecks = !address || !same ? { own_domain_checked_at: null, own_domain_verified_at: null } : {};
      const now = this.clock.now();
      const columns = {
        reply_to: body.replyTo?.trim().toLowerCase() ?? null,
        footer_address: body.footerAddress,
        quiet_start: body.quietStart,
        quiet_end: body.quietEnd,
        frequency_cap: body.frequencyCap,
        frequency_days: body.frequencyDays,
        attribution_days: body.attributionDays,
        approval_required: body.approvalRequired,
        soft_opt_in: body.softOptIn,
        updated_at: now,
        updated_by: actor.actorId,
        ...own,
        ...resetChecks,
      };
      if (before.version === 0) {
        // Two first saves at once: the second hits the primary key and is answered as stale.
        const made = await trx
          .insertInto('marketing_settings')
          .values({ organisation_id: scope.organisationId, ...columns })
          .onConflict((oc) => oc.column('organisation_id').doNothing())
          .returning('organisation_id')
          .executeTakeFirst();
        if (!made) {
          throw ApiError.conflict('STALE_VERSION', 'The settings were changed by someone else; reload and try again.');
        }
      } else {
        await trx
          .updateTable('marketing_settings')
          .set((eb) => ({ ...columns, version: eb('version', '+', 1) }))
          .where('organisation_id', '=', scope.organisationId)
          .execute();
      }
      const after = await marketingSettings(trx, scope.organisationId);
      await this.write(trx, scope, actor, 'marketing_settings.update', shape(before), shape(after));
      return this.toSettings(after, await this.senderName(trx, scope));
    });
  }

  /** "Verify": asks the e-mail adapter whether the DNS records are in place; only a verified address is used. */
  verify(scope: TenantContext, body: MarketingVersionRequest, actor: AuditActor): Promise<MarketingSettings> {
    if (!this.verifier.available) throw verificationUnavailable();
    return this.inScope(scope, async (trx) => {
      const before = await marketingSettings(trx, scope.organisationId, true);
      if (before.version !== body.version) {
        throw ApiError.conflict('STALE_VERSION', 'The settings were changed by someone else; reload and try again.');
      }
      if (!before.ownFromAddress || !before.ownDomain || !before.ownDomainToken) {
        throw ApiError.conflict('MARKETING_NO_OWN_ADDRESS', 'Enter your own sender address first.');
      }
      const status = await this.verifier.check(before.ownDomain, before.ownDomainToken);
      const now = this.clock.now();
      await trx
        .updateTable('marketing_settings')
        .set((eb) => ({
          own_domain_status: status,
          own_domain_checked_at: now,
          own_domain_verified_at: status === 'verified' ? (before.ownDomainVerifiedAt ?? now) : null,
          updated_at: now,
          updated_by: actor.actorId,
          version: eb('version', '+', 1),
        }))
        .where('organisation_id', '=', scope.organisationId)
        .execute();
      const after = await marketingSettings(trx, scope.organisationId);
      await this.write(trx, scope, actor, 'marketing_settings.verify', shape(before), shape(after));
      return this.toSettings(after, await this.senderName(trx, scope));
    });
  }

  private async senderName(trx: Transaction<DB>, scope: TenantContext): Promise<string> {
    if (scope.locationId) {
      const location = await trx
        .selectFrom('location')
        .select('name')
        .where('organisation_id', '=', scope.organisationId)
        .where('id', '=', scope.locationId)
        .executeTakeFirst();
      if (!location) throw ApiError.notFound();
      return location.name;
    }
    const organisation = await trx
      .selectFrom('organisation')
      .select('name')
      .where('id', '=', scope.organisationId)
      .executeTakeFirstOrThrow();
    return organisation.name;
  }

  private toSettings(row: MarketingSettingsRow, restaurant: string): MarketingSettings {
    const via = NOTIFICATION_LOCALES.nl.layout.from.replace('{restaurant}', restaurant);
    return {
      sender: selectSender(row, restaurant, this.sender.fromAddress, via.replace(/["\r\n<>]/g, '')),
      defaultFromAddress: this.sender.fromAddress,
      ownAddress:
        row.ownFromAddress && row.ownDomain && row.ownDomainToken
          ? {
              address: row.ownFromAddress,
              domain: row.ownDomain,
              status: row.ownDomainStatus,
              checkedAt: row.ownDomainCheckedAt?.toISOString() ?? null,
              verifiedAt: row.ownDomainVerifiedAt?.toISOString() ?? null,
              records: this.verifier.records(row.ownDomain, row.ownDomainToken),
            }
          : null,
      verificationAvailable: this.verifier.available,
      replyTo: row.replyTo,
      footerAddress: row.footerAddress,
      quietStart: row.quietStart,
      quietEnd: row.quietEnd,
      frequencyCap: row.frequencyCap,
      frequencyDays: row.frequencyDays,
      ratePerMinute: row.ratePerMinute,
      attributionDays: row.attributionDays,
      approvalRequired: row.approvalRequired,
      softOptIn: row.softOptIn,
      openTracking: row.openTracking,
      version: row.version,
    };
  }

  private async write(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    action: string,
    before: object,
    after: object,
  ) {
    await this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: scope.locationId ?? null,
        ...actor,
        action,
        entityType: 'marketing_settings',
        entityId: scope.organisationId,
        before: before as Record<string, unknown>,
        after: after as Record<string, unknown>,
      },
      this.clock.now(),
    );
  }
}

/** What the audit keeps of a change: the switches and numbers, and whether an address is set — never the address. */
function shape(row: MarketingSettingsRow) {
  return {
    replyToSet: row.replyTo !== null,
    footerAddressSet: row.footerAddress !== null,
    ownAddressSet: row.ownFromAddress !== null,
    ownDomainStatus: row.ownDomainStatus,
    quietStart: row.quietStart,
    quietEnd: row.quietEnd,
    frequencyCap: row.frequencyCap,
    frequencyDays: row.frequencyDays,
    attributionDays: row.attributionDays,
    approvalRequired: row.approvalRequired,
    softOptIn: row.softOptIn,
    version: row.version,
  };
}

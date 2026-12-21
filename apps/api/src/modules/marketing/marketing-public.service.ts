import { Inject, Injectable } from '@nestjs/common';
import type { Locale, MarketingChannel, PublicUnsubscribe } from '@guestit/contracts';
import { campaignTarget, maskEmail, maskPhone, parseCta, sha256 } from '@guestit/backend';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import { AuditWriter, GUEST_ACTOR } from '../audit/audit-writer';
import type { CampaignScope, MarketingScope } from '../public-booking/public-scope';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { WidgetAssetsService } from '../widget-design/widget-assets.service';

const LOCALES: readonly Locale[] = ['nl', 'en', 'de', 'fr'];

/**
 * The public side of a campaign e-mail (FEAT-026 § 7, § 8; DR-166): the
 * unsubscribe page and its one-click POST (RFC 8058), the button's click and
 * the campaign image. No session: the scope comes from the e-mail's link
 * token (or, for the image, the campaign id) through SECURITY DEFINER
 * lookups; everything after runs in that tenant context.
 *
 * Unsubscribing records a consent event (marketing, granted false, source
 * `unsubscribe`) for the organisation — every location's marketing e-mail
 * stops — on the guest the profile was merged into, if it was. A second
 * unsubscribe records nothing. The audit names the guest, never the address.
 *
 * P2 (DR-176): the opt-out link of a campaign SMS (/u/<token>) uses the same
 * page and the same confirmation and shows the masked phone number. Product
 * owner decision 2026-12-12 (DR-176 question 2): it records a marketing-SMS
 * consent event (marketing_sms, granted false, source `unsubscribe`), so only
 * marketing SMS stop — booking confirmations and reminders keep arriving. A
 * STOP reply to the shared number still withdraws every SMS (sms; B36).
 */
@Injectable()
export class MarketingPublicService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(WidgetAssetsService) private readonly assets: WidgetAssetsService,
  ) {
    super(database);
  }

  /**
   * The page (DR-175 i, changed 2026-12-12): reads only. Link scanners in mail
   * filters open every link, so opening never unsubscribes; the guest confirms
   * with the button (POST).
   */
  view(scope: MarketingScope, token: string): Promise<PublicUnsubscribe> {
    return this.inScope(tenant(scope), async (trx) => {
      const recipient = await this.recipient(trx, scope);
      const channel = channelOf(recipient.channel);
      const guestId = recipient.guest_id ? await liveGuest(trx, scope.organisationId, recipient.guest_id) : null;
      // Codex review of 14851207, point 2: the state of the contact the message went to, as the button reads it.
      const granted = guestId
        ? await latest(
            trx,
            scope.organisationId,
            guestId,
            kindOf(channel),
            channel,
            await contactKeyOf(trx, scope.organisationId, token),
          )
        : null;
      return {
        restaurant: recipient.restaurant,
        addressMasked: guestId ? await maskedAddress(trx, scope.organisationId, guestId, channel, token) : null,
        channel,
        language: language(recipient.language),
        // Codex review of 796b08d2, point 2 (GDPR): unsubscribing is always possible. "Unsubscribed" only after an
        // explicit no for this contact; without any event (a soft opt-in recipient, a yes on a profile merged away
        // since) the guest gets the button. A test to staff has no guest: nothing to unsubscribe.
        state: guestId !== null && granted !== false ? 'subscribed' : 'unsubscribed',
      };
    });
  }

  unsubscribe(scope: MarketingScope, token: string): Promise<PublicUnsubscribe> {
    return this.inScope(tenant(scope), async (trx) => {
      const recipient = await this.recipient(trx, scope, true);
      const channel = channelOf(recipient.channel);
      // DR-176 (product owner, 2026-12-12): an SMS opt-out link withdraws marketing SMS only — booking SMS keep
      // coming (a STOP reply, by contrast, withdraws every SMS: B36); an e-mail link withdraws marketing e-mail.
      const kind = kindOf(channel);
      const now = this.clock.now();
      // A test went to a staff member: nothing to withdraw, the page still answers.
      const guestId = recipient.guest_id ? await liveGuest(trx, scope.organisationId, recipient.guest_id) : null;
      // DR-194 (j), Codex review of 9ce42f96, point 3: the opt-out is for the address or number the message went
      // to (kept on its token), also after the profile's contact changed; a token from before has none, then it
      // binds the profile only (Codex review of 796b08d2, point 1). Recorded unless the guest's own latest event for
      // it on the profile is a no already.
      const contactKey = guestId ? await contactKeyOf(trx, scope.organisationId, token) : null;
      if (guestId && (await latest(trx, scope.organisationId, guestId, kind, channel, contactKey)) !== false) {
        await trx
          .insertInto('consent_event')
          .values({
            organisation_id: scope.organisationId,
            guest_id: guestId,
            kind,
            granted: false,
            source: 'unsubscribe',
            recorded_by: null,
            occurred_at: now,
            email_key: channel === 'sms' ? null : contactKey,
            phone_key: channel === 'sms' ? contactKey : null,
          })
          .execute();
        await this.audit.tenant(
          trx,
          {
            organisationId: scope.organisationId,
            locationId: scope.locationId,
            ...GUEST_ACTOR,
            action: 'guest.consent_withdrawn',
            entityType: 'guest',
            entityId: guestId,
            after: { kind, granted: false, source: 'unsubscribe', campaignId: recipient.campaign_id },
          },
          now,
        );
      }
      if (!recipient.unsubscribed_at) {
        await trx
          .updateTable('marketing_recipient')
          .set({ unsubscribed_at: now })
          .where('location_id', '=', scope.locationId)
          .where('id', '=', scope.recipientId)
          .execute();
      }
      await trx
        .updateTable('marketing_unsubscribe_token')
        .set({ used_at: now })
        .where('token_hash', '=', sha256(token))
        .where('used_at', 'is', null)
        .execute();
      return {
        restaurant: recipient.restaurant,
        addressMasked: guestId ? await maskedAddress(trx, scope.organisationId, guestId, channel, token) : null,
        channel,
        language: language(recipient.language),
        state: 'unsubscribed',
      };
    });
  }

  /** The button: the click is counted once, then the guest goes to the booking page (or the shop) with the campaign. */
  click(scope: MarketingScope): Promise<string> {
    return this.inScope(tenant(scope), async (trx) => {
      const row = await trx
        .selectFrom('marketing_recipient as r')
        .innerJoin('marketing_campaign as c', (join) =>
          join.onRef('c.id', '=', 'r.campaign_id').onRef('c.location_id', '=', 'r.location_id'),
        )
        .innerJoin('location as l', 'l.id', 'r.location_id')
        .select(['r.id', 'r.clicked_at', 'r.guest_id', 'c.id as campaign_id', 'c.cta', 'l.public_slug'])
        .where('r.location_id', '=', scope.locationId)
        .where('r.id', '=', scope.recipientId)
        .executeTakeFirst();
      if (!row) throw ApiError.notFound();
      if (!row.clicked_at && row.guest_id) {
        await trx
          .updateTable('marketing_recipient')
          .set({ clicked_at: this.clock.now() })
          .where('location_id', '=', scope.locationId)
          .where('id', '=', row.id)
          .where('clicked_at', 'is', null)
          .execute();
      }
      const base = (process.env.PUBLIC_BOOKING_BASE_URL ?? '').replace(/\/+$/, '');
      return campaignTarget(base, row.public_slug, row.campaign_id, parseCta(row.cta));
    });
  }

  /** The campaign's image (clean, of this location), the same for every recipient. */
  async image(scope: CampaignScope) {
    const assetId = await this.inScope(tenant(scope), async (trx) => {
      const row = await trx
        .selectFrom('marketing_campaign')
        .select('image_asset_id')
        .where('location_id', '=', scope.locationId)
        .where('id', '=', scope.campaignId)
        .executeTakeFirst();
      return row?.image_asset_id ?? null;
    });
    if (!assetId) throw ApiError.notFound();
    return this.assets.voucherContent(tenant(scope), assetId);
  }

  private async recipient(trx: Transaction<DB>, scope: MarketingScope, lock = false) {
    let query = trx
      .selectFrom('marketing_recipient as r')
      .innerJoin('location as l', 'l.id', 'r.location_id')
      .innerJoin('marketing_campaign as c', (join) =>
        join.onRef('c.id', '=', 'r.campaign_id').onRef('c.location_id', '=', 'r.location_id'),
      )
      .select([
        'r.id',
        'r.guest_id',
        'r.campaign_id',
        'r.language',
        'r.unsubscribed_at',
        'c.channel',
        'l.name as restaurant',
      ])
      .where('r.organisation_id', '=', scope.organisationId)
      .where('r.location_id', '=', scope.locationId)
      .where('r.id', '=', scope.recipientId);
    if (lock) query = query.forUpdate(['r']);
    const row = await query.executeTakeFirst();
    if (!row) throw ApiError.notFound();
    return row;
  }
}

const tenant = (scope: { organisationId: string; locationId: string }) => ({
  organisationId: scope.organisationId,
  locationId: scope.locationId,
});

const language = (value: string): Locale => (LOCALES.includes(value as Locale) ? (value as Locale) : 'nl');

/** The profile a merged guest now lives in (one step is enough: merges point at the surviving profile). */
async function liveGuest(trx: Transaction<DB>, organisationId: string, guestId: string): Promise<string | null> {
  const guest = await trx
    .selectFrom('guest')
    .select(['id', 'merged_into_id', 'anonymised_at'])
    .where('organisation_id', '=', organisationId)
    .where('id', '=', guestId)
    .executeTakeFirst();
  if (!guest || guest.anonymised_at) return null;
  return guest.merged_into_id ?? guest.id;
}

const channelOf = (value: string): MarketingChannel => (value === 'sms' ? 'sms' : 'email');
/** DR-176 (2026-12-12): the SMS link withdraws marketing SMS only; the e-mail link marketing e-mail. */
const kindOf = (channel: MarketingChannel): ConsentKindRow => (channel === 'sms' ? 'marketing_sms' : 'marketing');
type ConsentKindRow = 'marketing' | 'marketing_sms';

/** The guest's address (P2: the phone number of an SMS), masked, so the guest recognises whose it is (DR-74 f). */
async function maskedAddress(
  trx: Transaction<DB>,
  organisationId: string,
  guestId: string,
  channel: MarketingChannel,
  token: string,
): Promise<string | null> {
  // The lead, 2026-12-21: only while the profile still has the contact the message went to; after a change the
  // holder of the old address sees nothing of the new one (the page then says "your e-mail address").
  const guest = await trx
    .selectFrom('guest as g')
    .select(['g.email', 'g.phone'])
    .where('g.organisation_id', '=', organisationId)
    .where('g.id', '=', guestId)
    // Codex review of 796b08d2, point 1: only on a positive match; a link without a contact shows none.
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom('marketing_unsubscribe_token as t')
          .select('t.token_hash')
          .where('t.organisation_id', '=', organisationId)
          .where('t.token_hash', '=', sha256(token))
          .where(
            sql<boolean>`t.contact_key = ${
              channel === 'sms' ? sql`consent_phone_key(g.phone)` : sql`consent_email_key(g.email_key)`
            }`,
          ),
      ),
    )
    .executeTakeFirst();
  if (channel === 'sms') return guest?.phone ? maskPhone(guest.phone) : null;
  return guest?.email ? maskEmail(guest.email) : null;
}

/**
 * The key of the address or number the message went to (kept on its token; DR-194 (j), Codex review of
 * 9ce42f96, point 3); NULL for a token from before the key.
 */
async function contactKeyOf(trx: Transaction<DB>, organisationId: string, token: string): Promise<string | null> {
  const minted = await trx
    .selectFrom('marketing_unsubscribe_token')
    .select('contact_key')
    .where('organisation_id', '=', organisationId)
    .where('token_hash', '=', sha256(token))
    .executeTakeFirst();
  // Codex review of 796b08d2, point 1: a link from before has no contact; its opt-out then binds its own profile
  // only (guest_id), never the profile's current contact, which the message may not have gone to.
  return minted?.contact_key ?? null;
}

/** The profile's latest event of this kind; with a contact, only the events for that contact (unsubscribe). */
async function latest(
  trx: Transaction<DB>,
  organisationId: string,
  guestId: string,
  kind: ConsentKindRow,
  channel?: MarketingChannel,
  contactKey?: string | null,
): Promise<boolean | null> {
  let query = trx
    .selectFrom('consent_event')
    .select('granted')
    .where('organisation_id', '=', organisationId)
    .where('guest_id', '=', guestId)
    .where('kind', '=', kind);
  // A withdrawal that binds only this profile (contact_changed, an import's rollback) does not stand in for the
  // guest's own opt-out of the contact (Codex review of 9ce42f96, point 3).
  if (contactKey) {
    query = query
      .where(channel === 'sms' ? 'phone_key' : 'email_key', '=', contactKey)
      .where('source', 'not in', ['contact_changed', 'import_rollback']);
  }
  const row = await query.orderBy('occurred_at', 'desc').orderBy('created_at', 'desc').limit(1).executeTakeFirst();
  return row ? row.granted : null;
}

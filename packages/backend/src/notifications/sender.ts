import {
  DEFAULT_MARKETING_FROM_ADDRESS,
  formatGiftCardCode,
  isMobileNumber,
  smsCount,
  rewardCount,
  rewardTotal,
  type JobScope,
  type NotificationLocale,
  type NotificationTemplateKey,
  localeTag,
} from '@guestit/contracts';
import type { Logger } from '@guestit/observability/node';
import { sql, type Transaction } from 'kysely';
import { randomBytes } from 'node:crypto';
import type { Database } from '../database/database.ts';
import type { DB } from '../database/db.generated.ts';
import { withTenantContext } from '../database/tenant-context.ts';
import { JOBS } from '../jobs/catalogue.ts';
import type { JobQueue } from '../jobs/queue.ts';
import { sha256 } from '../links/links.ts';
import {
  emailLayout,
  MESSAGES_WITH_ACTIONS,
  publicImageUrl,
  publishedEmailDesign,
  type GiftCardTemplate,
} from './email-design.ts';
import { toLocal } from '../time/time.ts';
import {
  EmailDeliveryOffError,
  type MailMessage,
  type MailTransport,
  noSmsTransport,
  type SmsTransport,
} from '../email/transport.ts';
import { REMINDER_MAX_LEAD_MS } from './intents.ts';
import { hasSms, renderMessage, renderReplySms, renderSms, type MessageValues } from './render.ts';
import { effectiveTemplate } from './templates.ts';
import {
  addressNoes,
  consentFacts,
  consentFactsOf,
  marketingSettings,
  numberNoes,
  onAddressKey,
  onNumberKey,
} from '../marketing/audience.ts';
import {
  campaignImageUrl,
  contentFor,
  renderCampaign,
  renderCampaignSms,
  smsContentFor,
  smsOptOutUrl,
} from '../marketing/message.ts';
import { recordSmsUsage } from './sms-usage.ts';
import { mayMarket, mintMarketingToken, selectSender, unsubscribeHeaders } from '../marketing/rules.ts';
import { openValue } from '../crypto/sealed.ts';
import { CmRejectedError } from './cm-sms.ts';
import { ROLLED_BACK } from '../imports/consent.ts';
import {
  voucherImageUrl,
  voucherLinkBinding,
  voucherMessage,
  voucherPageUrl,
  voucherQrUrl,
  type VoucherKind,
} from '../gift-cards/voucher.ts';

export interface NotificationSenderOptions {
  /** PUBLIC_BOOKING_BASE_URL: where the guest's manage link leads. */
  publicBaseUrl: string;
  now: () => Date;
  /** Block B36: the SMS provider; without one every SMS is logged as `sms_unavailable`. */
  sms?: SmsTransport;
  /**
   * FEAT-025 (DR-168): the key derived from ENCRYPTION_KEY that opens the
   * sealed gift card codes and voucher links; without it a voucher e-mail is
   * skipped (`code_unavailable`) and staff can resend it once it is set.
   */
  encryptionKey?: Buffer | null;
  /** FEAT-026 (DR-175): MARKETING_FROM_ADDRESS, the default sender of campaign e-mails (book@guestit.nl). */
  marketingFromAddress?: string;
}

export type SendOutcome = 'sent' | 'skipped' | 'already_done';

type Skip = { skip: 'no_address' | 'stale' };
type Ready = {
  to: string | null;
  phone: string | null;
  guestId: string | null;
  replyTo: string | null;
  values: MessageValues & { restaurant: string };
  link?: LinkPlan;
};
/** FEAT-024 P10 (DR-161 af): how long a review request's link opens the review page. */
export const REVIEW_LINK_DAYS = 30;

interface LinkPlan {
  reservationId: string;
  expiresAt: Date;
}

const MINUTE = 60_000;

/** A short class of a send failure for the log; never the provider's text (it may hold the address). */
export function sendErrorCode(error: unknown): string {
  if (error instanceof EmailDeliveryOffError) return 'provider_not_configured';
  // FEAT-026 P2: CM.com refused the message itself (number, sender, balance); retrying does not help.
  if (error instanceof CmRejectedError) return 'provider_rejected';
  const message = error instanceof Error ? error.message : '';
  return /^5\d\d\b/.test(message) ? 'provider_rejected' : 'provider_unavailable';
}

/**
 * Sends one guest message (block B22b; DR-74), as the tenant job
 * `notification.send`. One transaction in the message's tenant scope: the row
 * is locked (after its reservation, see `send`), the message is checked to be still current (a cancelled booking
 * gets no reminder), the manage link is minted (its own token, DR-74 b), the
 * e-mail goes out and the row is marked sent. A failure rolls all of that
 * back — no token survives — and is recorded on the row in a second
 * transaction (attempts, error class; `failed` after the last retry), then
 * rethrown so the job retries with backoff. The reservation itself is never
 * touched (decision B7). Sending twice after a crash between the provider's
 * answer and the commit is possible (at least once); that copy's link does
 * not work, because its token was rolled back.
 */
export class NotificationSender {
  constructor(
    private readonly db: Database,
    private readonly transport: MailTransport | null,
    private readonly options: NotificationSenderOptions,
  ) {}

  async deliver(scope: JobScope, notificationId: string, attempt: number): Promise<SendOutcome> {
    if (!scope.locationId) throw new Error('notification.send needs a location scope');
    const tenant = { organisationId: scope.organisationId, locationId: scope.locationId };
    const now = this.options.now();
    try {
      return await withTenantContext(this.db, tenant, (trx) => this.send(trx, tenant, notificationId, now));
    } catch (error) {
      // A message the provider refused is failed at once: the retries would be refused the same way.
      const last = attempt >= JOBS.notificationSend.retry.retryLimit || error instanceof CmRejectedError;
      await withTenantContext(this.db, tenant, (trx) =>
        trx
          .updateTable('notification')
          .set((eb) => ({
            attempts: eb('attempts', '+', 1),
            last_attempt_at: now,
            error_code: sendErrorCode(error),
            ...(last ? { status: 'failed' } : {}),
          }))
          .where('location_id', '=', tenant.locationId)
          .where('id', '=', notificationId)
          .where('status', '=', 'queued')
          .execute(),
      );
      throw error;
    }
  }

  private async send(
    trx: Transaction<DB>,
    tenant: { organisationId: string; locationId: string },
    id: string,
    now: Date,
  ): Promise<SendOutcome> {
    // Lock order: the reservation first, then its message, as every reservation writer does (it locks the
    // reservation, then drops or plans its messages). The manage link below inserts a token whose foreign key
    // takes FOR KEY SHARE on the reservation; taken after the message's lock, that crossed a staff cancel
    // holding the reservation and waiting for this message: a deadlock, and a 500 on the cancel.
    const head = await trx
      .selectFrom('notification')
      .select('reservation_id')
      .where('location_id', '=', tenant.locationId)
      .where('id', '=', id)
      .executeTakeFirst();
    if (head?.reservation_id) {
      await trx
        .selectFrom('reservation')
        .select('id')
        .where('location_id', '=', tenant.locationId)
        .where('id', '=', head.reservation_id)
        .forKeyShare()
        .execute();
    }
    const row = await trx
      .selectFrom('notification')
      .selectAll()
      .where('location_id', '=', tenant.locationId)
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw new Error('notification not found');
    if (row.status !== 'queued') return 'already_done';
    const sms = row.channel === 'sms';
    const smsTransport = this.options.sms ?? noSmsTransport;
    if (sms && !smsTransport.available) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'sms_unavailable' });
      return 'skipped';
    }
    const locale = row.language as NotificationLocale;
    // FEAT-017 (DR-155): a staff reply carries staff's own text, not a template.
    if (row.template === 'staff_reply') return this.sendReply(trx, tenant, id, locale, smsTransport, now);
    // FEAT-025 (DR-168): the voucher e-mail of a gift card, with its code opened from the sealed copy.
    if (row.template === 'gift_card_voucher' || row.template === 'gift_card_expiry_reminder') {
      return this.sendVoucher(trx, tenant, id, row.gift_card_id!, locale, now, row.template);
    }
    // FEAT-026 (DR-165, DR-175): a campaign e-mail on the marketing stream.
    if (row.template === 'marketing_campaign') {
      return this.sendCampaign(trx, tenant, id, row.marketing_recipient_id!, locale, now);
    }
    const template = row.template as NotificationTemplateKey;
    const prepared = row.reservation_id
      ? await this.forReservation(
          trx,
          tenant.locationId,
          row.reservation_id,
          template,
          new Date(row.due_at),
          now,
          locale,
        )
      : await this.forWaitlist(trx, tenant.locationId, row.waitlist_entry_id!, now, locale);
    if ('skip' in prepared) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: prepared.skip });
      return 'skipped';
    }
    if (sms) return this.sendSms(trx, tenant, id, template, locale, prepared, smsTransport, now);
    if (!prepared.to) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'no_address' });
      return 'skipped';
    }
    if (!this.transport) throw new EmailDeliveryOffError();

    const text = await effectiveTemplate(trx, tenant.organisationId, tenant.locationId, template, locale);
    const values = { ...prepared.values };
    // FEAT-022: messages with the Change and Cancel buttons always get a link; one token per message (DR-74 b).
    // FEAT-024 P10 (DR-161 af): the review request carries the guest's review page.
    // ZC item 6: the proposal is accepted from the manage page, so it always carries the link.
    const needsLink =
      text.body.includes('{link}') ||
      MESSAGES_WITH_ACTIONS.includes(template) ||
      template === 'review_request' ||
      template === 'time_proposal';
    const link = prepared.link && needsLink ? await this.manageLink(trx, tenant, prepared.link, now) : null;
    if (link) values.link = link;
    const published = await publishedEmailDesign(trx, tenant.locationId);
    const layout = emailLayout({
      design: published.design,
      locale,
      template,
      imageUrl: (assetId) => publicImageUrl(this.options.publicBaseUrl, published.slug, assetId),
      manageLink: link,
    });
    const rendered = renderMessage(locale, text, values, layout, template);
    const message: MailMessage = {
      to: prepared.to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      fromName: rendered.fromName,
      ...(prepared.replyTo ? { replyTo: prepared.replyTo } : {}),
    };
    const sent = await this.transport.send(message);
    await this.markSent(trx, tenant.locationId, id, now, this.transport.provider ?? 'smtp', sent?.messageId ?? null);
    return 'sent';
  }

  /**
   * Block B36 (DR-100): one SMS. Sent only while the location's switch is on
   * and the guest has not opted out (b); the built-in short text with the
   * manage link where the message has one.
   */
  private async sendSms(
    trx: Transaction<DB>,
    tenant: { organisationId: string; locationId: string },
    id: string,
    template: NotificationTemplateKey,
    locale: NotificationLocale,
    prepared: Ready,
    transport: SmsTransport,
    now: Date,
  ): Promise<SendOutcome> {
    const location = await trx
      .selectFrom('location')
      .select('sms_enabled')
      .where('id', '=', tenant.locationId)
      .executeTakeFirstOrThrow();
    if (!location.sms_enabled || !hasSms(template)) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'turned_off' });
      return 'skipped';
    }
    if (!prepared.phone) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'no_address' });
      return 'skipped';
    }
    if (await smsOptedOut(trx, tenant.organisationId, prepared.phone, prepared.guestId)) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'opted_out' });
      return 'skipped';
    }
    const values = { ...prepared.values };
    if (prepared.link) values.link = await this.manageLink(trx, tenant, prepared.link, now);
    const sent = await transport.send({ to: prepared.phone, text: renderSms(locale, template, values), reference: id });
    await this.markSent(trx, tenant.locationId, id, now, transport.provider, sent.messageId);
    await this.ledgerAtSend(trx, tenant, id, sent.parts, now);
    return 'sent';
  }

  /**
   * FEAT-017, FEAT-014 item 7 (DR-155): staff's reply to a guest's text, to
   * the number the guest wrote from, under the same SMS rules: the location's
   * switch on and the guest not opted out.
   */
  private async sendReply(
    trx: Transaction<DB>,
    tenant: { organisationId: string; locationId: string },
    id: string,
    locale: NotificationLocale,
    transport: SmsTransport,
    now: Date,
  ): Promise<SendOutcome> {
    const message = await trx
      .selectFrom('guest_message')
      .select(['body', 'address', 'guest_id'])
      .where('location_id', '=', tenant.locationId)
      .where('notification_id', '=', id)
      .executeTakeFirst();
    if (!message) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'stale' });
      return 'skipped';
    }
    const location = await trx
      .selectFrom('location')
      .select('sms_enabled')
      .where('id', '=', tenant.locationId)
      .executeTakeFirstOrThrow();
    if (!location.sms_enabled) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'turned_off' });
      return 'skipped';
    }
    if (await smsOptedOut(trx, tenant.organisationId, message.address, message.guest_id)) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'opted_out' });
      return 'skipped';
    }
    const sent = await transport.send({
      to: message.address,
      text: renderReplySms(locale, message.body),
      reference: id,
    });
    await this.markSent(trx, tenant.locationId, id, now, transport.provider, sent.messageId);
    await this.ledgerAtSend(trx, tenant, id, sent.parts, now);
    return 'sent';
  }

  /**
   * FEAT-025 (DR-164, DR-168): the voucher e-mail. Sent only while the card is
   * active and has a buyer address; the code and the page token are opened
   * from their sealed copies here and exist only in the message itself.
   */
  private async sendVoucher(
    trx: Transaction<DB>,
    tenant: { organisationId: string; locationId: string },
    id: string,
    giftCardId: string,
    locale: NotificationLocale,
    now: Date,
    template: GiftCardTemplate,
  ): Promise<SendOutcome> {
    const card = await trx
      .selectFrom('gift_card as c')
      .innerJoin('location as l', 'l.id', 'c.location_id')
      // Voucher design (DR-171 e): the product's colour, and its image only while clean and of this location.
      .leftJoin('gift_card_product as p', 'p.id', 'c.product_id')
      .leftJoin('widget_asset as a', (join) =>
        join
          .onRef('a.id', '=', 'p.design_image_id')
          .onRef('a.location_id', '=', 'c.location_id')
          .on('a.scan_status', '=', 'clean'),
      )
      .select([
        'p.design_colour',
        'a.id as design_image_id',
        'c.id',
        'c.kind',
        'c.status',
        'c.product_name',
        'c.package_guests',
        'c.package_includes',
        'c.currency',
        'c.initial_cents',
        sql<string>`to_char(c.expires_on, 'YYYY-MM-DD')`.as('expires_on'),
        'c.buyer_name',
        'c.buyer_email',
        'c.recipient_name',
        'c.message',
        'c.code_sealed',
        'c.public_token_sealed',
        'l.name as restaurant',
        // The balance: the last entry of the ledger (FEAT-025 § 3.2).
        sql<number>`(SELECT e.balance_after_cents FROM gift_card_entry e WHERE e.gift_card_id = c.id ORDER BY e.seq DESC LIMIT 1)`.as(
          'balance',
        ),
      ])
      .where('c.location_id', '=', tenant.locationId)
      .where('c.id', '=', giftCardId)
      .executeTakeFirst();
    // A reminder for a card spent meanwhile is stale too.
    if (
      !card ||
      card.status !== 'active' ||
      (template === 'gift_card_expiry_reminder' && !(Number(card.balance) > 0))
    ) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'stale' });
      return 'skipped';
    }
    if (!card.buyer_email) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'no_address' });
      return 'skipped';
    }
    const key = this.options.encryptionKey ?? null;
    const code = key ? openValue(key, card.id, card.code_sealed) : null;
    const token = key ? openValue(key, voucherLinkBinding(card.id), card.public_token_sealed) : null;
    if (!code || !token) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'code_unavailable' });
      return 'skipped';
    }
    if (!this.transport) throw new EmailDeliveryOffError();
    const base = this.options.publicBaseUrl.replace(/\/+$/, '');
    const voucher = voucherMessage(
      {
        locale,
        restaurant: card.restaurant,
        kind: card.kind as VoucherKind,
        productName: card.product_name,
        packageGuests: card.package_guests,
        packageIncludes: card.package_includes,
        currency: card.currency,
        initialCents: card.initial_cents,
        expiresOn: card.expires_on,
        recipientName: card.recipient_name,
        message: card.message,
        code: formatGiftCardCode(code),
        pageUrl: voucherPageUrl(base, token),
        balanceCents: Number(card.balance),
        colour: card.design_colour,
        imageUrl: card.design_image_id ? voucherImageUrl(base, token) : null,
      },
      card.buyer_name,
      voucherQrUrl(base, token),
      template === 'gift_card_expiry_reminder' ? 'reminder' : 'voucher',
    );
    const published = await publishedEmailDesign(trx, tenant.locationId);
    const layout = emailLayout({
      design: published.design,
      locale,
      template,
      imageUrl: (assetId) => publicImageUrl(this.options.publicBaseUrl, published.slug, assetId),
      manageLink: null,
    });
    const rendered = renderMessage(locale, voucher.text, voucher.values, { ...layout, voucher: voucher.block });
    const sent = await this.transport.send({
      to: card.buyer_email,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      fromName: rendered.fromName,
    });
    await this.markSent(trx, tenant.locationId, id, now, this.transport.provider ?? 'smtp', sent?.messageId ?? null);
    return 'sent';
  }

  /**
   * FEAT-026 (DR-165, DR-175): one campaign e-mail. A guest's latest marketing
   * consent is checked once more (an unsubscribe since the batch wins:
   * `opted_out`), and so is the organisation-wide opt-out of the guest's
   * address (an SMS: number) on any profile (DR-194 (j), addressOptedOut); a cancelled campaign sends nothing but its tests, and a
   * merged, anonymised or archived profile (DR-187) nothing (`stale`). The link
   * token is minted here, in the send transaction, so a failed send leaves
   * none. From: the organisation's own address only once verified, otherwise
   * MARKETING_FROM_ADDRESS with "<restaurant> via Guestit"; with the RFC 8058
   * one-click headers and on the marketing stream.
   */
  private async sendCampaign(
    trx: Transaction<DB>,
    tenant: { organisationId: string; locationId: string },
    id: string,
    recipientId: string,
    locale: NotificationLocale,
    now: Date,
  ): Promise<SendOutcome> {
    const r = await trx
      .selectFrom('marketing_recipient as r')
      .innerJoin('marketing_campaign as c', (join) =>
        join.onRef('c.id', '=', 'r.campaign_id').onRef('c.location_id', '=', 'r.location_id'),
      )
      .innerJoin('location as l', 'l.id', 'r.location_id')
      .leftJoin('guest as g', (join) =>
        join.onRef('g.id', '=', 'r.guest_id').onRef('g.organisation_id', '=', 'r.organisation_id'),
      )
      // DR-194 (j), Codex review of 0fb2c210, point 2: the organisation-wide opt-out of the address or number,
      // read once more right before the message leaves (as the audience and the batch read it).
      .leftJoin(addressNoes(tenant.organisationId), (join) => join.on(onAddressKey))
      .leftJoin(numberNoes(tenant.organisationId), (join) => join.on(onNumberKey))
      .leftJoin('user_ as u', 'u.id', 'r.test_user_id')
      .leftJoin('widget_asset as a', (join) =>
        join
          .onRef('a.id', '=', 'c.image_asset_id')
          .onRef('a.location_id', '=', 'c.location_id')
          .on('a.scan_status', '=', 'clean'),
      )
      .select([
        'r.id',
        'r.guest_id',
        'r.test_user_id',
        'c.id as campaign_id',
        'c.status as campaign_status',
        'c.content',
        'c.cta',
        'c.default_language',
        'c.channel',
        'c.sms_content',
        'c.sms_sender',
        'a.id as image_id',
        'l.name as restaurant',
        'l.public_slug',
        'g.email as guest_email',
        'g.phone as guest_phone',
        'g.first_name',
        'g.name',
        'g.merged_into_id',
        'g.anonymised_at',
        'g.archived_at',
        'u.email as user_email',
        'u.mobile_phone as user_phone',
        'r.basis',
        // DR-194 (j), Codex review of 221fb1e3, points 2 and 4: the consent facts the audience reads (mayMarket).
        ...consentFacts,
      ])
      .where('r.location_id', '=', tenant.locationId)
      .where('r.id', '=', recipientId)
      .executeTakeFirst();
    const test = r?.test_user_id != null;
    // DR-187 (review 2026-12-19): an archived profile (the rollback of the import that created it) is stale too.
    if (
      !r ||
      (!test &&
        (r.campaign_status === 'cancelled' ||
          r.merged_into_id !== null ||
          r.anonymised_at !== null ||
          r.archived_at !== null))
    ) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'stale' });
      return 'skipped';
    }
    // The consent once more, by the audience's rule: an unsubscribe since the batch wins; a consent-based (or
    // SMS) recipient needs a consent that still counts on this channel; soft opt-in was decided at the snapshot.
    const consent = test ? null : mayMarket(consentFactsOf(r), r.channel === 'sms' ? 'sms' : 'email');
    if (
      consent &&
      !consent.ok &&
      (consent.reason === 'unsubscribed' || r.channel === 'sms' || r.basis !== 'soft_opt_in')
    ) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'opted_out' });
      return 'skipped';
    }
    // P2 (DR-176): an SMS campaign goes through the SMS transport, with its own opt-out link.
    if (r.channel === 'sms') {
      return this.sendCampaignSms(trx, tenant, id, { ...r, test, guestId: r.guest_id }, locale, now);
    }
    const to = test ? r.user_email : r.guest_email;
    if (!to) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'no_address' });
      return 'skipped';
    }
    const text = contentFor(r.content, locale, r.default_language as NotificationLocale);
    if (!text) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'stale' });
      return 'skipped';
    }
    if (!this.transport) throw new EmailDeliveryOffError();
    const base = this.options.publicBaseUrl.replace(/\/+$/, '');
    const { token, hash } = mintMarketingToken();
    await trx
      .insertInto('marketing_unsubscribe_token')
      .values({
        token_hash: hash,
        organisation_id: tenant.organisationId,
        location_id: tenant.locationId,
        recipient_id: r.id,
        created_at: now,
        // DR-194 (j), Codex review of 9ce42f96, point 3: the address this message goes to; its unsubscribe binds it.
        contact_key: sql<string>`consent_email_key(${to})`,
      })
      .execute();
    const settings = await marketingSettings(trx, tenant.organisationId);
    const published = await publishedEmailDesign(trx, tenant.locationId);
    const layout = emailLayout({
      design: published.design,
      locale: text.language,
      template: 'marketing_campaign',
      imageUrl: (assetId) => publicImageUrl(this.options.publicBaseUrl, published.slug, assetId),
      manageLink: null,
    });
    const oneClick = `${base}/api/public/unsubscribe/${token}`;
    const rendered = renderCampaign({
      locale: text.language,
      content: text.content,
      restaurant: r.restaurant,
      guest: test ? { firstName: null, name: null } : { firstName: r.first_name, name: r.name },
      layout,
      imageUrl: r.image_id ? campaignImageUrl(base, r.campaign_id) : null,
      buttonUrl: `${base}/api/public/marketing/click/${token}`,
      unsubscribeUrl: `${base}/unsubscribe/${token}`,
      footerAddress: settings.footerAddress,
      test,
    });
    const sender = selectSender(
      settings,
      r.restaurant,
      this.options.marketingFromAddress ?? DEFAULT_MARKETING_FROM_ADDRESS,
      rendered.fromName,
    );
    const sent = await this.transport.send({
      to,
      subject: test ? `[TEST] ${rendered.subject}` : rendered.subject,
      text: rendered.text,
      html: rendered.html,
      fromName: sender.fromName,
      fromAddress: sender.fromAddress,
      ...(sender.replyTo ? { replyTo: sender.replyTo } : {}),
      headers: unsubscribeHeaders(oneClick),
      stream: 'marketing',
    });
    await this.markSent(trx, tenant.locationId, id, now, this.transport.provider ?? 'smtp', sent?.messageId ?? null);
    return 'sent';
  }

  /**
   * FEAT-026 P2 (DR-166, DR-176): one campaign SMS. Besides the marketing
   * consent (checked by the caller) a withdrawn SMS consent of the number or
   * the guest stops it (STOP, the SMS opt-out link: `opted_out`); a test goes
   * to the staff member's own saved number only. The opt-out link is minted in
   * the send transaction. The segments are the provider's count when it gives
   * one, else our own; they are stored on the message and booked once in the
   * usage ledger as `marketing` (the webhook does not book a message with
   * segments again).
   */
  private async sendCampaignSms(
    trx: Transaction<DB>,
    tenant: { organisationId: string; locationId: string },
    id: string,
    r: {
      id: string;
      test: boolean;
      guestId: string | null;
      guest_phone: string | null;
      user_phone: string | null;
      sms_content: unknown;
      sms_sender: string | null;
      default_language: string;
      restaurant: string;
      first_name: string | null;
      name: string | null;
    },
    locale: NotificationLocale,
    now: Date,
  ): Promise<SendOutcome> {
    const transport = this.options.sms ?? noSmsTransport;
    const to = r.test ? r.user_phone : r.guest_phone;
    if (!to || !isMobileNumber(to)) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'no_address' });
      return 'skipped';
    }
    // A marketing SMS stops on a STOP reply (sms, every SMS) and on the opt-out link (marketing_sms only; DR-176
    // product owner decision 2026-12-12): the caller checked both, with the audience's rule (mayMarket, Codex
    // review of 221fb1e3, point 4). A booking SMS checks only the first (smsOptedOut).
    const content = smsContentFor(r.sms_content, locale, r.default_language as NotificationLocale);
    if (!content) {
      await this.mark(trx, tenant.locationId, id, { status: 'skipped', skip_reason: 'stale' });
      return 'skipped';
    }
    const { token, hash } = mintMarketingToken();
    await trx
      .insertInto('marketing_unsubscribe_token')
      .values({
        token_hash: hash,
        organisation_id: tenant.organisationId,
        location_id: tenant.locationId,
        recipient_id: r.id,
        created_at: now,
        // DR-194 (j), Codex review of 9ce42f96, point 3: the number this message goes to; its opt-out binds it.
        contact_key: sql<string>`consent_phone_key(${to})`,
      })
      .execute();
    const rendered = renderCampaignSms({
      locale: content.language,
      text: content.text,
      restaurant: r.restaurant,
      guest: r.test ? { firstName: null, name: null } : { firstName: r.first_name, name: r.name },
      optOutUrl: smsOptOutUrl(this.options.publicBaseUrl, token),
      sender: r.sms_sender,
      replyCapable: transport.replyCapable,
      test: r.test,
    });
    const sent = await transport.send({
      to,
      text: rendered.text,
      ...(r.sms_sender ? { from: r.sms_sender } : {}),
      reference: id,
    });
    const segments = Math.min(50, sent.parts ?? smsCount(rendered.text).segments);
    await this.markSent(trx, tenant.locationId, id, now, transport.provider, sent.messageId);
    await trx
      .updateTable('notification')
      .set({ segments })
      .where('location_id', '=', tenant.locationId)
      .where('id', '=', id)
      .execute();
    await recordSmsUsage(trx, tenant, { occurredAt: now, segments }, now, 'marketing');
    return 'sent';
  }

  /**
   * FEAT-026 P3 part B (DR-177): a provider that answers the billable parts at
   * send (CM.com) has the service SMS counted then, as campaign SMS are; its
   * status reports carry no parts. A provider without parts at send (the
   * simulated one) is counted from its delivery report, as before (B36). The
   * webhook never counts a message twice: it adds only while segments are unset.
   */
  private async ledgerAtSend(
    trx: Transaction<DB>,
    tenant: { organisationId: string; locationId: string },
    id: string,
    parts: number | undefined,
    now: Date,
  ): Promise<void> {
    if (parts === undefined || parts < 1) return;
    const segments = Math.min(50, parts);
    await trx
      .updateTable('notification')
      .set({ segments })
      .where('location_id', '=', tenant.locationId)
      .where('id', '=', id)
      .execute();
    await recordSmsUsage(trx, tenant, { occurredAt: now, segments }, now, 'service');
  }

  /** A manage link of its own for this message (DR-74 b): only the token's hash is stored. */
  private async manageLink(
    trx: Transaction<DB>,
    tenant: { organisationId: string; locationId: string },
    link: LinkPlan,
    now: Date,
  ): Promise<string> {
    const token = randomBytes(16).toString('base64url');
    await trx
      .insertInto('reservation_manage_token')
      .values({
        token_hash: sha256(token),
        organisation_id: tenant.organisationId,
        location_id: tenant.locationId,
        reservation_id: link.reservationId,
        expires_at: link.expiresAt,
        created_at: now,
      })
      .execute();
    return `${this.options.publicBaseUrl.replace(/\/+$/, '')}/manage/${token}`;
  }

  private async markSent(
    trx: Transaction<DB>,
    locationId: string,
    id: string,
    now: Date,
    provider: string,
    messageId: string | null,
  ): Promise<void> {
    await trx
      .updateTable('notification')
      .set((eb) => ({
        status: 'sent',
        sent_at: now,
        attempts: eb('attempts', '+', 1),
        last_attempt_at: now,
        error_code: null,
        provider,
        provider_message_id: messageId,
      }))
      .where('location_id', '=', locationId)
      .where('id', '=', id)
      .execute();
  }

  private async mark(
    trx: Transaction<DB>,
    locationId: string,
    id: string,
    set: { status: 'skipped'; skip_reason: string },
  ): Promise<void> {
    await trx.updateTable('notification').set(set).where('location_id', '=', locationId).where('id', '=', id).execute();
  }

  private async forReservation(
    trx: Transaction<DB>,
    locationId: string,
    reservationId: string,
    template: NotificationTemplateKey,
    dueAt: Date,
    now: Date,
    locale: NotificationLocale,
  ): Promise<Skip | Ready> {
    const r = await trx
      .selectFrom('reservation as r')
      .innerJoin('location as l', 'l.id', 'r.location_id')
      .leftJoin('guest as g', 'g.id', 'r.guest_id')
      .leftJoin('location_reservation_settings as s', 's.location_id', 'r.location_id')
      .leftJoin('reservation_type as t', (join) =>
        join.onRef('t.id', '=', 'r.reservation_type_id').onRef('t.location_id', '=', 'r.location_id'),
      )
      .select([
        'r.booking_status',
        'r.visit_status',
        'r.start_at',
        'r.proposed_start_at',
        'r.duration_min',
        'r.time_zone',
        'r.party_size',
        'r.guest_name',
        'r.guest_email',
        'r.guest_phone',
        'r.guest_id',
        'g.name as profile_name',
        'g.email as profile_email',
        'g.phone as profile_phone',
        'l.name as restaurant',
        'l.email as restaurant_email',
        's.review_request_enabled',
        's.review_link',
        // DR-194: the guest withdrew consent to review requests: the latest review_email event of the guest or of a
        // profile merged into it (Codex review, point 5; as the guest detail reads it) is a no.
        sql<boolean>`coalesce((WITH RECURSIVE family(id) AS (
              SELECT r.guest_id
              UNION
              SELECT g2.id FROM guest g2 JOIN family f ON g2.merged_into_id = f.id
               WHERE g2.organisation_id = r.organisation_id
            )
            SELECT NOT c.granted FROM consent_event c
            WHERE c.organisation_id = r.organisation_id AND c.guest_id IN (SELECT id FROM family)
              AND c.kind = 'review_email'
            ORDER BY c.occurred_at DESC, c.id DESC LIMIT 1), false)`.as('review_withdrawn'),
        't.name as type_name',
        't.visibility as type_visibility',
        // Block B32 (FEAT-007 P14): the frozen agreement, never the experience's internal name.
        sql<{
          label: string;
          basis: 'per_person' | 'per_reservation';
          quantity: number;
          conditions: string | null;
          used: number;
        } | null>`(SELECT jsonb_build_object('label', x.reward_label, 'basis', x.reward_basis,
            'quantity', x.reward_quantity, 'conditions', x.guest_conditions,
            'used', (SELECT coalesce(sum(b.quantity), 0)::int FROM benefit_redemption b
                     WHERE b.reservation_id = x.reservation_id AND b.location_id = x.location_id
                       AND b.status = 'applied'))
          FROM reservation_experience x
          WHERE x.reservation_id = r.id AND x.location_id = r.location_id AND x.status = 'active')`.as('experience'),
      ])
      .where('r.location_id', '=', locationId)
      .where('r.id', '=', reservationId)
      .executeTakeFirstOrThrow();
    const startAt = new Date(r.start_at);
    // ZC item 6: the proposal message names the proposed arrival, and is current only while it stands.
    const proposedAt = r.proposed_start_at ? new Date(r.proposed_start_at) : null;
    const shownAt = template === 'time_proposal' && proposedAt ? proposedAt : startAt;
    const current: Record<NotificationTemplateKey, boolean> = {
      confirmation: r.booking_status === 'confirmed',
      request_received: r.booking_status === 'request',
      request_confirmed: r.booking_status === 'confirmed',
      // Still confirmed, still expected, before the arrival within the longest lead, and not yet past. ZC item 4:
      // the lead is the location's (1 to 168 hours); a move or change drops the planned reminder and plans a
      // new one (intents.ts), and a reminder planned before the lead was changed still goes at its moment.
      reminder:
        r.booking_status === 'confirmed' &&
        r.visit_status === 'expected' &&
        dueAt.getTime() < startAt.getTime() &&
        startAt.getTime() - dueAt.getTime() <= REMINDER_MAX_LEAD_MS + MINUTE &&
        startAt.getTime() > now.getTime(),
      cancellation: r.booking_status === 'cancelled',
      waitlist_offer: false,
      // FEAT-019 item 7: still confirmed, still expected, not yet past.
      change: r.booking_status === 'confirmed' && r.visit_status === 'expected' && startAt.getTime() > now.getTime(),
      // The visit happened, and the location still asks for reviews with a link.
      review_request:
        r.booking_status === 'confirmed' &&
        r.visit_status === 'done' &&
        Boolean(r.review_request_enabled && r.review_link) &&
        // DR-194: a withdrawal is respected; no event at all changes nothing (the location's switch decides).
        !r.review_withdrawn,
      time_proposal:
        r.booking_status === 'request' &&
        r.visit_status === 'expected' &&
        proposedAt !== null &&
        proposedAt.getTime() > now.getTime(),
    };
    if (!current[template]) return { skip: 'stale' };
    return {
      to: r.guest_email ?? r.profile_email,
      phone: r.guest_phone ?? r.profile_phone,
      guestId: r.guest_id,
      replyTo: r.restaurant_email,
      values: {
        name: r.guest_name ?? r.profile_name ?? '',
        party: String(r.party_size),
        date: longDate(shownAt, r.time_zone, locale),
        time: toLocal(shownAt, r.time_zone).time,
        restaurant: r.restaurant,
        // Block B29 (decision B13; DR-78 b): the type's name, never its colour; empty leaves its line out.
        // DR-191 (K): a staff-only type's name is internal and never reaches the guest.
        type: r.type_visibility === 'public' ? (r.type_name ?? '') : '',
        // Block B32 (FEAT-007 P14): "2× free welcome drink — conditions"; empty leaves its line out.
        experience: r.experience ? experienceLine(r.experience, r.party_size) : '',
        review: r.review_link ?? '',
      },
      ...(template === 'cancellation'
        ? {}
        : template === 'review_request'
          ? // FEAT-024 P10 (DR-161 af): the guest's review page stays open for 30 days.
            { link: { reservationId, expiresAt: new Date(now.getTime() + REVIEW_LINK_DAYS * 24 * 60 * MINUTE) } }
          : {
              link: {
                reservationId,
                expiresAt: new Date(Math.max(startAt.getTime(), shownAt.getTime()) + r.duration_min * MINUTE),
              },
            }),
    };
  }

  private async forWaitlist(
    trx: Transaction<DB>,
    locationId: string,
    entryId: string,
    now: Date,
    locale: NotificationLocale,
  ): Promise<Skip | Ready> {
    const e = await trx
      .selectFrom('waitlist_entry as w')
      .innerJoin('location as l', 'l.id', 'w.location_id')
      .select([
        'w.status',
        'w.name',
        'w.email',
        'w.phone',
        'w.party_size',
        'w.offered_at',
        'w.offer_expires_at',
        'l.name as restaurant',
        'l.email as restaurant_email',
        'l.timezone',
      ])
      .where('w.location_id', '=', locationId)
      .where('w.id', '=', entryId)
      .executeTakeFirstOrThrow();
    if (e.status !== 'offered' || !e.offered_at || !e.offer_expires_at) return { skip: 'stale' };
    const offeredAt = new Date(e.offered_at);
    const expiresAt = new Date(e.offer_expires_at);
    if (expiresAt.getTime() <= now.getTime()) return { skip: 'stale' };
    return {
      to: e.email,
      phone: e.phone,
      guestId: null,
      replyTo: e.restaurant_email,
      values: {
        name: e.name,
        party: String(e.party_size),
        time: toLocal(offeredAt, e.timezone).time,
        minutes: String(Math.round((expiresAt.getTime() - offeredAt.getTime()) / MINUTE)),
        restaurant: e.restaurant,
        date: longDate(offeredAt, e.timezone, locale),
      },
    };
  }
}

/**
 * Block B36 (DR-100 b): has this number opted out of SMS in the organisation?
 * With `marketing_sms` (FEAT-026; DR-176, 2026-12-12): of marketing SMS, by the
 * SMS opt-out link — asked only for a marketing SMS, never for a booking SMS.
 * The latest SMS consent event of the reservation's guest and of every
 * profile with this number decides; no event = not opted out (an SMS is a
 * service message of a booking, sent while the location has SMS on).
 * DR-194 (j): a rolled-back import's yes and its withdrawal do not count (ROLLED_BACK); the number is the
 * one the event was given for (consent_event.phone_key; Codex review of 0fb2c210, point 1).
 */
export async function smsOptedOut(
  trx: Transaction<DB>,
  organisationId: string,
  phone: string,
  guestId: string | null,
  kind: 'sms' | 'marketing_sms' = 'sms',
): Promise<boolean> {
  // Codex review of 221fb1e3, point 3: the number's key, by the database's one normalisation.
  const phoneKey = sql<string>`consent_phone_key(${phone})`;
  const latest = await trx
    .selectFrom('consent_event as c')
    .select('c.granted')
    .where('c.organisation_id', '=', organisationId)
    .where('c.kind', '=', kind)
    // Codex review of 9ce42f96, point 4 (the lead, B): a yes counts only for its own number; a no of the
    // reservation's guest counts whatever number it was given for.
    .where((eb) =>
      guestId
        ? eb.or([
            eb('c.phone_key', '=', phoneKey),
            eb.and([eb('c.guest_id', '=', guestId), eb('c.granted', '=', false)]),
          ])
        : eb('c.phone_key', '=', phoneKey),
    )
    .where(sql<boolean>`NOT ${ROLLED_BACK}`)
    // DR-194 (j), the lead 2026-12-20: a contact_changed withdrawal ends only its own profile's consent.
    .where((eb) =>
      guestId
        ? eb.or([eb('c.source', '<>', 'contact_changed'), eb('c.guest_id', '=', guestId)])
        : eb('c.source', '<>', 'contact_changed'),
    )
    .orderBy('c.occurred_at', 'desc')
    .orderBy('c.id', 'desc')
    .limit(1)
    .executeTakeFirst();
  return latest?.granted === false;
}

/** "vrijdag 20 november" / "Friday 20 November", on the location's calendar (ADR 0016). */
export function longDate(instant: Date, zone: string, locale: NotificationLocale): string {
  return new Intl.DateTimeFormat(localeTag(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: zone,
  }).format(instant);
}

/**
 * The dispatch sweep (platform job `notification.dispatch`): claims the
 * messages that have come due across tenants (a SECURITY DEFINER function
 * that returns ids only) and enqueues one tenant-scoped send job each, in the
 * same transaction as the claim.
 */
export async function dispatchDueNotifications(
  db: Database,
  queue: JobQueue,
  now: Date,
  logger: Logger,
  limit = 500,
): Promise<number> {
  const claimed = await db.transaction().execute(async (trx) => {
    const { rows } = await sql<{ organisation_id: string; location_id: string; notification_id: string }>`
      SELECT organisation_id, location_id, notification_id FROM app_claim_due_notifications(${now}, ${limit})`.execute(
      trx,
    );
    for (const row of rows) {
      await queue.enqueue(trx, 'notificationSend', {
        payload: { notificationId: row.notification_id },
        scope: { organisationId: row.organisation_id, locationId: row.location_id },
        singletonKey: row.notification_id,
      });
    }
    return rows.length;
  });
  if (claimed > 0) {
    logger.info('notifications dispatched', {
      operation: 'job.notification.dispatch',
      outcome: 'enqueued',
      count: claimed,
    });
  }
  return claimed;
}

/** The `{experience}` value (block B32; FEAT-007 P14): the pieces for this party and the conditions. */
/** Block B32: the reward line of a message (FEAT-007 P4): "2× gratis welkomstdrankje — conditions". */
export function experienceLine(
  agreement: {
    label: string;
    basis: 'per_person' | 'per_reservation';
    quantity: number;
    conditions: string | null;
    used: number;
  },
  partySize: number,
): string {
  const count = rewardCount(agreement.label, rewardTotal(agreement, partySize, agreement.used));
  return agreement.conditions ? `${count} — ${agreement.conditions}` : count;
}

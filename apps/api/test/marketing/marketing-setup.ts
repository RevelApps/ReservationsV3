import { MarketingCampaign } from '@guestit/contracts';
import { dispatchMarketingCampaigns } from '@guestit/backend';
import type { Logger } from '@guestit/observability/node';
import type { Client } from 'pg';
import { expect } from 'vitest';
import { idempotency } from '../support/authz';
import type { GiftCardRestaurant, Staff } from '../gift-cards/gift-cards-setup';

/**
 * FEAT-026 test helpers. The restaurant is the gift card tests' one
 * (`giftCardRestaurant`: an organisation, a first location, staff signed in
 * through the real session and permission checks). Guests and their consent
 * are written as the migration owner, as an import or the booking widget
 * would have left them: a profile, the location's row, and a marketing
 * consent event.
 */
export type MarketingRestaurant = GiftCardRestaurant;

/**
 * The test worker runs no timed jobs (`schedules: false`), so nothing picks up
 * a campaign whose batch is due. In production `marketing.dispatch` runs every
 * minute; here it runs every 300 ms until `stop()`. The worker's own job then
 * sends the batch, as in production.
 */
export function dispatchCampaigns(
  worker: {
    db: Parameters<typeof dispatchMarketingCampaigns>[0];
    queue: Parameters<typeof dispatchMarketingCampaigns>[1];
  },
  now: () => Date,
) {
  const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined } as unknown as Logger;
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    dispatchMarketingCampaigns(worker.db, worker.queue, now(), quiet)
      .catch(() => undefined)
      .finally(() => {
        busy = false;
      });
  }, 300);
  return { stop: () => clearInterval(timer) };
}

export interface SeededGuest {
  id: string;
  email: string | null;
  consentEventId: string | null;
}

export async function seedGuest(
  owner: Client,
  r: MarketingRestaurant,
  options: {
    email: string | null;
    firstName?: string;
    language?: string;
    consent?: boolean | null;
    visits?: number;
    tags?: string[];
    locationId?: string;
    /** FEAT-026 P2: the guest's phone (E.164) and the latest SMS consent (null = none recorded). */
    phone?: string | null;
    smsConsent?: boolean | null;
  },
): Promise<SeededGuest> {
  const { organisationId } = r.scope;
  const locationId = options.locationId ?? r.scope.locationId;
  const guest = await owner.query<{ id: string }>(
    `INSERT INTO guest (organisation_id, name, first_name, email, language, phone)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [
      organisationId,
      `${options.firstName ?? 'Gast'} Test`,
      options.firstName ?? 'Gast',
      options.email,
      options.language ?? 'nl',
      options.phone ?? null,
    ],
  );
  const id = guest.rows[0]!.id;
  await owner.query(
    `INSERT INTO guest_location_data (organisation_id, location_id, guest_id, visits, tags)
     VALUES ($1, $2, $3, $4, $5)`,
    [organisationId, locationId, id, options.visits ?? 1, options.tags ?? []],
  );
  let consentEventId: string | null = null;
  if (options.consent !== undefined && options.consent !== null) {
    const consent = await owner.query<{ id: string }>(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
       VALUES ($1, $2, 'marketing', $3, 'booking', now() - interval '1 day', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2)) RETURNING id`,
      [organisationId, id, options.consent],
    );
    consentEventId = consent.rows[0]!.id;
  }
  if (options.smsConsent !== undefined && options.smsConsent !== null) {
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
       VALUES ($1, $2, 'sms', $3, 'booking', now() - interval '1 day', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
      [organisationId, id, options.smsConsent],
    );
  }
  return { id, email: options.email, consentEventId };
}

export const content = {
  nl: {
    subject: 'Lente bij {restaurant}',
    previewText: 'Hoi {firstname}, het nieuwe menu is er',
    heading: 'Het lentemenu',
    body: 'Beste {firstname},\n\nVanaf vandaag staat het lentemenu op de kaart.',
    buttonLabel: 'Reserveer een tafel',
  },
};

export async function createCampaign(
  r: MarketingRestaurant,
  extra: Record<string, unknown> = {},
  client: Staff = r.admin,
): Promise<MarketingCampaign> {
  const res = await client.send(
    'post',
    r.path('/marketing/campaigns'),
    {
      name: 'Lente',
      audienceId: null,
      defaultLanguage: 'nl',
      content,
      imageAssetId: null,
      cta: { kind: 'booking' },
      ...extra,
    },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return MarketingCampaign.parse(res.body);
}

export function scheduleNow(
  r: MarketingRestaurant,
  campaign: { id: string; version: number },
  client: Staff = r.admin,
) {
  return client.send(
    'post',
    r.path(`/marketing/campaigns/${campaign.id}/schedule`),
    { when: 'now', version: campaign.version },
    { headers: idempotency() },
  );
}

/** The link token in a campaign e-mail (the one-click URL in its List-Unsubscribe header). */
export function unsubscribeToken(headers: Record<string, string> | undefined): string {
  const match = /\/unsubscribe\/([A-Za-z0-9_-]{22})>/.exec(headers?.['List-Unsubscribe'] ?? '');
  if (!match) throw new Error('no unsubscribe link in the e-mail');
  return match[1]!;
}

/** FEAT-026 P2: an SMS campaign in Dutch from the shared number. */
export function smsCampaign(
  r: MarketingRestaurant,
  text = 'Hoi {firstname}, vrijdag oesteravond!',
  client: Staff = r.admin,
) {
  return createCampaign(r, { channel: 'sms', content: {}, sms: { sender: null, content: { nl: { text } } } }, client);
}

/** FEAT-026 P2: the token of the short opt-out link (/u/<token>) in a campaign SMS. */
export function smsOptOutToken(text: string): string {
  const match = /\/u\/([A-Za-z0-9_-]{22})(\s|$)/.exec(text);
  if (!match) throw new Error('no opt-out link in the SMS');
  return match[1]!;
}

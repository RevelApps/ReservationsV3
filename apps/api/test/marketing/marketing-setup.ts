import { MarketingCampaign } from '@guestit/contracts';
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
  },
): Promise<SeededGuest> {
  const { organisationId } = r.scope;
  const locationId = options.locationId ?? r.scope.locationId;
  const guest = await owner.query<{ id: string }>(
    `INSERT INTO guest (organisation_id, name, first_name, email, language)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [
      organisationId,
      `${options.firstName ?? 'Gast'} Test`,
      options.firstName ?? 'Gast',
      options.email,
      options.language ?? 'nl',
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
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at)
       VALUES ($1, $2, 'marketing', $3, 'widget', now() - interval '1 day') RETURNING id`,
      [organisationId, id, options.consent],
    );
    consentEventId = consent.rows[0]!.id;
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

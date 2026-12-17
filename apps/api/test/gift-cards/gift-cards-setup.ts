import type { INestApplication } from '@nestjs/common';
import { GiftCardDetail, GiftCardProduct, SoldGiftCard } from '@guestit/contracts';
import { expect } from 'vitest';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { onboardingCommand, services } from '../support/test-app';

/**
 * A restaurant for the gift card tests (FEAT-025 P1): one organisation with
 * a first location (Europe/Amsterdam, no services: the business date is the
 * calendar date) and, on request, a second location of the same organisation.
 * Staff are signed in through the real session and the real permission
 * checks, with the standard roles of AUTHORIZATION-MATRIX.md.
 */
export type Staff = Awaited<ReturnType<typeof signIn>>;

export interface GiftCardRestaurant {
  scope: { organisationId: string; locationId: string };
  admin: Staff;
  /** The e-mail address of the signed-in organisation admin (`admin`). */
  adminEmail: string;
  path: (suffix: string, locationId?: string) => string;
  /** A user with a standard role at the first (or the given) location. */
  staff: (role: string, locationId?: string) => Promise<Staff>;
  /** A second location of the same organisation. */
  secondLocation: (key: string) => Promise<string>;
}

export async function giftCardRestaurant(app: INestApplication, key: string): Promise<GiftCardRestaurant> {
  const command = onboardingCommand(key);
  const org = await services(app).onboarding.createOrganisation(command);
  const owner = await createStaff(app);
  await grant(app, owner.id, { organisationId: org.organisationId }, 'organisation_admin');
  const admin = await signIn(app, owner.email);
  const path = (suffix: string, locationId = org.locationId) =>
    `/orgs/${org.organisationId}/locations/${locationId}${suffix}`;
  return {
    scope: { organisationId: org.organisationId, locationId: org.locationId },
    admin,
    adminEmail: owner.email,
    path,
    async staff(role, locationId = org.locationId) {
      const user = await createStaff(app);
      await grant(app, user.id, { organisationId: org.organisationId, locationId }, role);
      return signIn(app, user.email);
    },
    async secondLocation(suffix) {
      const created = await services(app).locations.create(
        { organisationId: org.organisationId },
        { ...command.firstLocation, slug: `${key}-${suffix}`, publicSlug: `${key}-${suffix}-pub` },
        { actorType: 'system', actorId: null },
      );
      return created.id;
    },
  };
}

export const giftCardProduct = {
  kind: 'gift_card' as const,
  name: 'Cadeaubon',
  description: null,
  amountsCents: [2500, 5000, 10000],
  customMinCents: 1000,
  customMaxCents: 25000,
  priceCents: null,
  guests: null,
  includes: null,
  validityMonths: 12,
};

export const packageProduct = {
  kind: 'package' as const,
  name: 'Chef’s table voor twee',
  description: 'Vijf gangen met wijnarrangement',
  amountsCents: [],
  customMinCents: null,
  customMaxCents: null,
  priceCents: 17900,
  guests: 2,
  includes: '5 gangen, wijnarrangement, koffie',
  validityMonths: 6,
};

export async function createProduct(
  r: GiftCardRestaurant,
  body: object,
  client: Staff = r.admin,
): Promise<GiftCardProduct> {
  const res = await client.send('post', r.path('/gift-card-products'), body, { headers: idempotency() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return GiftCardProduct.parse(res.body);
}

export async function sell(
  r: GiftCardRestaurant,
  productId: string,
  extra: { amountCents?: number; client?: Staff; locationId?: string } = {},
): Promise<SoldGiftCard & { code: string }> {
  const res = await (extra.client ?? r.admin).send(
    'post',
    r.path('/gift-cards', extra.locationId),
    {
      productId,
      ...(extra.amountCents === undefined ? {} : { amountCents: extra.amountCents }),
      buyerName: 'Anna de Boer',
      buyerEmail: 'anna@example.test',
      recipientName: 'Pieter',
      message: 'Fijne verjaardag!',
      paymentMethod: 'card',
    },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const sold = SoldGiftCard.parse(res.body);
  expect(sold.code).toMatch(/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/);
  return sold as SoldGiftCard & { code: string };
}

export function redeem(
  r: GiftCardRestaurant,
  card: { id: string; version: number },
  amountCents: number | undefined,
  client: Staff = r.admin,
  locationId?: string,
) {
  return client.send(
    'post',
    r.path(`/gift-cards/${card.id}/redemptions`, locationId),
    { ...(amountCents === undefined ? {} : { amountCents }), version: card.version },
    { headers: idempotency() },
  );
}

export async function detail(r: GiftCardRestaurant, id: string, locationId?: string): Promise<GiftCardDetail> {
  const res = await r.admin.send('get', r.path(`/gift-cards/${id}`, locationId));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return GiftCardDetail.parse(res.body);
}

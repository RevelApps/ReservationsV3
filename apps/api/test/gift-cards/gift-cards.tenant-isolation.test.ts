import type { INestApplication } from '@nestjs/common';
import { GiftCardDetail, GiftCardList } from '@guestit/contracts';
import { createHash, randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  createProduct,
  detail,
  giftCardProduct,
  type GiftCardRestaurant,
  giftCardRestaurant,
  redeem,
  sell,
} from './gift-cards-setup';

// FEAT-025 acceptance 8 and the three locks of tenant isolation:
//   - a card of another organisation is 404 by id and by code, for reading
//     and for every change;
//   - a card of another location of the same organisation is 404 there too,
//     unless it is shared: then it is valid in every location, and its ledger
//     shows where each part was used;
//   - row-level security alone (without the repository filters) hides the
//     other organisation's rows.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let a: GiftCardRestaurant;
let b: GiftCardRestaurant;
let secondA: string;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  a = await giftCardRestaurant(app, 'gc-ten-a');
  b = await giftCardRestaurant(app, 'gc-ten-b');
  secondA = await a.secondLocation('two');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('gift cards across tenants (FEAT-025 AC-8)', () => {
  it('another organisation gets 404 for the card, its code and every change', async () => {
    const product = await createProduct(a, giftCardProduct);
    const sold = await sell(a, product.id, { amountCents: 5000 });
    const base = `/orgs/${a.scope.organisationId}/locations/${a.scope.locationId}/gift-cards/${sold.card.id}`;
    expect((await b.admin.send('get', base)).status).toBe(404);
    expect((await b.admin.send('get', b.path(`/gift-cards/${sold.card.id}`))).status).toBe(404);
    const lookup = await b.admin.send(
      'post',
      b.path('/gift-cards/lookup'),
      { code: sold.code },
      { headers: idempotency() },
    );
    expect(lookup.status).toBe(404);
    expect((await redeem(b, sold.card, 100)).status).toBe(404);
    for (const [path, body] of [
      ['reversals', { entryId: sold.card.entries[0]!.id, reason: 'x', version: 1 }],
      ['extend', { expiresOn: '2030-01-01', version: 1 }],
      ['cancel', { reason: 'x', version: 1 }],
    ] as const) {
      const res = await b.admin.send('post', b.path(`/gift-cards/${sold.card.id}/${path}`), body, {
        headers: idempotency(),
      });
      expect(res.status, path).toBe(404);
    }
    const list = GiftCardList.parse((await b.admin.send('get', b.path('/gift-cards'))).body);
    expect(list.items).toHaveLength(0);
    expect((await detail(a, sold.card.id)).balanceCents).toBe(5000);
  });

  it('a card of one location is 404 in the other location of the same organisation', async () => {
    const product = await createProduct(a, { ...giftCardProduct, name: 'Alleen hier' });
    const sold = await sell(a, product.id, { amountCents: 2500 });
    expect((await a.admin.send('get', a.path(`/gift-cards/${sold.card.id}`, secondA))).status).toBe(404);
    const lookup = await a.admin.send(
      'post',
      a.path('/gift-cards/lookup', secondA),
      { code: sold.code },
      {
        headers: idempotency(),
      },
    );
    expect(lookup.status).toBe(404);
    expect((await redeem(a, sold.card, 100, a.admin, secondA)).status).toBe(404);
  });

  it('a shared card is redeemed in either location; its ledger shows where', async () => {
    // Shared products are made by HQ (not part of P1 slice 1): written directly here.
    const { rows } = await owner.query<{ id: string }>(
      `INSERT INTO gift_card_product (organisation_id, location_id, kind, name, amounts_cents, validity_months)
       VALUES ($1, NULL, 'gift_card', 'Groepsbon', '{5000}', 24) RETURNING id`,
      [a.scope.organisationId],
    );
    const sold = await sell(a, rows[0]!.id, { amountCents: 5000 });
    expect(sold.card.shared).toBe(true);
    const there = GiftCardDetail.parse(
      (
        await a.admin.send(
          'post',
          a.path('/gift-cards/lookup', secondA),
          { code: sold.code },
          { headers: idempotency() },
        )
      ).body,
    );
    const used = await redeem(a, there, 2000, a.admin, secondA);
    expect(used.status, JSON.stringify(used.body)).toBe(200);
    const back = await detail(a, sold.card.id);
    expect(back.balanceCents).toBe(3000);
    expect(back.entries.map((e) => e.locationId)).toEqual([a.scope.locationId, secondA]);
    // Still 404 for the other organisation.
    expect(
      (await b.admin.send('post', b.path('/gift-cards/lookup'), { code: sold.code }, { headers: idempotency() }))
        .status,
    ).toBe(404);
  });

  it('the voucher (slice 2): 404 in another organisation; a shared card is sent and printed only where it was sold', async () => {
    const product = await createProduct(a, { ...giftCardProduct, name: 'Bon voor de mail' });
    const sold = await sell(a, product.id, { amountCents: 2500 });
    expect(
      (await b.admin.send('post', b.path(`/gift-cards/${sold.card.id}/voucher-email`), {}, { headers: idempotency() }))
        .status,
    ).toBe(404);
    expect((await b.admin.send('get', b.path(`/gift-cards/${sold.card.id}/voucher.pdf`))).status).toBe(404);

    const { rows } = await owner.query<{ id: string }>(
      `INSERT INTO gift_card_product (organisation_id, location_id, kind, name, amounts_cents, validity_months)
       VALUES ($1, NULL, 'gift_card', 'Groepsbon voor de mail', '{5000}', 24) RETURNING id`,
      [a.scope.organisationId],
    );
    const shared = await sell(a, rows[0]!.id, { amountCents: 5000 });
    const elsewhere = await a.admin.send(
      'post',
      a.path(`/gift-cards/${shared.card.id}/voucher-email`, secondA),
      {},
      { headers: idempotency() },
    );
    expect(elsewhere.status).toBe(409);
    expect((elsewhere.body as { error: { code: string } }).error.code).toBe('GIFT_CARD_OTHER_LOCATION');
    expect((await a.admin.send('get', a.path(`/gift-cards/${shared.card.id}/voucher.pdf`, secondA))).status).toBe(409);
    expect(
      (
        await a.admin.send(
          'post',
          a.path(`/gift-cards/${shared.card.id}/voucher-email`),
          {},
          { headers: idempotency() },
        )
      ).status,
    ).toBe(202);
  });

  it('the voucher QR (DR-171 f): found by link token where it was sold, in another location only when shared, never in another organisation', async () => {
    // A known token for each card: the sale draws a random one and only its hash is kept.
    const withToken = async (cardId: string) => {
      const token = randomBytes(32).toString('base64url');
      await owner.query(`UPDATE gift_card SET public_token_hash = $1 WHERE id = $2`, [
        createHash('sha256').update(token, 'utf8').digest(),
        cardId,
      ]);
      return token;
    };
    const byToken = (r: GiftCardRestaurant, token: string, location?: string) =>
      r.admin.send('post', r.path('/gift-cards/lookup', location), { token }, { headers: idempotency() });

    const product = await createProduct(a, { ...giftCardProduct, name: 'Bon met QR' });
    const own = await sell(a, product.id, { amountCents: 2500 });
    const ownToken = await withToken(own.card.id);
    const here = await byToken(a, ownToken);
    expect(here.status, JSON.stringify(here.body)).toBe(200);
    expect(GiftCardDetail.parse(here.body)).toMatchObject({ id: own.card.id, balanceCents: 2500, status: 'active' });
    expect(JSON.stringify(here.body)).not.toContain(ownToken);
    // Not shared: 404 in the other location, as by code.
    expect((await byToken(a, ownToken, secondA)).status).toBe(404);

    const { rows } = await owner.query<{ id: string }>(
      `INSERT INTO gift_card_product (organisation_id, location_id, kind, name, amounts_cents, validity_months)
       VALUES ($1, NULL, 'gift_card', 'Groepsbon met QR', '{5000}', 24) RETURNING id`,
      [a.scope.organisationId],
    );
    const shared = await sell(a, rows[0]!.id, { amountCents: 5000 });
    const sharedToken = await withToken(shared.card.id);
    const there = await byToken(a, sharedToken, secondA);
    expect(there.status, JSON.stringify(there.body)).toBe(200);
    expect(GiftCardDetail.parse(there.body).id).toBe(shared.card.id);

    // Another organisation: 404 for both, the same as an unknown token.
    expect((await byToken(b, ownToken)).status).toBe(404);
    expect((await byToken(b, sharedToken)).status).toBe(404);
    expect((await byToken(a, randomBytes(32).toString('base64url'))).status).toBe(404);

    // A cancelled card is still found, so staff see why it cannot be used (the public page is 404).
    await a.admin.send(
      'post',
      a.path(`/gift-cards/${own.card.id}/cancel`),
      { reason: 'Terugbetaald', version: own.card.version },
      { headers: idempotency() },
    );
    const cancelled = await byToken(a, ownToken);
    expect(cancelled.status).toBe(200);
    expect(GiftCardDetail.parse(cancelled.body).status).toBe('cancelled');

    // Both, or a malformed token: 422.
    expect((await byToken(a, 'short')).status).toBe(422);
    const both = await a.admin.send(
      'post',
      a.path('/gift-cards/lookup'),
      { token: sharedToken, code: shared.code },
      { headers: idempotency() },
    );
    expect(both.status).toBe(422);
  });

  it('row-level security alone hides another organisation’s cards and entries', async () => {
    const product = await createProduct(b, giftCardProduct);
    await sell(b, product.id, { amountCents: 2500 });
    const app_ = new Client({ connectionString: tdb.appUrl });
    await app_.connect();
    try {
      await app_.query('BEGIN');
      await app_.query(`SELECT set_config('app.organisation_id', $1, true)`, [a.scope.organisationId]);
      for (const table of ['gift_card_product', 'gift_card', 'gift_card_entry']) {
        const { rows } = await app_.query(`SELECT count(*)::int AS n FROM ${table} WHERE organisation_id = $1`, [
          b.scope.organisationId,
        ]);
        expect(rows[0].n, table).toBe(0);
      }
      await app_.query('ROLLBACK');
    } finally {
      await app_.end();
    }
  });
});

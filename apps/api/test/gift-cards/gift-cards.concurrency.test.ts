import type { INestApplication } from '@nestjs/common';
import { GiftCardDetail } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  createProduct,
  detail,
  giftCardProduct,
  type GiftCardRestaurant,
  giftCardRestaurant,
  packageProduct,
  redeem,
  sell,
} from './gift-cards-setup';

// FEAT-025 acceptance 2 and 3: parallel redemptions of one card never take
// its balance below zero, and a package is used exactly once. Each request
// reads the card's version first, as a till would; the row lock on the card
// and the version check let exactly the right number through.

let tdb: TestDatabase;
let app: INestApplication;
let r: GiftCardRestaurant;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, maxConnections: 12 });
  r = await giftCardRestaurant(app, 'gc-conc');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('concurrent redemptions (FEAT-025 AC-2, AC-3)', () => {
  it('ten tills taking € 30 off a € 100 card at once: the balance never goes below zero', async () => {
    const product = await createProduct(r, giftCardProduct);
    const sold = await sell(r, product.id, { amountCents: 10000 });
    const results = await Promise.all(Array.from({ length: 10 }, () => redeem(r, sold.card, 3000)));
    const ok = results.filter((res) => res.status === 200);
    // All read version 1: one wins, the rest are stale. Nothing is taken twice.
    expect(ok).toHaveLength(1);
    for (const res of results) expect([200, 409]).toContain(res.status);
    const after = await detail(r, sold.card.id);
    expect(after.balanceCents).toBe(7000);
    expect(after.entries.filter((e) => e.kind === 'redeem')).toHaveLength(1);
  });

  it('retrying tills drain the card to exactly zero and no further', async () => {
    const product = await createProduct(r, { ...giftCardProduct, name: 'Bon 2' });
    const sold = await sell(r, product.id, { amountCents: 10000 });
    const till = async () => {
      for (let attempt = 0; attempt < 30; attempt++) {
        const current = await detail(r, sold.card.id);
        if (current.status !== 'active' || current.balanceCents < 3000) return 'refused';
        const res = await redeem(r, current, 3000);
        if (res.status === 200) return 'taken';
        if (res.status !== 409) throw new Error(JSON.stringify(res.body));
      }
      return 'gave up';
    };
    const outcomes = await Promise.all(Array.from({ length: 6 }, till));
    expect(outcomes.filter((o) => o === 'taken')).toHaveLength(3);
    const after = GiftCardDetail.parse(await detail(r, sold.card.id));
    expect(after.balanceCents).toBe(1000);
    expect(after.entries.every((e) => e.balanceAfterCents >= 0)).toBe(true);
    expect(after.entries.map((e) => e.balanceAfterCents)).toEqual([10000, 7000, 4000, 1000]);
  });

  it('a package redeemed by two tills at once is used once', async () => {
    const product = await createProduct(r, packageProduct);
    const sold = await sell(r, product.id);
    const results = await Promise.all([redeem(r, sold.card, undefined), redeem(r, sold.card, undefined)]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    const after = await detail(r, sold.card.id);
    expect(after).toMatchObject({ status: 'used', balanceCents: 0 });
    expect(after.entries.filter((e) => e.kind === 'redeem')).toHaveLength(1);
  });
});

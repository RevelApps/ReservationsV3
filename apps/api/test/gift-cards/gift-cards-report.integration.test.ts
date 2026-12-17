import type { INestApplication } from '@nestjs/common';
import { GiftCardList, GiftCardReport } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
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

// FEAT-025 handover item 12, acceptance 9 (register DR-171 g) against the real api and database:
//   - outstanding liability = issued − redeemed + reversed − expired − cancelled, per location and
//     for the organisation, and equal to the open balance of the active cards;
//   - a shared card: sold and owed at the location that sold it, its redemption counted where it was done;
//   - the organisation counts every card once, and its locations add up to it;
//   - the report of the month reproduces the list totals of the Gift cards screen;
//   - another organisation's cards never count; report.read and giftcard.read are both needed.
//
// The clock: Monday 16 November 2026, 12:00 in Amsterdam (the business date of the locations).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let a: GiftCardRestaurant;
let b: GiftCardRestaurant;
let secondA: string;
const clock = new FakeClock(new Date('2026-11-16T11:00:00.000Z'));
const TODAY = '2026-11-16';
const MONTH = { from: '2026-11-01', to: '2026-11-30' };
const q = `?from=${MONTH.from}&to=${MONTH.to}`;

const staff = (r: GiftCardRestaurant, path: string, body: object, locationId?: string) =>
  r.admin.send('post', r.path(path, locationId), body, { headers: idempotency() });

async function locationReport(r: GiftCardRestaurant, locationId?: string): Promise<GiftCardReport> {
  const res = await r.admin.send('get', r.path(`/reports/gift-cards${q}`, locationId));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return GiftCardReport.parse(res.body);
}

async function organisationReport(r: GiftCardRestaurant): Promise<GiftCardReport> {
  const res = await r.admin.send('get', `/orgs/${r.scope.organisationId}/reports/gift-cards${q}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return GiftCardReport.parse(res.body);
}

const reconcile = (l: GiftCardReport['liability']) =>
  l.issuedCents - l.redeemedCents + l.reversedCents - l.expiredCents - l.cancelledCents;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  a = await giftCardRestaurant(app, 'gc-rep-a');
  b = await giftCardRestaurant(app, 'gc-rep-b');
  secondA = await a.secondLocation('two');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();

  // Location A1: a partial redemption, its reversal and a second redemption; a cancelled card.
  const p1 = await createProduct(a, giftCardProduct);
  const c1 = await sell(a, p1.id, { amountCents: 5000 });
  expect((await redeem(a, c1.card, 2000)).status).toBe(200);
  const afterFirst = await detail(a, c1.card.id);
  const undo = await staff(a, `/gift-cards/${c1.card.id}/reversals`, {
    entryId: afterFirst.entries[1]!.id,
    reason: 'Verkeerd bedrag',
    version: afterFirst.version,
  });
  expect(undo.status, JSON.stringify(undo.body)).toBe(200);
  expect((await redeem(a, await detail(a, c1.card.id), 1500)).status).toBe(200);
  const c2 = await sell(a, p1.id, { amountCents: 2500 });
  const cancel = await staff(a, `/gift-cards/${c2.card.id}/cancel`, { reason: 'Terug', version: c2.card.version });
  expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);

  // A shared card sold at A1 and partly used at A2.
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO gift_card_product (organisation_id, location_id, kind, name, amounts_cents, validity_months)
     VALUES ($1, NULL, 'gift_card', 'Groepsbon', '{10000}', 24) RETURNING id`,
    [a.scope.organisationId],
  );
  const c3 = await sell(a, rows[0]!.id, { amountCents: 10000 });
  expect((await redeem(a, c3.card, 4000, a.admin, secondA)).status).toBe(200);

  // Location A2: its own card, expired by the sweep (its entry written as the sweep writes it).
  const own2 = await a.admin.send(
    'post',
    a.path('/gift-card-products', secondA),
    { ...giftCardProduct, name: 'Bon van A2' },
    { headers: idempotency() },
  );
  expect(own2.status, JSON.stringify(own2.body)).toBe(201);
  const c4 = await sell(a, own2.body.id as string, { amountCents: 3000, locationId: secondA });
  await owner.query(
    `INSERT INTO gift_card_entry (organisation_id, location_id, gift_card_id, seq, kind, amount_cents,
                                  balance_after_cents, business_date, occurred_at)
     VALUES ($1, $2, $3, 2, 'expire', -3000, 0, $4::date, now())`,
    [a.scope.organisationId, secondA, c4.card.id, TODAY],
  );
  await owner.query(`UPDATE gift_card SET status = 'expired' WHERE id = $1`, [c4.card.id]);

  // Another organisation sells too: it must never count.
  const pb = await createProduct(b, giftCardProduct);
  await sell(b, pb.id, { amountCents: 7000 });
}, 240_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the gift card report (FEAT-025 item 12, acceptance 9)', () => {
  it('per location: the period, and the liability reconciled with the open balances', async () => {
    const one = await locationReport(a);
    expect(one.period).toEqual({
      soldGiftCards: { count: 3, cents: 17500 },
      soldPackages: { count: 0, cents: 0 },
      redeemedCents: 3500,
      reversedCents: 2000,
      expiredCents: 0,
      cancelledCents: 2500,
    });
    // A1 owes its shared card's balance too, though part was used at A2.
    expect(one.liability).toEqual({
      asOf: MONTH.to,
      issuedCents: 17500,
      redeemedCents: 7500,
      reversedCents: 2000,
      expiredCents: 0,
      cancelledCents: 2500,
      outstandingCents: 9500,
    });
    expect(reconcile(one.liability)).toBe(one.liability.outstandingCents);
    const { rows } = await owner.query<{ open: string }>(
      `SELECT coalesce(sum((SELECT e.balance_after_cents FROM gift_card_entry e WHERE e.gift_card_id = c.id
                            ORDER BY e.seq DESC LIMIT 1)), 0)::text AS open
         FROM gift_card c WHERE c.location_id = $1 AND c.status = 'active'`,
      [a.scope.locationId],
    );
    expect(Number(rows[0]!.open)).toBe(9500);

    const two = await locationReport(a, secondA);
    expect(two.period).toMatchObject({
      soldGiftCards: { count: 1, cents: 3000 },
      redeemedCents: 4000,
      reversedCents: 0,
      expiredCents: 3000,
    });
    expect(two.liability).toMatchObject({
      issuedCents: 3000,
      redeemedCents: 0,
      expiredCents: 3000,
      outstandingCents: 0,
    });
    expect(reconcile(two.liability)).toBe(0);
    expect(two.products.find((p) => p.name === 'Groepsbon')).toMatchObject({ shared: true, redeemedCents: 4000 });
    expect(two.locations).toEqual([]);
  });

  it('the report of the month reproduces the totals of the Gift cards list', async () => {
    const report = await locationReport(a);
    const list = GiftCardList.parse((await a.admin.send('get', a.path('/gift-cards'))).body);
    expect(list.totals.soldMonthCents).toBe(report.period.soldGiftCards.cents + report.period.soldPackages.cents);
    expect(list.totals.redeemedMonthCents).toBe(report.period.redeemedCents - report.period.reversedCents);
    expect(list.totals.outstandingCents).toBe(report.liability.outstandingCents);
    expect(report.months.at(-1)).toMatchObject({ month: '2026-11', outstandingCents: 9500 });
  });

  it('the organisation: every card once, the locations add up, another organisation never counts', async () => {
    const all = await organisationReport(a);
    expect(all.locationId).toBeNull();
    expect(all.period).toEqual({
      soldGiftCards: { count: 4, cents: 20500 },
      soldPackages: { count: 0, cents: 0 },
      redeemedCents: 7500,
      reversedCents: 2000,
      expiredCents: 3000,
      cancelledCents: 2500,
    });
    expect(all.liability.outstandingCents).toBe(9500);
    expect(reconcile(all.liability)).toBe(all.liability.outstandingCents);
    expect(all.locations.map((l) => l.locationId).sort()).toEqual([a.scope.locationId, secondA].sort());
    const sum = (pick: (l: GiftCardReport['locations'][number]) => number) =>
      all.locations.reduce((total, l) => total + pick(l), 0);
    expect(sum((l) => l.liability.outstandingCents)).toBe(all.liability.outstandingCents);
    expect(sum((l) => l.liability.issuedCents)).toBe(all.liability.issuedCents);
    expect(sum((l) => l.period.redeemedCents)).toBe(all.period.redeemedCents);
    for (const line of all.locations) expect(reconcile(line.liability)).toBe(line.liability.outstandingCents);

    const other = await organisationReport(b);
    expect(other.liability).toMatchObject({ issuedCents: 7000, outstandingCents: 7000 });
    expect(other.period.soldGiftCards).toEqual({ count: 1, cents: 7000 });
  });

  it('another organisation is 404; both report.read and giftcard.read are needed; HQ only at organisation scope', async () => {
    expect((await b.admin.send('get', a.path(`/reports/gift-cards${q}`))).status).toBe(404);
    expect((await b.admin.send('get', `/orgs/${a.scope.organisationId}/reports/gift-cards${q}`)).status).toBe(404);
    // Floor staff read gift cards but not reports.
    const floor = await a.staff('floor_staff');
    expect((await floor.send('get', a.path(`/reports/gift-cards${q}`))).status).toBe(403);
    // A location manager has both at the location, not organisation-wide.
    const manager = await a.staff('location_manager');
    expect((await manager.send('get', a.path(`/reports/gift-cards${q}`))).status).toBe(200);
    expect((await manager.send('get', `/orgs/${a.scope.organisationId}/reports/gift-cards${q}`)).status).toBe(403);
    // The read-only role holds both.
    const reader = await a.staff('read_only');
    expect((await reader.send('get', a.path(`/reports/gift-cards${q}`))).status).toBe(200);
  });

  it('refuses a period longer than a report allows', async () => {
    const res = await a.admin.send('get', a.path('/reports/gift-cards?from=2025-01-01&to=2026-11-30'));
    expect(res.status).toBe(422);
  });
});

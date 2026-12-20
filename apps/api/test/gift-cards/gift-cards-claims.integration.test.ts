import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  GiftCardDetail,
  GiftCardProduct,
  MonthAvailability,
  PublicGiftCardCheck,
  PublicReservationResult,
  ReservationGiftCardLine,
  SoldGiftCard,
} from '@guestit/contracts';
import { giftCardSweep } from '@guestit/backend';
import type { Logger } from '@guestit/observability/node';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { eventually, startTestWorker } from '../support/test-worker';
import { giftCardProduct, packageProduct } from './gift-cards-setup';

// FEAT-025 P1 slice 3 (registers DR-164, DR-170) against the real api, worker and database:
//   - the widget's code check: what the card is, one 404 for every reason it
//     cannot be used, and misses counted per IP (acceptance 6 and § 3.4);
//   - a package booked with its code: its reservation type, a claim in the
//     booking's transaction, never two live bookings, nothing booked after its
//     last day (acceptance 4); a gift card is only noted;
//   - the sweep: redeemed once the guest arrived, released when the booking
//     was cancelled, a no-show left to staff (acceptance 3, 5);
//   - expiry on the first business day after the last day, across the change
//     to winter time (acceptance 7), and the reminder 30 days ahead, once.
//
// The restaurant (capacity-setup.ts): dinner every day 17:00–22:00,
// Europe/Amsterdam, public address pub-<key>. The clock starts on Tuesday
// 20 October 2026, 12:00 in Amsterdam; winter time starts on Sunday 25 October.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Awaited<ReturnType<typeof startTestWorker>>;
let r: Restaurant;
let pkg: GiftCardProduct;
let card: GiftCardProduct;
let typeId: string;
const KEY = 'gc-claims';
const clock = new FakeClock(new Date('2026-10-20T10:00:00.000Z'));
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined } as unknown as Logger;

const err = (res: { body: unknown }) => ErrorEnvelope.parse(res.body).error;
const sweep = () => giftCardSweep(worker.db, worker.queue, clock.now(), quiet);
let ips = 0;
const guestIp = () => `192.0.2.${(ips = (ips % 250) + 1)}`;

function check(code: string, ip = guestIp()) {
  return request(app.getHttpServer())
    .post(`/public/book/pub-${KEY}/gift-card-check`)
    .set('X-Forwarded-For', ip)
    .set(idempotency())
    .send({ code });
}

let guests = 0;
function book(extra: Record<string, unknown>) {
  return request(app.getHttpServer())
    .post(`/public/book/pub-${KEY}/reservations`)
    .set('X-Forwarded-For', guestIp())
    .set(idempotency())
    .send({
      date: '2026-10-22',
      time: '18:00',
      partySize: 2,
      language: 'nl',
      guest: { name: 'Lotte Bakker', email: `claim-${(guests += 1)}@example.test`, phone: '+31 6 1234 5678' },
      ...extra,
    });
}

async function product(body: object): Promise<GiftCardProduct> {
  const res = await r.admin.send('post', r.path('/gift-card-products'), body, { headers: idempotency() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return GiftCardProduct.parse(res.body);
}

async function sell(productId: string, extra: Record<string, unknown> = {}): Promise<SoldGiftCard & { code: string }> {
  const res = await r.admin.send(
    'post',
    r.path('/gift-cards'),
    { productId, buyerName: 'Anna de Boer', buyerEmail: 'anna@example.test', paymentMethod: 'till', ...extra },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return SoldGiftCard.parse(res.body) as SoldGiftCard & { code: string };
}

async function detail(id: string): Promise<GiftCardDetail> {
  const res = await r.admin.send('get', r.path(`/gift-cards/${id}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return GiftCardDetail.parse(res.body);
}

async function line(reservationId: string): Promise<ReservationGiftCardLine['line']> {
  const res = await r.admin.send('get', r.path(`/reservations/${reservationId}/gift-card`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ReservationGiftCardLine.parse(res.body).line;
}

const staff = (method: 'post', path: string, body: object) =>
  r.admin.send(method, r.path(path), body, { headers: idempotency() });

beforeAll(async () => {
  // Each guest request comes from its own IP (X-Forwarded-For), which the
  // app only reads behind TRUST_PROXY — as in public-booking.integration.test.ts.
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  worker = await startTestWorker(tdb.appUrl, { now: () => clock.now() });
  r = await restaurant(app, KEY);
  const type = await staff('post', '/reservation-types', { name: 'Chef’s table', colour: '#AA3311', active: true });
  expect(type.status, JSON.stringify(type.body)).toBe(201);
  typeId = type.body.id as string;
  pkg = await product({ ...packageProduct, reservationTypeId: typeId });
  card = await product(giftCardProduct);
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await worker?.stop();
  await app?.close();
  await tdb?.stop();
  delete process.env.TRUST_PROXY;
});

describe('products (slice 3)', () => {
  it('a package keeps its reservation type and the reminder switch; a gift card cannot have a type', async () => {
    expect(pkg).toMatchObject({ reservationTypeId: typeId, expiryReminder: true });
    const refused = await r.admin.send(
      'post',
      r.path('/gift-card-products'),
      { ...giftCardProduct, name: 'Met type', reservationTypeId: typeId },
      { headers: idempotency() },
    );
    expect(refused.status).toBe(422);
    const unknown = await r.admin.send(
      'post',
      r.path('/gift-card-products'),
      { ...packageProduct, name: 'Vreemd type', reservationTypeId: '00000000-0000-7000-8000-000000000000' },
      { headers: idempotency() },
    );
    expect(unknown.status).toBe(422);
    expect(err(unknown).details).toEqual([{ field: 'reservationTypeId', code: 'unknown' }]);
  });
});

describe('the widget code check (FEAT-025 § 3.4)', () => {
  it('answers what a package books with; the code is never echoed', async () => {
    const sold = await sell(pkg.id);
    const res = await check(sold.code.toLowerCase().replaceAll('-', ' '));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(PublicGiftCardCheck.parse(res.body)).toMatchObject({
      kind: 'package',
      packageGuests: 2,
      reservationTypeId: typeId,
      balanceCents: 17900,
    });
    expect(JSON.stringify(res.body)).not.toContain(sold.code);
  });

  it('one 404 for unknown and cancelled; five misses from one IP and the check waits', async () => {
    const sold = await sell(card.id, { amountCents: 2500 });
    await staff('post', `/gift-cards/${sold.card.id}/cancel`, { reason: 'Terug', version: sold.card.version });
    const ip = '198.18.0.7';
    const cancelled = await check(sold.code, ip);
    expect(cancelled.status).toBe(404);
    expect(err(cancelled).code).toBe('GIFT_CARD_NOT_FOUND');
    for (let i = 0; i < 4; i += 1) expect((await check('ABCD-EFGH-JKLM-NPQ2', ip)).status).toBe(404);
    const another = await sell(card.id, { amountCents: 2500 });
    expect((await check(another.code, ip)).status).toBe(429);
    expect((await check(another.code)).status).toBe(200);
  });
});

describe('booking a package through the widget (acceptance 4, 5)', () => {
  it('books with the package’s type and reserves it; a second booking with the code is refused', async () => {
    const sold = await sell(pkg.id);
    const res = await book({ giftCardCode: sold.code });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { reservation } = PublicReservationResult.parse(res.body);
    const staffView = await r.admin.send('get', r.path(`/reservations/${reservation.id}`));
    expect(staffView.body.reservationTypeId).toBe(typeId);
    expect(await line(reservation.id)).toMatchObject({
      claim: { kind: 'package', status: 'reserved' },
      card: { id: sold.card.id, balanceCents: 17900 },
    });
    const twice = await book({ giftCardCode: sold.code });
    expect(twice.status).toBe(404);
    expect(err(twice).code).toBe('GIFT_CARD_NOT_FOUND');
    expect((await check(sold.code)).status).toBe(404);
  });

  it('DR-191 (K), review round 4: a staff-only type gets times and a hold only with its package’s own usable code', async () => {
    const created = await staff('post', '/reservation-types', {
      name: 'Besloten proeverij',
      colour: '#335577',
      active: true,
      visibility: 'staff',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const staffType = created.body.id as string;
    const staffPackage = await product({
      ...packageProduct,
      name: 'Besloten proeverij voor twee',
      reservationTypeId: staffType,
    });
    const paths = [
      `/availability?date=2026-10-27&pax=2&type=${staffType}`,
      `/availability/month?month=2026-10&pax=2&type=${staffType}`,
    ];
    const get = (path: string, code?: string, ip = guestIp()) => {
      const req = request(app.getHttpServer()).get(`/public/book/pub-${KEY}${path}`).set('X-Forwarded-For', ip);
      return code ? req.set('X-Gift-Card-Code', code) : req;
    };
    const hold = (time: string, code?: string) => {
      const req = request(app.getHttpServer())
        .post(`/public/book/pub-${KEY}/holds`)
        .set('X-Forwarded-For', guestIp())
        .set(idempotency());
      return (code ? req.set('X-Gift-Card-Code', code) : req).send({
        date: '2026-10-27',
        time,
        partySize: 2,
        reservationTypeId: staffType,
      });
    };
    /** Day, month and a hold with this code (or none) all answer `status`; a refusal is the type unknown. */
    const expectAll = async (status: 200 | 422, code: string | undefined, label: string) => {
      for (const path of paths) {
        const res = await get(path, code);
        expect(res.status, `${label} ${path} ${JSON.stringify(res.body)}`).toBe(status);
        if (status === 422) expect(err(res).details, label).toEqual([{ field: 'reservationTypeId', code: 'unknown' }]);
      }
      const held = await hold('18:30', code);
      expect(held.status, `${label} hold ${JSON.stringify(held.body)}`).toBe(status === 200 ? 201 : 422);
      if (held.status === 201) {
        await owner.query('DELETE FROM capacity_hold WHERE id = $1', [held.body.id]);
      }
    };

    const sold = await sell(staffPackage.id);
    expect(PublicGiftCardCheck.parse((await check(sold.code)).body).reservationTypeId).toBe(staffType);
    // A card exists, but without its code the type stays unknown (review round 4: the round-3 rule was too wide).
    await expectAll(422, undefined, 'no code');
    // Another package's valid code does not open this type.
    await expectAll(422, (await sell(pkg.id)).code, 'other package');
    // The package's own code: times, a hold, and the booking.
    await expectAll(200, sold.code, 'valid code');
    const held = await hold('19:00', sold.code);
    expect(held.status, JSON.stringify(held.body)).toBe(201);
    const res = await book({ giftCardCode: sold.code, date: '2026-10-27', time: '19:00', holdId: held.body.id });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { reservation } = PublicReservationResult.parse(res.body);
    expect((await r.admin.send('get', r.path(`/reservations/${reservation.id}`))).body.reservationTypeId).toBe(
      staffType,
    );
    // Without the code the booking still refuses the staff type.
    expect((await book({ date: '2026-10-27', time: '20:00', reservationTypeId: staffType })).status).toBe(422);
    // The card is now reserved for that booking: its code no longer opens the type.
    await expectAll(422, sold.code, 'claimed card');

    // A card past its last day, and a day after the last day of a card still valid now.
    const expired = await sell(staffPackage.id);
    // As the sweep leaves it after its last day.
    await owner.query(`UPDATE gift_card SET status = 'expired' WHERE id = $1`, [expired.card.id]);
    await expectAll(422, expired.code, 'expired card');
    const ending = await sell(staffPackage.id);
    await owner.query(`UPDATE gift_card SET expires_on = '2026-10-25' WHERE id = $1`, [ending.card.id]);
    expect((await get(paths[0]!, ending.code)).status, 'after the last day').toBe(422);

    // Archived after the sale, the package still books with its type for a usable card's own code (review round 3).
    const unused = await sell(staffPackage.id);
    await owner.query('UPDATE gift_card_product SET archived_at = now() WHERE id = $1', [staffPackage.id]);
    await expectAll(200, unused.code, 'archived package');
    await expectAll(422, undefined, 'archived package, no code');

    // A code that cannot be used counts as a miss for the IP, as at the code check; after five, codes are ignored.
    const ip = '198.18.0.9';
    for (let i = 0; i < 5; i += 1) expect((await get(paths[0]!, 'ABCD-EFGH-JKLM-NPQ3', ip)).status).toBe(422);
    expect((await get(paths[0]!, unused.code, ip)).status, 'blocked IP').toBe(422);
    expect((await get(paths[0]!, unused.code)).status, 'other IP').toBe(200);
  });

  it('a booking after the last day books nothing', async () => {
    const sold = await sell(pkg.id);
    await owner.query(`UPDATE gift_card SET expires_on = '2026-10-21' WHERE id = $1`, [sold.card.id]);
    const before = await owner.query(`SELECT count(*)::int AS n FROM reservation WHERE location_id = $1`, [
      r.scope.locationId,
    ]);
    const res = await book({ giftCardCode: sold.code, date: '2026-10-22' });
    expect(res.status).toBe(404);
    const after = await owner.query(`SELECT count(*)::int AS n FROM reservation WHERE location_id = $1`, [
      r.scope.locationId,
    ]);
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it('the sweep redeems once the guest arrived — once — and the card is used', async () => {
    const sold = await sell(pkg.id);
    const { reservation } = PublicReservationResult.parse((await book({ giftCardCode: sold.code })).body);
    expect(
      (await staff('post', `/reservations/${reservation.id}/visit`, { visitStatus: 'arrived' })).status,
    ).toBeLessThan(300);
    await sweep();
    await sweep();
    const used = await detail(sold.card.id);
    expect(used.status).toBe('used');
    expect(used.entries.filter((e) => e.kind === 'redeem')).toEqual([
      expect.objectContaining({ amountCents: -17900, balanceAfterCents: 0, reservationId: reservation.id }),
    ]);
    expect(used.claims).toEqual([expect.objectContaining({ reservationId: reservation.id, status: 'redeemed' })]);
  });

  it('a cancelled booking releases the package; the code books again', async () => {
    const sold = await sell(pkg.id);
    const { reservation } = PublicReservationResult.parse((await book({ giftCardCode: sold.code })).body);
    expect((await staff('post', `/reservations/${reservation.id}/cancel`, {})).status).toBeLessThan(300);
    // Before the sweep the code already books again: the cancelled booking no longer holds it.
    const again = await book({ giftCardCode: sold.code });
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    await sweep();
    const claims = (await detail(sold.card.id)).claims;
    expect(claims.map((c) => c.status).sort()).toEqual(['released', 'reserved']);
  });

  it('a no-show is left to staff, who may release it with the card version', async () => {
    const sold = await sell(pkg.id);
    const { reservation } = PublicReservationResult.parse((await book({ giftCardCode: sold.code })).body);
    expect((await staff('post', `/reservations/${reservation.id}/no-show`, {})).status).toBeLessThan(300);
    await sweep();
    const held = await detail(sold.card.id);
    expect(held.claims).toEqual([expect.objectContaining({ status: 'reserved' })]);
    const floor = await r.admin.send('get', r.path(`/gift-cards/${sold.card.id}`));
    const released = await staff('post', `/gift-cards/${sold.card.id}/claims/${held.claims[0]!.id}/release`, {
      version: GiftCardDetail.parse(floor.body).version,
    });
    expect(released.status, JSON.stringify(released.body)).toBe(200);
    expect(GiftCardDetail.parse(released.body).claims[0]!.status).toBe('released');
    expect((await check(sold.code)).status).toBe(200);
  });

  it('staff redeeming a reserved package at the counter redeem its claim', async () => {
    const sold = await sell(pkg.id);
    const { reservation } = PublicReservationResult.parse((await book({ giftCardCode: sold.code })).body);
    const res = await staff('post', `/gift-cards/${sold.card.id}/redemptions`, { version: sold.card.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const after = GiftCardDetail.parse(res.body);
    expect(after.entries.at(-1)).toMatchObject({ kind: 'redeem', reservationId: reservation.id });
    expect(after.claims[0]!.status).toBe('redeemed');
  });

  it('a gift card code is only noted: nothing is deducted', async () => {
    const sold = await sell(card.id, { amountCents: 5000 });
    // Its own slot: the tests above fill the tables at the default 18:00.
    const { reservation } = PublicReservationResult.parse(
      (await book({ giftCardCode: sold.code, time: '20:00' })).body,
    );
    expect(await line(reservation.id)).toMatchObject({
      claim: { kind: 'gift_card', status: 'noted' },
      card: { balanceCents: 5000 },
    });
    expect((await detail(sold.card.id)).entries.map((e) => e.kind)).toEqual(['issue']);
  });
});

describe('a staff-only type and the guest’s code (Codex review 20-12)', () => {
  let staffType: string;
  let staffPackage: GiftCardProduct;
  /** A code in the right form that matches no card. */
  const unusable = 'ABCD-EFGH-JKLM-NPQ4';
  const get = (target: INestApplication, path: string, ip: string, code?: string) => {
    const req = request(target.getHttpServer()).get(`/public/book/pub-${KEY}${path}`).set('X-Forwarded-For', ip);
    return code ? req.set('X-Gift-Card-Code', code) : req;
  };

  beforeAll(async () => {
    const created = await staff('post', '/reservation-types', {
      name: 'Besloten diner',
      colour: '#553377',
      active: true,
      visibility: 'staff',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    staffType = created.body.id as string;
    staffPackage = await product({ ...packageProduct, name: 'Besloten diner voor twee', reservationTypeId: staffType });
  });

  it('concurrent unusable codes never wait for a second connection while a transaction holds one', async () => {
    // A small pool, so the concurrent requests take every connection: a miss written through the pool while the
    // request's own transaction is open waits for one that never comes (5 s connect timeout, then a 500).
    const small = await startTestApp({ url: tdb.appUrl, memberships: false, clock, maxConnections: 2 });
    try {
      const ips = Array.from({ length: 10 }, (_, i) => `198.18.20.${i + 1}`);
      const answers = await Promise.all(
        ips.map((ip) => get(small, `/availability?date=2026-10-27&pax=2&type=${staffType}`, ip, unusable)),
      );
      expect(
        answers.map((a) => a.status),
        JSON.stringify(answers.map((a) => a.body)),
      ).toEqual(ips.map(() => 422));
      for (const a of answers) expect(err(a).details).toEqual([{ field: 'reservationTypeId', code: 'unknown' }]);
      // Every unusable code is still counted, once, against its own IP.
      const misses = await owner.query(
        `SELECT ip, count(*)::int AS n FROM public_request WHERE kind = 'gift_card_miss' AND ip = ANY($1) GROUP BY ip`,
        [ips],
      );
      expect(misses.rows.map((row) => [row.ip, row.n]).sort()).toEqual(ips.map((ip) => [ip, 1]).sort());
    } finally {
      await small.close();
    }
  }, 60_000);

  it('the month of a staff-only type ends with the last day of the card whose code opened it', async () => {
    const open = await sell(staffPackage.id);
    const ending = await sell(staffPackage.id);
    await owner.query(`UPDATE gift_card SET expires_on = '2026-10-25' WHERE id = $1`, [ending.card.id]);
    const month = async (code: string) => {
      const res = await get(app, `/availability/month?month=2026-10&pax=2&type=${staffType}`, guestIp(), code);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return Object.fromEntries(MonthAvailability.parse(res.body).days.map((d) => [d.date, d.status]));
    };
    const after = ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31'];
    // A card without that last day: the days after the 25th are open for this type.
    const full = await month(open.code);
    for (const date of after) expect(full[date], date).toBe('bookable');
    // The card ending on the 25th: those days are outside its booking window, as its day and hold are refused.
    const ended = await month(ending.code);
    for (const date of after) expect(ended[date], date).toBe('outside');
    for (const date of ['2026-10-21', '2026-10-25']) expect(ended[date], date).toBe(full[date]);
    expect(
      (await get(app, `/availability?date=2026-10-26&pax=2&type=${staffType}`, guestIp(), ending.code)).status,
    ).toBe(422);
    // The month is shared (cached) with every other asker: the other card still sees its days.
    expect((await month(open.code))['2026-10-31']).toBe('bookable');
  });

  it('with gift cards not configured, a code gives a staff-only type the answer of a type that does not exist', async () => {
    const off = await startTestApp({ url: tdb.appUrl, memberships: false, clock, giftCards: false });
    try {
      let n = 0;
      const ip = () => `198.18.30.${(n += 1)}`;
      const answers = async (type: string, code?: string) => {
        const day = await get(off, `/availability?date=2026-10-27&pax=2&type=${type}`, ip(), code);
        const month = await get(off, `/availability/month?month=2026-10&pax=2&type=${type}`, ip(), code);
        const holding = request(off.getHttpServer())
          .post(`/public/book/pub-${KEY}/holds`)
          .set('X-Forwarded-For', ip())
          .set(idempotency());
        const hold = await (code ? holding.set('X-Gift-Card-Code', code) : holding).send({
          date: '2026-10-27',
          time: '18:30',
          partySize: 2,
          reservationTypeId: type,
        });
        return [day, month, hold].map((res) => {
          const error = ErrorEnvelope.safeParse(res.body).data?.error;
          return { status: res.status, code: error?.code ?? null, details: error?.details ?? null };
        });
      };
      const missing = await answers('00000000-0000-7000-8000-000000000000', unusable);
      expect(missing.map((a) => a.status)).toEqual([422, 422, 422]);
      expect(await answers(staffType, unusable)).toEqual(missing);
      expect(await answers(staffType)).toEqual(missing);
    } finally {
      await off.close();
    }
  }, 60_000);
});

describe('a shared package books with the location’s own type only while HQ allows it (DR-174 h)', () => {
  const hq = (suffix = '') => `/orgs/${r.scope.organisationId}/gift-card-products${suffix}`;
  const link = (productId: string) => r.path(`/gift-card-products/${productId}/reservation-type`);
  const typeOf = async (reservationId: string) =>
    (await r.admin.send('get', r.path(`/reservations/${reservationId}`))).body.reservationTypeId as string | null;
  const on = { date: '2026-10-23', time: '19:00' };
  let shared: GiftCardProduct;

  async function setSwitch(value: boolean): Promise<void> {
    const res = await r.admin.send(
      'put',
      hq(`/${shared.id}`),
      { ...packageProduct, active: true, locationsMayLinkType: value, version: shared.version },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    shared = GiftCardProduct.parse(res.body);
  }

  beforeAll(async () => {
    const made = await r.admin.send('post', hq(), packageProduct, { headers: idempotency() });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    shared = GiftCardProduct.parse(made.body);
  });

  it('switched off (the default): a normal table, as before', async () => {
    const sold = await sell(shared.id);
    expect(PublicGiftCardCheck.parse((await check(sold.code)).body).reservationTypeId).toBeNull();
    const res = await book({ giftCardCode: sold.code, ...on });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await typeOf(PublicReservationResult.parse(res.body).reservation.id)).toBeNull();
  });

  it('allowed but not linked here: still a normal table', async () => {
    await setSwitch(true);
    const sold = await sell(shared.id);
    expect(PublicGiftCardCheck.parse((await check(sold.code)).body).reservationTypeId).toBeNull();
  });

  it('allowed and linked: the check and the booking use the location’s type', async () => {
    const saved = await r.admin.send(
      'put',
      link(shared.id),
      { reservationTypeId: typeId, version: 0 },
      {
        headers: idempotency(),
      },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const sold = await sell(shared.id);
    expect(PublicGiftCardCheck.parse((await check(sold.code)).body).reservationTypeId).toBe(typeId);
    const res = await book({ giftCardCode: sold.code, ...on });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await typeOf(PublicReservationResult.parse(res.body).reservation.id)).toBe(typeId);
    // The guest cannot pick another type for the package.
    const other = await staff('post', '/reservation-types', { name: 'Lunch', colour: '#116633', active: true });
    const another = await sell(shared.id);
    const refused = await book({ giftCardCode: another.code, ...on, reservationTypeId: other.body.id });
    expect(refused.status).toBe(422);
    expect(err(refused).details).toEqual([{ field: 'reservationTypeId', code: 'package_type' }]);
  });

  it('HQ switching it off again: the kept link stops applying', async () => {
    await setSwitch(false);
    expect((await r.admin.send('get', link(shared.id))).body).toMatchObject({
      allowed: false,
      reservationTypeId: typeId,
    });
    const sold = await sell(shared.id);
    expect(PublicGiftCardCheck.parse((await check(sold.code)).body).reservationTypeId).toBeNull();
    const res = await book({ giftCardCode: sold.code, date: '2026-10-23', time: '20:00' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(await typeOf(PublicReservationResult.parse(res.body).reservation.id)).toBeNull();
  });

  it('switched on again, the kept link applies again; the link is this location’s row only', async () => {
    await setSwitch(true);
    const sold = await sell(shared.id);
    // The row is this location's only; row-level security keeps it there.
    const { rows } = await owner.query(
      `SELECT location_id FROM gift_card_product_location_type WHERE product_id = $1`,
      [shared.id],
    );
    expect(rows).toEqual([{ location_id: r.scope.locationId }]);
    expect(PublicGiftCardCheck.parse((await check(sold.code)).body).reservationTypeId).toBe(typeId);
  });
});

describe('another organisation (three locks)', () => {
  it('cannot read the line of a reservation, release a claim or use the code at its own page', async () => {
    const other = await restaurant(app, `${KEY}-b`);
    const sold = await sell(pkg.id);
    // Its own slot: the tests above fill the tables at the default 18:00.
    const { reservation } = PublicReservationResult.parse(
      (await book({ giftCardCode: sold.code, time: '20:30' })).body,
    );
    const claim = (await detail(sold.card.id)).claims[0]!;
    expect((await other.admin.send('get', other.path(`/reservations/${reservation.id}/gift-card`))).status).toBe(404);
    const release = await other.admin.send(
      'post',
      other.path(`/gift-cards/${sold.card.id}/claims/${claim.id}/release`),
      { version: 1 },
      { headers: idempotency() },
    );
    expect(release.status).toBe(404);
    const foreign = await request(app.getHttpServer())
      .post(`/public/book/pub-${KEY}-b/gift-card-check`)
      .set('X-Forwarded-For', guestIp())
      .set(idempotency())
      .send({ code: sold.code });
    expect(foreign.status).toBe(404);
  });
});

describe('expiry and the reminder (acceptance 7; § 3.5)', () => {
  it('expires on the first business day after the last day, across the change to winter time', async () => {
    const sold = await sell(card.id, { amountCents: 2500 });
    await owner.query(`UPDATE gift_card SET expires_on = '2026-10-25' WHERE id = $1`, [sold.card.id]);
    // Sunday 25 October, 23:30 in Amsterdam (winter time, UTC+1): still the last day.
    clock.advance(new Date('2026-10-25T22:30:00.000Z').getTime() - clock.now().getTime());
    await sweep();
    expect((await detail(sold.card.id)).status).toBe('active');
    // Monday 26 October, 00:30 in Amsterdam: the next business day.
    clock.advance(new Date('2026-10-25T23:30:00.000Z').getTime() - clock.now().getTime());
    await sweep();
    await sweep();
    const gone = await detail(sold.card.id);
    expect(gone.status).toBe('expired');
    expect(gone.balanceCents).toBe(0);
    expect(gone.entries.filter((e) => e.kind === 'expire')).toEqual([
      expect.objectContaining({ amountCents: -2500, businessDate: '2026-10-26' }),
    ]);
    const audit = await owner.query(
      `SELECT count(*)::int AS n FROM audit_event WHERE action = 'giftcard.expire' AND entity_id = $1`,
      [sold.card.id],
    );
    expect(audit.rows[0].n).toBe(1);
  });

  it('reminds the buyer once, 30 days ahead, with the balance left; extending reminds again', async () => {
    clock.advance(new Date('2026-10-27T10:00:00.000Z').getTime() - clock.now().getTime());
    const to = 'remind@example.test';
    const sold = await sell(card.id, { amountCents: 5000, buyerEmail: to });
    // The worker sends the queued e-mails of the earlier tests first (about two a second): allow 45 s.
    await eventually(() => expect(worker.transport.to(to)).toHaveLength(1), 45_000); // the voucher
    await staff('post', `/gift-cards/${sold.card.id}/redemptions`, { amountCents: 2000, version: sold.card.version });
    await owner.query(`UPDATE gift_card SET expires_on = '2026-11-30' WHERE id = $1`, [sold.card.id]);
    await sweep(); // 34 days ahead: no reminder yet
    clock.advance(new Date('2026-10-31T10:00:00.000Z').getTime() - clock.now().getTime());
    await sweep();
    await sweep();
    const [, reminder] = await eventually(() => {
      const mails = worker.transport.to(to);
      expect(mails).toHaveLength(2);
      return mails;
    });
    expect(reminder!.subject).toMatch(/verloopt op 30 november 2026$/);
    // The amount is formatted by Intl: a non-breaking space after the euro sign.
    expect(reminder!.text).toMatch(/Er staat nog €\s?30,00 op/);
    const current = await detail(sold.card.id);
    await staff('post', `/gift-cards/${sold.card.id}/extend`, { expiresOn: '2026-12-15', version: current.version });
    // The new last day is 45 days ahead: no reminder yet (the 30-day rule, FEATURE-PROMPT § 3.5).
    await sweep();
    const reminders = await owner.query(
      `SELECT count(*)::int AS n FROM notification WHERE gift_card_id = $1 AND template = 'gift_card_expiry_reminder'`,
      [sold.card.id],
    );
    expect(reminders.rows[0].n).toBe(1);
    // 30 days before the new last day the card is reminded again. The clock goes
    // back afterwards, so the next test runs on 31 October as written.
    const back = clock.now().getTime();
    clock.advance(new Date('2026-11-15T10:00:00.000Z').getTime() - back);
    await sweep();
    await eventually(() => expect(worker.transport.to(to)).toHaveLength(3));
    clock.advance(back - clock.now().getTime());
    // The worker delivers the mails; `eventually` waits up to 15 s, so the test may too.
  }, 60_000);

  it('no reminder when the product says no, or nothing is left', async () => {
    const silent = await product({ ...giftCardProduct, name: 'Zonder herinnering', expiryReminder: false });
    const to = 'no-remind@example.test';
    const sold = await sell(silent.id, { amountCents: 2500, buyerEmail: to });
    await owner.query(`UPDATE gift_card SET expires_on = '2026-11-10' WHERE id = $1`, [sold.card.id]);
    await eventually(() => expect(worker.transport.to(to)).toHaveLength(1));
    await sweep();
    const rows = await owner.query(
      `SELECT count(*)::int AS n FROM notification WHERE gift_card_id = $1 AND template = 'gift_card_expiry_reminder'`,
      [sold.card.id],
    );
    expect(rows.rows[0].n).toBe(0);
  }, 60_000);
});

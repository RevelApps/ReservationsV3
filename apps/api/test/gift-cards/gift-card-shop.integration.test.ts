import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  GiftCardCheckout,
  GiftCardDetail,
  GiftCardProduct,
  GiftCardShopSettings,
  LocationPaymentSettings,
  PublicGiftCardOrder,
  PublicShop,
} from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, grantPlatform, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { eventually, PUBLIC_BASE_URL, startTestWorker } from '../support/test-worker';
import { giftCardProduct, packageProduct } from './gift-cards-setup';

// FEAT-025 P2 (ADR 0020, Proposed; DR-171 b): the online shop against the real
// api, worker and database, with the simulated provider (never real money):
//   - off until the location switches its shop on; off without a provider;
//   - the server computes the amount: a tampered amount or price is refused;
//   - order → simulated paid → the card is issued once, with its `issue`
//     entry, `online` label and voucher e-mail; repeated polls, simulations
//     and exchange calls change nothing;
//   - a forged exchange call for an unknown order has no effect;
//   - another organisation's slug or staff get 404;
//   - an unpaid order expires; a cancelled one stays cancelled;
//   - the refund: unused, online, within 14 days; anything else is a 409.
//
// NOT RUN on the machine that wrote it (no PostgreSQL there); run with
// `npm run test:integration`.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Awaited<ReturnType<typeof startTestWorker>>;
let r: Restaurant;
let other: Restaurant;
let card: GiftCardProduct;
let pkg: GiftCardProduct;
let silent: GiftCardProduct;
const KEY = 'gc-shop';
const OTHER = 'gc-shop-other';
const clock = new FakeClock(new Date('2026-12-11T10:00:00.000Z'));
const saved = { provider: process.env.PAYMENTS_PROVIDER, base: process.env.PUBLIC_BOOKING_BASE_URL };

const err = (res: { body: unknown }) => ErrorEnvelope.parse(res.body).error;
let ips = 0;
const guestIp = () => `198.51.100.${(ips = (ips % 250) + 1)}`;
let buyers = 0;

const guest = (slug = KEY) => ({
  get: (suffix = '') =>
    request(app.getHttpServer()).get(`/public/shop/pub-${slug}${suffix}`).set('X-Forwarded-For', guestIp()),
  post: (suffix: string, body: object, key = idempotency()) =>
    request(app.getHttpServer())
      .post(`/public/shop/pub-${slug}${suffix}`)
      .set('X-Forwarded-For', guestIp())
      .set(key)
      .send(body),
});

function orderBody(extra: Record<string, unknown> = {}) {
  return {
    productId: card.id,
    amountCents: 2500,
    buyerName: 'Sanne Visser',
    buyerEmail: `shop-${(buyers += 1)}@example.test`,
    recipientName: 'Ruben',
    message: 'Fijne feestdagen!',
    termsAccepted: true,
    ...extra,
  };
}

async function order(extra: Record<string, unknown> = {}) {
  const body = orderBody(extra);
  const res = await guest().post('/orders', body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { checkout: GiftCardCheckout.parse(res.body), email: body.buyerEmail as string };
}

async function simulate(token: string, outcome: 'paid' | 'cancelled') {
  const res = await guest().post(`/orders/${token}/simulate`, { outcome });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return PublicGiftCardOrder.parse(res.body);
}

async function orderRow(token: string) {
  const { rows } = await owner.query(
    `SELECT id, status, gift_card_id, amount_cents FROM gift_card_order WHERE return_token_hash = sha256($1::bytea)`,
    [Buffer.from(token, 'utf8')],
  );
  return rows[0] as { id: string; status: string; gift_card_id: string | null; amount_cents: number };
}

async function product(body: object): Promise<GiftCardProduct> {
  const res = await r.admin.send('post', r.path('/gift-card-products'), body, { headers: idempotency() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return GiftCardProduct.parse(res.body);
}

async function switchShop(target: Restaurant, enabled: boolean) {
  const current = GiftCardShopSettings.parse((await target.admin.send('get', target.path('/gift-card-shop'))).body);
  const res = await target.admin.send(
    'put',
    target.path('/gift-card-shop'),
    { enabled, version: current.version },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return GiftCardShopSettings.parse(res.body);
}

async function detail(id: string): Promise<GiftCardDetail> {
  const res = await r.admin.send('get', r.path(`/gift-cards/${id}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return GiftCardDetail.parse(res.body);
}

beforeAll(async () => {
  process.env.PAYMENTS_PROVIDER = 'simulated';
  process.env.PUBLIC_BOOKING_BASE_URL = PUBLIC_BASE_URL;
  // Each guest request comes from its own IP (X-Forwarded-For), which the
  // app only reads behind TRUST_PROXY — as in public-booking.integration.test.ts.
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  worker = await startTestWorker(tdb.appUrl, { now: () => clock.now() });
  r = await restaurant(app, KEY);
  other = await restaurant(app, OTHER);
  card = await product(giftCardProduct);
  pkg = await product(packageProduct);
  silent = await product({ ...giftCardProduct, name: 'Zonder bericht', messageEnabled: false });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await worker?.stop();
  await app?.close();
  await tdb?.stop();
  if (saved.provider === undefined) delete process.env.PAYMENTS_PROVIDER;
  else process.env.PAYMENTS_PROVIDER = saved.provider;
  if (saved.base === undefined) delete process.env.PUBLIC_BOOKING_BASE_URL;
  else process.env.PUBLIC_BOOKING_BASE_URL = saved.base;
  delete process.env.TRUST_PROXY;
});

describe('the shop switch', () => {
  it('is off until the location switches it on; then it lists the active products', async () => {
    const closed = PublicShop.parse((await guest().get()).body);
    expect(closed).toMatchObject({ open: false, simulated: true, products: [] });
    const refused = await guest().post('/orders', orderBody());
    expect(refused.status).toBe(409);
    expect(err(refused).code).toBe('GIFT_CARD_SHOP_CLOSED');

    const settings = await switchShop(r, true);
    expect(settings).toMatchObject({
      enabled: true,
      version: 1,
      available: true,
      provider: 'simulated',
      simulated: true,
    });
    expect(settings.shopUrl).toBe(`${PUBLIC_BASE_URL}/shop/pub-${KEY}`);
    const shop = PublicShop.parse((await guest().get()).body);
    expect(shop.open).toBe(true);
    expect(shop.products.map((p) => p.id)).toEqual(expect.arrayContaining([card.id, pkg.id, silent.id]));
    expect(shop.withdrawalDays).toBe(14);
  });

  it('a stale version is refused; the switch is audited', async () => {
    const stale = await r.admin.send(
      'put',
      r.path('/gift-card-shop'),
      { enabled: false, version: 0 },
      { headers: idempotency() },
    );
    expect(stale.status).toBe(409);
    expect(err(stale).code).toBe('STALE_VERSION');
    const { rows } = await owner.query(
      `SELECT count(*)::int AS n FROM audit_event WHERE action = 'giftcardshop.update' AND organisation_id = $1`,
      [r.scope.organisationId],
    );
    expect(rows[0].n).toBe(1);
  });

  it('keeps the location’s own terms text: trimmed, left out = unchanged, empty = none, shown in the shop (DR-174 e)', async () => {
    const put = (body: object) => r.admin.send('put', r.path('/gift-card-shop'), body, { headers: idempotency() });
    const read = async () => GiftCardShopSettings.parse((await r.admin.send('get', r.path('/gift-card-shop'))).body);
    const start = await read();
    expect(start.termsExtra).toBeNull();

    const saved = await put({
      enabled: true,
      version: start.version,
      termsExtra: '  Niet inwisselbaar voor contant geld.\n',
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(GiftCardShopSettings.parse(saved.body)).toMatchObject({
      enabled: true,
      version: start.version + 1,
      termsExtra: 'Niet inwisselbaar voor contant geld.',
    });
    expect(PublicShop.parse((await guest().get()).body).termsExtra).toBe('Niet inwisselbaar voor contant geld.');

    // The switch alone leaves the text as it is.
    const switched = await put({ enabled: true, version: start.version + 1 });
    expect(GiftCardShopSettings.parse(switched.body).termsExtra).toBe('Niet inwisselbaar voor contant geld.');
    const { rows } = await owner.query(
      `SELECT before_json, after_json FROM audit_event WHERE action = 'giftcardshop.update' AND organisation_id = $1
       ORDER BY occurred_at DESC, id DESC LIMIT 1`,
      [r.scope.organisationId],
    );
    expect(rows[0].after_json).toMatchObject({ termsExtra: 'Niet inwisselbaar voor contant geld.' });

    const tooLong = await put({ enabled: true, version: start.version + 2, termsExtra: 'x'.repeat(2001) });
    expect(tooLong.status).toBe(422);
    const cleared = await put({ enabled: true, version: start.version + 2, termsExtra: '   ' });
    expect(GiftCardShopSettings.parse(cleared.body).termsExtra).toBeNull();
    expect(PublicShop.parse((await guest().get()).body).termsExtra).toBeNull();

    // Without giftcard.manage the text cannot be changed.
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, 'host');
    const host = await signIn(app, user.email);
    const refused = await host.send(
      'put',
      r.path('/gift-card-shop'),
      { enabled: true, version: start.version + 3, termsExtra: 'Mijn tekst' },
      { headers: idempotency() },
    );
    expect(refused.status).toBe(403);
  });
});

describe('the server computes the amount', () => {
  it('refuses an amount not on offer, a price from the browser and a package with another amount', async () => {
    const notOffered = await guest().post('/orders', orderBody({ amountCents: 999 }));
    expect(notOffered.status).toBe(422);
    expect(err(notOffered).code).toBe('GIFT_CARD_AMOUNT_NOT_OFFERED');
    const priced = await guest().post('/orders', orderBody({ priceCents: 1 }));
    expect(priced.status).toBe(422);
    const pack = await guest().post('/orders', orderBody({ productId: pkg.id, amountCents: 100 }));
    expect(pack.status).toBe(422);
    expect(err(pack).code).toBe('GIFT_CARD_AMOUNT_NOT_OFFERED');
    const terms = await guest().post('/orders', orderBody({ termsAccepted: false }));
    expect(terms.status).toBe(422);
    const message = await guest().post('/orders', orderBody({ productId: silent.id }));
    expect(message.status).toBe(422);
    expect(err(message).code).toBe('GIFT_CARD_MESSAGE_OFF');
  });

  it('a package costs its price, whatever the browser leaves out', async () => {
    const { checkout } = await order({ productId: pkg.id, amountCents: undefined, message: null });
    expect((await orderRow(checkout.orderToken)).amount_cents).toBe(17900);
  });
});

describe('order → paid → one card', () => {
  it('issues the card once, labelled online, with its issue entry and the voucher e-mail', async () => {
    const { checkout, email } = await order();
    expect(checkout.status).toBe('open');
    expect(checkout.redirectUrl).toBe(`${PUBLIC_BASE_URL}/shop/pub-${KEY}/order/${checkout.orderToken}?simulated=1`);
    const waiting = PublicGiftCardOrder.parse((await guest().get(`/orders/${checkout.orderToken}`)).body);
    expect(waiting).toMatchObject({ status: 'open', amountCents: 2500, simulated: true });
    expect(waiting.emailMasked).not.toContain(email);

    expect((await simulate(checkout.orderToken, 'paid')).status).toBe('issued');
    const row = await orderRow(checkout.orderToken);
    expect(row.status).toBe('issued');
    const issued = await detail(row.gift_card_id!);
    expect(issued).toMatchObject({ paymentMethod: 'online', initialCents: 2500, balanceCents: 2500 });
    expect(issued.entries.map((e) => e.kind)).toEqual(['issue']);
    await eventually(() => expect(worker.transport.to(email)).toHaveLength(1));

    // Repeats: polls, another simulation, nothing changes.
    for (let i = 0; i < 3; i += 1) {
      expect(PublicGiftCardOrder.parse((await guest().get(`/orders/${checkout.orderToken}`)).body).status).toBe(
        'issued',
      );
    }
    expect((await simulate(checkout.orderToken, 'paid')).status).toBe('issued');
    const cards = await owner.query(`SELECT count(*)::int AS n FROM gift_card WHERE buyer_email = $1`, [email]);
    expect(cards.rows[0].n).toBe(1);
    const sells = await owner.query(
      `SELECT count(*)::int AS n, min(actor_type) AS actor FROM audit_event WHERE action = 'giftcard.sell' AND entity_id = $1`,
      [row.gift_card_id],
    );
    expect(sells.rows[0]).toEqual({ n: 1, actor: 'system' });
    // The return page never carries the code.
    expect(JSON.stringify((await guest().get(`/orders/${checkout.orderToken}`)).body)).not.toMatch(
      /[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}/,
    );
  });

  it('a repeated order request with the same key answers the same order and token', async () => {
    const key = idempotency();
    const body = orderBody();
    const first = await guest().post('/orders', body, key);
    const again = await guest().post('/orders', body, key);
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect(GiftCardCheckout.parse(again.body)).toEqual(GiftCardCheckout.parse(first.body));
    const { rows } = await owner.query(`SELECT count(*)::int AS n FROM gift_card_order WHERE buyer_email = $1`, [
      body.buyerEmail,
    ]);
    expect(rows[0].n).toBe(1);
  });

  it('a cancelled order issues nothing and stays cancelled', async () => {
    const { checkout } = await order();
    expect((await simulate(checkout.orderToken, 'cancelled')).status).toBe('cancelled');
    const row = await orderRow(checkout.orderToken);
    expect(row).toMatchObject({ status: 'cancelled', gift_card_id: null });
  });

  it('an unpaid order expires after its hour (and the grace period)', async () => {
    const { checkout } = await order();
    clock.advance(80 * 60_000);
    expect(PublicGiftCardOrder.parse((await guest().get(`/orders/${checkout.orderToken}`)).body).status).toBe(
      'expired',
    );
  });
});

describe('the exchange call is only a hint', () => {
  it('a forged call for an unknown order changes nothing and is answered like any other', async () => {
    const before = await owner.query(`SELECT count(*)::int AS n FROM gift_card`);
    for (const body of [{ object: { id: 'ord_forged' } }, { order_id: '99999999X' }, {}, { id: "x' OR 1=1" }]) {
      const res = await request(app.getHttpServer())
        .post('/public/payments/paynl/exchange')
        .set('X-Forwarded-For', guestIp())
        .send(body);
      expect(res.status).toBe(200);
      expect(res.text).toBe('TRUE|received');
    }
    const after = await owner.query(`SELECT count(*)::int AS n FROM gift_card`);
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it('with the simulated provider a PAY. call for a real order is ignored (the provider is asked, not the call)', async () => {
    const { checkout } = await order();
    const { rows } = await owner.query(
      `SELECT provider_order_id FROM gift_card_order WHERE return_token_hash = sha256($1::bytea)`,
      [Buffer.from(checkout.orderToken, 'utf8')],
    );
    for (let i = 0; i < 2; i += 1) {
      const res = await request(app.getHttpServer())
        .post('/public/payments/paynl/exchange')
        .set('X-Forwarded-For', guestIp())
        .send({ object: { id: rows[0].provider_order_id, status: { code: 100, action: 'PAID' } } });
      expect(res.text).toBe('TRUE|received');
    }
    expect((await orderRow(checkout.orderToken)).status).toBe('open');
  });
});

describe('tenant isolation', () => {
  it('an order token on another restaurant’s slug is 404; its staff cannot refund the card', async () => {
    const { checkout } = await order();
    expect((await guest(OTHER).get(`/orders/${checkout.orderToken}`)).status).toBe(404);
    expect((await guest(OTHER).post(`/orders/${checkout.orderToken}/simulate`, { outcome: 'paid' })).status).toBe(404);
    await simulate(checkout.orderToken, 'paid');
    const row = await orderRow(checkout.orderToken);
    const card = await detail(row.gift_card_id!);
    const foreign = await other.admin.send(
      'post',
      `/orgs/${other.scope.organisationId}/locations/${other.scope.locationId}/gift-cards/${card.id}/refund`,
      { reason: 'Herroeping', version: card.version },
      { headers: idempotency() },
    );
    expect(foreign.status).toBe(404);
    // The other restaurant's shop is off: it shows nothing.
    expect(PublicShop.parse((await guest(OTHER).get()).body)).toMatchObject({ open: false, products: [] });
  });

  it('an unknown or malformed token is 404', async () => {
    expect((await guest().get(`/orders/${'a'.repeat(43)}`)).status).toBe(404);
    expect((await guest().get('/orders/short')).status).toBe(404);
  });
});

describe('the refund (giftcard.adjust)', () => {
  async function paidCard() {
    const { checkout } = await order();
    await simulate(checkout.orderToken, 'paid');
    const row = await orderRow(checkout.orderToken);
    return { token: checkout.orderToken, card: await detail(row.gift_card_id!) };
  }
  const refund = (card: { id: string; version: number }) =>
    r.admin.send(
      'post',
      r.path(`/gift-cards/${card.id}/refund`),
      { reason: 'Herroeping', version: card.version },
      {
        headers: idempotency(),
      },
    );

  it('refunds an unused card: cancelled, the order refunded, the page shows cancelled', async () => {
    const { token, card } = await paidCard();
    const res = await refund(card);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const refunded = GiftCardDetail.parse(res.body);
    expect(refunded).toMatchObject({ status: 'cancelled', balanceCents: 0 });
    expect(refunded.entries.map((e) => e.kind)).toEqual(['issue', 'cancel']);
    expect((await orderRow(token)).status).toBe('refunded');
    expect(PublicGiftCardOrder.parse((await guest().get(`/orders/${token}`)).body).status).toBe('cancelled');
    const again = await refund(refunded);
    expect(again.status).toBe(409);
    expect(err(again).code).toBe('GIFT_CARD_NOT_ACTIVE');
  });

  it('refuses a used card, a stale version, a card sold at the counter, and after 14 days', async () => {
    const used = await paidCard();
    const redeemed = await r.admin.send(
      'post',
      r.path(`/gift-cards/${used.card.id}/redemptions`),
      { amountCents: 500, version: used.card.version },
      { headers: idempotency() },
    );
    expect(redeemed.status).toBe(200);
    const usedRes = await refund(GiftCardDetail.parse(redeemed.body));
    expect(err(usedRes).code).toBe('GIFT_CARD_REFUND_USED');

    const fresh = await paidCard();
    const stale = await refund({ id: fresh.card.id, version: fresh.card.version + 1 });
    expect(err(stale).code).toBe('STALE_VERSION');

    const sold = await r.admin.send(
      'post',
      r.path('/gift-cards'),
      { productId: card.id, amountCents: 2500, buyerName: 'Balie', paymentMethod: 'till' },
      { headers: idempotency() },
    );
    expect(sold.status).toBe(201);
    const counter = GiftCardDetail.parse(sold.body.card);
    expect(err(await refund(counter)).code).toBe('GIFT_CARD_NOT_ONLINE');

    // 15 days in three steps of 5, with a request in between: a staff session
    // expires after 7 idle days, and the later tests keep using this one.
    for (let step = 0; step < 3; step++) {
      clock.advance(5 * 24 * 60 * 60_000);
      expect((await r.admin.send('get', r.path('/gift-card-shop'))).status).toBe(200);
    }
    const late = await refund(fresh.card);
    expect(err(late).code).toBe('GIFT_CARD_REFUND_PERIOD_OVER');
  });
});

describe('a PAY. sales location per restaurant (Guestit Admin only; DR-171 j)', () => {
  const settingsPath = () => `/admin/locations/${r.scope.locationId}/payment-settings`;
  async function platformAdmin(stepUp = true) {
    const user = await createStaff(app);
    await grantPlatform(owner, user.id, 'platform_admin', { grantedAt: new Date(clock.now().getTime() - 60_000) });
    return signIn(app, user.email, { stepUp });
  }

  it('the restaurant cannot reach the console route nor send the code with its switch', async () => {
    expect((await r.admin.send('get', settingsPath())).status).toBe(404);
    const current = GiftCardShopSettings.parse((await r.admin.send('get', r.path('/gift-card-shop'))).body);
    const sneaky = await r.admin.send(
      'put',
      r.path('/gift-card-shop'),
      { enabled: current.enabled, version: current.version, paynlServiceId: 'SL-2750-4193' },
      { headers: idempotency() },
    );
    expect(sneaky.status).toBe(422);
  });

  it('a Guestit support role without trial.convert is refused; the write needs step-up', async () => {
    const support = await createStaff(app);
    await grantPlatform(owner, support.id, 'support', { grantedAt: new Date(clock.now().getTime() - 60_000) });
    const supportBrowser = await signIn(app, support.email, { stepUp: true });
    expect((await supportBrowser.send('get', settingsPath())).status).toBe(403);
    const noStepUp = await platformAdmin(false);
    const res = await noStepUp.send(
      'put',
      settingsPath(),
      { paynlServiceId: 'SL-2750-4193', version: 0 },
      { headers: idempotency() },
    );
    expect(res.status).toBe(403);
    expect(err(res).code).toBe('STEP_UP_REQUIRED');
  });

  it('a platform admin sets it, version-checked and audited; the Webshop card shows it read-only', async () => {
    const admin = await platformAdmin();
    const before = LocationPaymentSettings.parse((await admin.send('get', settingsPath())).body);
    expect(before).toMatchObject({ locationId: r.scope.locationId, provider: 'simulated', paynlServiceId: null });
    const bad = await admin.send(
      'put',
      settingsPath(),
      { paynlServiceId: 'SL-123-4567', version: before.version },
      { headers: idempotency() },
    );
    expect(bad.status).toBe(422);
    const stale = await admin.send(
      'put',
      settingsPath(),
      { paynlServiceId: 'SL-2750-4193', version: before.version + 5 },
      { headers: idempotency() },
    );
    expect(err(stale).code).toBe('STALE_VERSION');
    const saved = await admin.send(
      'put',
      settingsPath(),
      { paynlServiceId: 'SL-2750-4193', version: before.version },
      { headers: idempotency() },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(LocationPaymentSettings.parse(saved.body)).toMatchObject({
      paynlServiceId: 'SL-2750-4193',
      version: before.version + 1,
    });
    const audit = await owner.query<{ before_json: unknown; after_json: unknown }>(
      `SELECT before_json, after_json FROM audit_event WHERE action = 'giftcardshop.paynl_service_id'
       AND organisation_id = $1 ORDER BY occurred_at DESC LIMIT 1`,
      [r.scope.organisationId],
    );
    expect(audit.rows[0]).toMatchObject({
      before_json: { paynlServiceId: null },
      after_json: { paynlServiceId: 'SL-2750-4193' },
    });
    const card = GiftCardShopSettings.parse((await r.admin.send('get', r.path('/gift-card-shop'))).body);
    expect(card).toMatchObject({ paynlServiceId: 'SL-2750-4193', paynlUsesDefault: false, testMode: false });
    // The restaurant's own switch still works with the new version and leaves the code alone.
    const switched = await r.admin.send(
      'put',
      r.path('/gift-card-shop'),
      { enabled: card.enabled, version: card.version },
      { headers: idempotency() },
    );
    expect(GiftCardShopSettings.parse(switched.body).paynlServiceId).toBe('SL-2750-4193');
    // Cleared again: back to the platform default.
    const latest = LocationPaymentSettings.parse((await admin.send('get', settingsPath())).body);
    const cleared = await admin.send(
      'put',
      settingsPath(),
      { paynlServiceId: null, version: latest.version },
      { headers: idempotency() },
    );
    expect(LocationPaymentSettings.parse(cleared.body).paynlServiceId).toBeNull();
  });

  it('an unknown location is 404', async () => {
    const admin = await platformAdmin();
    expect(
      (await admin.send('get', '/admin/locations/0190a0a0-0000-7000-8000-000000000099/payment-settings')).status,
    ).toBe(404);
    expect((await admin.send('get', '/admin/locations/not-a-uuid/payment-settings')).status).toBe(404);
  });
});

describe('without a payment provider', () => {
  it('the shop shows nothing even when switched on', async () => {
    delete process.env.PAYMENTS_PROVIDER;
    const plain = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
    try {
      const res = await request(plain.getHttpServer()).get(`/public/shop/pub-${KEY}`).set('X-Forwarded-For', guestIp());
      expect(PublicShop.parse(res.body)).toMatchObject({ open: false, simulated: false, products: [] });
      const sim = await request(plain.getHttpServer())
        .post(`/public/shop/pub-${KEY}/orders/${'a'.repeat(43)}/simulate`)
        .set('X-Forwarded-For', guestIp())
        .set(idempotency())
        .send({ outcome: 'paid' });
      expect(sim.status).toBe(404);
    } finally {
      await plain.close();
      process.env.PAYMENTS_PROVIDER = 'simulated';
    }
  });
});

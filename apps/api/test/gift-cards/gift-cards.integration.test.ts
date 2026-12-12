import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, GiftCardDetail, GiftCardList, GiftCardProduct, GiftCardProductList } from '@guestit/contracts';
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
  packageProduct,
  redeem,
  sell,
} from './gift-cards-setup';

// FEAT-025 P1 (register DR-164) against the real api and database:
//   - products: a gift card (fixed and free amounts) and a package, the
//     validity required, the kind fixed, archived instead of deleted;
//   - a sale paid at the till issues a card with an issue entry; the code is
//     answered once and found again only through the lookup;
//   - partial redemption of a gift card, whole redemption of a package (once);
//   - reversal the same day by the redeemer, later only with giftcard.adjust;
//   - extend and cancel by a manager; totals of the month and the balance owed;
//   - the ledger cannot be changed, not even by the migration role.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: GiftCardRestaurant;
let card: GiftCardProduct;
let pkg: GiftCardProduct;
const clock = new FakeClock(new Date('2026-12-10T11:00:00.000Z'));

const err = (res: { body: unknown }) => ErrorEnvelope.parse(res.body).error;
const reload = (id: string) => detail(r, id);

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await giftCardRestaurant(app, 'gc-int');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('products (FEAT-025 § 3.1)', () => {
  it('creates a gift card and a package; the validity is required and the shape is checked', async () => {
    card = await createProduct(r, giftCardProduct);
    expect(card).toMatchObject({ kind: 'gift_card', amountsCents: [2500, 5000, 10000], shared: false, active: true });
    pkg = await createProduct(r, packageProduct);
    expect(pkg).toMatchObject({ kind: 'package', priceCents: 17900, guests: 2, validityMonths: 6 });

    const { validityMonths: _, ...noValidity } = giftCardProduct;
    for (const body of [noValidity, { ...packageProduct, guests: null }, { ...giftCardProduct, priceCents: 100 }]) {
      const res = await r.admin.send('post', r.path('/gift-card-products'), body, { headers: idempotency() });
      expect(res.status, JSON.stringify(body)).toBe(422);
    }
    const list = GiftCardProductList.parse((await r.admin.send('get', r.path('/gift-card-products'))).body);
    expect(list.items.map((p) => p.name)).toEqual(['Cadeaubon', 'Chef’s table voor twee']);
  });

  it('changes a product with its version; the kind stays; archiving keeps it for sold cards', async () => {
    const extra = await createProduct(r, { ...giftCardProduct, name: 'Lunchbon' });
    const body = { ...giftCardProduct, name: 'Lunchbon 2027', active: true, version: extra.version };
    const changed = await r.admin.send('put', r.path(`/gift-card-products/${extra.id}`), body, {
      headers: idempotency(),
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(GiftCardProduct.parse(changed.body)).toMatchObject({ name: 'Lunchbon 2027', version: 2 });
    const stale = await r.admin.send('put', r.path(`/gift-card-products/${extra.id}`), body, {
      headers: idempotency(),
    });
    expect(stale.status).toBe(409);
    const kind = await r.admin.send(
      'put',
      r.path(`/gift-card-products/${extra.id}`),
      { ...packageProduct, active: true, version: 2 },
      { headers: idempotency() },
    );
    expect(err(kind).code).toBe('GIFT_CARD_KIND_FIXED');
    const archived = await r.admin.send(
      'post',
      r.path(`/gift-card-products/${extra.id}/archive`),
      { version: 2 },
      { headers: idempotency() },
    );
    expect(archived.status).toBe(200);
    const list = GiftCardProductList.parse((await r.admin.send('get', r.path('/gift-card-products'))).body);
    expect(list.items.map((p) => p.id)).not.toContain(extra.id);
    const { rows } = await owner.query(`SELECT archived_at FROM gift_card_product WHERE id = $1`, [extra.id]);
    expect(rows[0].archived_at).not.toBeNull();
  });
});

describe('selling (FEAT-025 § 3.3)', () => {
  it('issues a card with an issue entry; the expiry is the validity in the location calendar', async () => {
    const sold = await sell(r, card.id, { amountCents: 5000 });
    expect(sold.card).toMatchObject({
      kind: 'gift_card',
      status: 'active',
      initialCents: 5000,
      balanceCents: 5000,
      issuedOn: '2026-12-10',
      expiresOn: '2027-12-10',
      codeLast4: sold.code.slice(-4),
      paymentMethod: 'card',
    });
    expect(sold.card.entries).toMatchObject([{ kind: 'issue', amountCents: 5000, balanceAfterCents: 5000 }]);
    // A free amount within the range is offered; one outside it is not.
    expect((await sell(r, card.id, { amountCents: 1234 })).card.balanceCents).toBe(1234);
    for (const amountCents of [999, 25001]) {
      const res = await r.admin.send(
        'post',
        r.path('/gift-cards'),
        { productId: card.id, amountCents, buyerName: 'X', paymentMethod: 'cash' },
        { headers: idempotency() },
      );
      expect(err(res).code).toBe('GIFT_CARD_AMOUNT_NOT_OFFERED');
    }
  });

  it('answers the code once: a repeat of the same sale gives the same card without it', async () => {
    const key = idempotency();
    const body = { productId: card.id, amountCents: 2500, buyerName: 'Jan', paymentMethod: 'till' };
    const first = await r.admin.send('post', r.path('/gift-cards'), body, { headers: key });
    const again = await r.admin.send('post', r.path('/gift-cards'), body, { headers: key });
    expect(first.status).toBe(201);
    expect(first.body.code).toMatch(/^[A-Z2-9-]{19}$/);
    expect(again.body.card.id).toBe(first.body.card.id);
    expect(again.body.code).toBeNull();
    expect((await r.admin.send('get', r.path(`/gift-cards/${first.body.card.id}`))).body.code).toBeUndefined();
  });

  it('looks a card up by its code, typed in any form, and never by a wrong one', async () => {
    const sold = await sell(r, card.id, { amountCents: 10000 });
    const typed = sold.code.toLowerCase().replace(/-/g, ' ');
    const found = await r.admin.send('post', r.path('/gift-cards/lookup'), { code: typed }, { headers: idempotency() });
    expect(found.status, JSON.stringify(found.body)).toBe(200);
    expect(GiftCardDetail.parse(found.body).id).toBe(sold.card.id);
    const wrong = `${sold.code.slice(0, -1)}${sold.code.endsWith('A') ? 'B' : 'A'}`;
    const miss = await r.admin.send('post', r.path('/gift-cards/lookup'), { code: wrong }, { headers: idempotency() });
    expect(miss.status).toBe(404);
  });
});

describe('redeeming (FEAT-025 § 3.4)', () => {
  it('takes amounts off a gift card until it is used up, never below zero', async () => {
    const sold = await sell(r, card.id, { amountCents: 5000 });
    const first = await redeem(r, sold.card, 3000);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const after = GiftCardDetail.parse(first.body);
    expect(after).toMatchObject({ balanceCents: 2000, status: 'active' });
    const tooMuch = await redeem(r, after, 2001);
    expect(err(tooMuch).code).toBe('GIFT_CARD_BALANCE_TOO_LOW');
    expect((await redeem(r, sold.card, 100)).status).toBe(409); // stale version
    const rest = GiftCardDetail.parse((await redeem(r, after, 2000)).body);
    expect(rest).toMatchObject({ balanceCents: 0, status: 'used' });
    expect(err(await redeem(r, rest, 1)).code).toBe('GIFT_CARD_NOT_ACTIVE');
  });

  it('uses a package whole, once', async () => {
    const sold = await sell(r, pkg.id);
    expect(sold.card).toMatchObject({
      kind: 'package',
      initialCents: 17900,
      packageGuests: 2,
      expiresOn: '2027-06-10',
    });
    const part = await redeem(r, sold.card, 5000);
    expect(part.status).toBe(422);
    const used = GiftCardDetail.parse((await redeem(r, sold.card, undefined)).body);
    expect(used).toMatchObject({ balanceCents: 0, status: 'used' });
    expect(err(await redeem(r, used, undefined)).code).toBe('GIFT_CARD_NOT_ACTIVE');
  });

  it('a host undoes a redemption the same day; the next day it needs giftcard.adjust', async () => {
    const host = await r.staff('host');
    const sold = await sell(r, card.id, { amountCents: 5000 });
    const redeemed = GiftCardDetail.parse((await redeem(r, sold.card, 2000, host)).body);
    const entry = redeemed.entries.find((e) => e.kind === 'redeem')!;
    const undo = await host.send(
      'post',
      r.path(`/gift-cards/${sold.card.id}/reversals`),
      { entryId: entry.id, reason: 'Verkeerd bedrag', version: redeemed.version },
      { headers: idempotency() },
    );
    expect(undo.status, JSON.stringify(undo.body)).toBe(200);
    const back = GiftCardDetail.parse(undo.body);
    expect(back.balanceCents).toBe(5000);
    expect(back.entries.find((e) => e.id === entry.id)?.reversedByEntryId).not.toBeNull();
    // Twice is refused.
    const twice = await host.send(
      'post',
      r.path(`/gift-cards/${sold.card.id}/reversals`),
      { entryId: entry.id, reason: 'Nog eens', version: back.version },
      { headers: idempotency() },
    );
    expect(err(twice).code).toBe('GIFT_CARD_ENTRY_NOT_REVERSIBLE');

    const again = GiftCardDetail.parse((await redeem(r, back, 1000, host)).body);
    const later = again.entries.filter((e) => e.kind === 'redeem').at(-1)!;
    clock.advance(24 * 3600_000);
    try {
      const body = { entryId: later.id, reason: 'Correctie', version: again.version };
      const byHost = await host.send('post', r.path(`/gift-cards/${sold.card.id}/reversals`), body, {
        headers: idempotency(),
      });
      expect(byHost.status).toBe(403);
      const byManager = await r.admin.send('post', r.path(`/gift-cards/${sold.card.id}/reversals`), body, {
        headers: idempotency(),
      });
      expect(byManager.status, JSON.stringify(byManager.body)).toBe(200);
    } finally {
      clock.advance(-24 * 3600_000);
    }
  });
});

describe('extend, cancel and totals (FEAT-025 § 3.5)', () => {
  it('a manager extends a card to a later date and cancels another; both are audited', async () => {
    const sold = await sell(r, card.id, { amountCents: 2500 });
    const earlier = await r.admin.send(
      'post',
      r.path(`/gift-cards/${sold.card.id}/extend`),
      { expiresOn: '2027-01-01', version: sold.card.version },
      { headers: idempotency() },
    );
    expect(earlier.status).toBe(422);
    const extended = await r.admin.send(
      'post',
      r.path(`/gift-cards/${sold.card.id}/extend`),
      { expiresOn: '2028-06-30', reason: 'Gesloten wegens verbouwing', version: sold.card.version },
      { headers: idempotency() },
    );
    expect(extended.status, JSON.stringify(extended.body)).toBe(200);
    const card2 = GiftCardDetail.parse(extended.body);
    expect(card2.expiresOn).toBe('2028-06-30');
    const cancelled = await r.admin.send(
      'post',
      r.path(`/gift-cards/${sold.card.id}/cancel`),
      { reason: 'Terugbetaald aan de kassa', version: card2.version },
      { headers: idempotency() },
    );
    expect(GiftCardDetail.parse(cancelled.body)).toMatchObject({ status: 'cancelled', balanceCents: 0 });
    expect((await reload(sold.card.id)).entries.map((e) => e.kind)).toEqual(['issue', 'extend', 'cancel']);
    const { rows } = await owner.query(`SELECT action FROM audit_event WHERE entity_id = $1 ORDER BY occurred_at`, [
      sold.card.id,
    ]);
    expect(rows.map((row) => row.action)).toEqual(['gift_card.sell', 'gift_card.extend', 'gift_card.cancel']);
  });

  it('lists newest first with search on the last four, and totals that add up', async () => {
    const sold = await sell(r, card.id, { amountCents: 2500 });
    const list = GiftCardList.parse((await r.admin.send('get', r.path(`/gift-cards?q=${sold.card.codeLast4}`))).body);
    expect(list.items.map((c) => c.id)).toContain(sold.card.id);
    const all = GiftCardList.parse((await r.admin.send('get', r.path('/gift-cards'))).body);
    expect(all.items[0]!.id).toBe(sold.card.id);
    const { rows } = await owner.query(
      `SELECT
         coalesce(sum(amount_cents) FILTER (WHERE kind = 'issue'), 0)::int AS sold,
         coalesce(-sum(amount_cents) FILTER (WHERE kind IN ('redeem', 'reverse')), 0)::int AS redeemed
       FROM gift_card_entry WHERE location_id = $1 AND business_date >= '2026-12-01'`,
      [r.scope.locationId],
    );
    expect(all.totals).toMatchObject({
      currency: 'EUR',
      soldMonthCents: rows[0].sold,
      redeemedMonthCents: rows[0].redeemed,
    });
    const open = await owner.query(
      `SELECT coalesce(sum((SELECT balance_after_cents FROM gift_card_entry e WHERE e.gift_card_id = c.id
                            ORDER BY seq DESC LIMIT 1)), 0)::int AS open
       FROM gift_card c WHERE c.location_id = $1 AND c.status = 'active'`,
      [r.scope.locationId],
    );
    expect(all.totals.outstandingCents).toBe(open.rows[0].open);
  });
});

describe('the ledger is append-only (FEAT-025 § 3.2)', () => {
  it('refuses an update or delete of an entry, even for the migration role', async () => {
    const sold = await sell(r, card.id, { amountCents: 2500 });
    const entryId = sold.card.entries[0]!.id;
    await expect(
      owner.query(`UPDATE gift_card_entry SET amount_cents = 99999 WHERE id = $1`, [entryId]),
    ).rejects.toThrow(/append-only/);
    await expect(owner.query(`DELETE FROM gift_card_entry WHERE id = $1`, [entryId])).rejects.toThrow(/append-only/);
    await expect(
      owner.query(
        `INSERT INTO gift_card_entry (organisation_id, location_id, gift_card_id, seq, kind, amount_cents,
                     balance_after_cents, business_date, occurred_at)
                   VALUES ($1, $2, $3, 2, 'redeem', -9999, -7499, '2026-12-10', now())`,
        [r.scope.organisationId, r.scope.locationId, sold.card.id],
      ),
    ).rejects.toThrow(/balance_check/);
  });
});

describe('shared products made by HQ (FEAT-025 § 3.1; DR-171 d)', () => {
  const hq = (suffix = '', orgId = r.scope.organisationId) => `/orgs/${orgId}/gift-card-products${suffix}`;
  let sharedCard: GiftCardProduct;
  let sharedPkg: GiftCardProduct;

  it('HQ makes a shared gift card and package; HQ sees only the shared ones, a location sees them first', async () => {
    const made = await r.admin.send(
      'post',
      hq(),
      { ...giftCardProduct, name: 'Bon voor alle zaken' },
      {
        headers: idempotency(),
      },
    );
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    sharedCard = GiftCardProduct.parse(made.body);
    expect(sharedCard).toMatchObject({ shared: true, currency: 'EUR', reservationTypeId: null, version: 1 });
    const pkgRes = await r.admin.send(
      'post',
      hq(),
      { ...packageProduct, name: 'Proeverij overal' },
      {
        headers: idempotency(),
      },
    );
    expect(pkgRes.status, JSON.stringify(pkgRes.body)).toBe(201);
    sharedPkg = GiftCardProduct.parse(pkgRes.body);

    const hqList = GiftCardProductList.parse((await r.admin.send('get', hq())).body);
    expect(hqList.items.map((p) => p.id)).toEqual([sharedCard.id, sharedPkg.id]);
    expect(hqList.items.every((p) => p.shared)).toBe(true);

    const here = GiftCardProductList.parse((await r.admin.send('get', r.path('/gift-card-products'))).body);
    expect(here.items.slice(0, 2).map((p) => p.id)).toEqual([sharedCard.id, sharedPkg.id]);
    expect(here.items.slice(2).every((p) => !p.shared)).toBe(true);

    const { rows } = await owner.query(`SELECT location_id FROM gift_card_product WHERE id = $1`, [sharedCard.id]);
    expect(rows[0].location_id).toBeNull();
    const audit = await owner.query(`SELECT action, location_id FROM audit_event WHERE entity_id = $1`, [
      sharedCard.id,
    ]);
    expect(audit.rows).toEqual([{ action: 'gift_card_product.create', location_id: null }]);
  });

  it('HQ changes a shared product with its version and archives it; it leaves every list', async () => {
    const body = { ...giftCardProduct, name: 'Bon voor alle zaken 2027', active: true, version: sharedCard.version };
    const changed = await r.admin.send('put', hq(`/${sharedCard.id}`), body, { headers: idempotency() });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    sharedCard = GiftCardProduct.parse(changed.body);
    expect(sharedCard).toMatchObject({ name: 'Bon voor alle zaken 2027', version: 2, shared: true });
    const stale = await r.admin.send(
      'put',
      hq(`/${sharedCard.id}`),
      { ...body, version: 1 },
      { headers: idempotency() },
    );
    expect(stale.status).toBe(409);
    expect(err(stale).code).toBe('STALE_VERSION');

    const extra = GiftCardProduct.parse(
      (await r.admin.send('post', hq(), { ...giftCardProduct, name: 'Tijdelijk' }, { headers: idempotency() })).body,
    );
    const archived = await r.admin.send(
      'post',
      hq(`/${extra.id}/archive`),
      { version: extra.version },
      {
        headers: idempotency(),
      },
    );
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    for (const path of [hq(), r.path('/gift-card-products')]) {
      const list = GiftCardProductList.parse((await r.admin.send('get', path)).body);
      expect(
        list.items.map((p) => p.id),
        path,
      ).not.toContain(extra.id);
    }
    const audit = await owner.query(`SELECT action FROM audit_event WHERE entity_id = $1 ORDER BY occurred_at`, [
      sharedCard.id,
    ]);
    expect(audit.rows.map((row) => row.action)).toEqual(['gift_card_product.create', 'gift_card_product.update']);
  });

  it('a location cannot change a shared product, and HQ cannot reach a location’s own product', async () => {
    const body = { ...giftCardProduct, name: 'Gekaapt', active: true, version: sharedCard.version };
    const put = await r.admin.send('put', r.path(`/gift-card-products/${sharedCard.id}`), body, {
      headers: idempotency(),
    });
    expect(put.status).toBe(404);
    const archive = await r.admin.send(
      'post',
      r.path(`/gift-card-products/${sharedCard.id}/archive`),
      { version: sharedCard.version },
      { headers: idempotency() },
    );
    expect(archive.status).toBe(404);
    // A product of one location is not a shared one.
    const own = await r.admin.send(
      'put',
      hq(`/${card.id}`),
      { ...giftCardProduct, active: true, version: card.version },
      {
        headers: idempotency(),
      },
    );
    expect(own.status).toBe(404);
    // A manager of one location holds giftcard.manage there, not for the organisation.
    const manager = await r.staff('location_manager');
    expect((await manager.send('get', hq())).status).toBe(403);
    const made = await manager.send('post', hq(), giftCardProduct, { headers: idempotency() });
    expect(made.status).toBe(403);
    const { rows } = await owner.query(`SELECT name, version FROM gift_card_product WHERE id = $1`, [sharedCard.id]);
    expect(rows[0]).toEqual({ name: 'Bon voor alle zaken 2027', version: 2 });
  });

  it('a shared package cannot carry a reservation type (types belong to one location)', async () => {
    const type = '0192f0a0-0000-7000-8000-00000000000a';
    const made = await r.admin.send(
      'post',
      hq(),
      { ...packageProduct, reservationTypeId: type },
      {
        headers: idempotency(),
      },
    );
    expect(made.status).toBe(422);
    expect(err(made)).toMatchObject({
      code: 'GIFT_CARD_SHARED_NO_TYPE',
      details: [{ field: 'reservationTypeId', code: 'GIFT_CARD_SHARED_NO_TYPE' }],
    });
    const changed = await r.admin.send(
      'put',
      hq(`/${sharedPkg.id}`),
      { ...packageProduct, active: true, reservationTypeId: type, version: sharedPkg.version },
      { headers: idempotency() },
    );
    expect(changed.status).toBe(422);
    expect(err(changed).code).toBe('GIFT_CARD_SHARED_NO_TYPE');
  });

  it('another organisation’s HQ gets 404 on every shared product route', async () => {
    const other = await giftCardRestaurant(app, 'gc-int-other');
    expect((await other.admin.send('get', hq())).status).toBe(404);
    const made = await other.admin.send('post', hq(), giftCardProduct, { headers: idempotency() });
    expect(made.status).toBe(404);
    const body = { ...giftCardProduct, active: true, version: sharedCard.version };
    expect((await other.admin.send('put', hq(`/${sharedCard.id}`), body, { headers: idempotency() })).status).toBe(404);
    // Its own organisation route does not reach our product either.
    const own = hq(`/${sharedCard.id}`, other.scope.organisationId);
    expect((await other.admin.send('put', own, body, { headers: idempotency() })).status).toBe(404);
    const archive = hq(`/${sharedCard.id}/archive`, other.scope.organisationId);
    expect((await other.admin.send('post', archive, { version: 2 }, { headers: idempotency() })).status).toBe(404);
    const theirs = GiftCardProductList.parse((await other.admin.send('get', other.path('/gift-card-products'))).body);
    expect(theirs.items.map((p) => p.id)).not.toContain(sharedCard.id);
  });

  it('the card list filters by kind and by product (DR-164 § 4); the totals stay those of the location', async () => {
    const sold = await sell(r, sharedPkg.id);
    expect(sold.card.shared).toBe(true);
    const all = GiftCardList.parse((await r.admin.send('get', r.path('/gift-cards'))).body);
    const byProduct = GiftCardList.parse(
      (await r.admin.send('get', r.path(`/gift-cards?productId=${sharedPkg.id}`))).body,
    );
    expect(byProduct.items.map((c) => c.id)).toEqual([sold.card.id]);
    expect(byProduct.totals).toEqual(all.totals);
    const packages = GiftCardList.parse((await r.admin.send('get', r.path('/gift-cards?kind=package'))).body);
    expect(packages.items.every((c) => c.kind === 'package')).toBe(true);
    expect(packages.items.map((c) => c.id)).toContain(sold.card.id);
    const giftCards = GiftCardList.parse((await r.admin.send('get', r.path('/gift-cards?kind=gift_card'))).body);
    expect(giftCards.items.map((c) => c.id)).not.toContain(sold.card.id);
    expect((await r.admin.send('get', r.path('/gift-cards?productId=nope'))).status).toBe(422);
  });
});

describe('a location’s own reservation type for a shared package (DR-174 h)', () => {
  const hq = (suffix = '') => `/orgs/${r.scope.organisationId}/gift-card-products${suffix}`;
  const link = (productId: string, locationId?: string) =>
    r.path(`/gift-card-products/${productId}/reservation-type`, locationId);
  let shared: GiftCardProduct;
  let typeId: string;

  async function type(name: string, active: boolean, locationId?: string): Promise<string> {
    const res = await r.admin.send(
      'post',
      r.path('/reservation-types', locationId),
      { name, colour: '#335577', active },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as string;
  }

  beforeAll(async () => {
    const made = await r.admin.send('post', hq(), { ...packageProduct, name: 'Proeverij' }, { headers: idempotency() });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    shared = GiftCardProduct.parse(made.body);
    typeId = await type('Chef’s menu', true);
  });

  it('HQ’s switch is off by default, only on a shared package, and is kept by an update that leaves it out', async () => {
    expect(shared.locationsMayLinkType).toBe(false);
    // A location’s own package cannot carry it; a gift card cannot either (the contract and the database).
    const own = await r.admin.send(
      'post',
      r.path('/gift-card-products'),
      { ...packageProduct, name: 'Eigen', locationsMayLinkType: true },
      { headers: idempotency() },
    );
    expect(own.status).toBe(422);
    expect(err(own).code).toBe('GIFT_CARD_TYPE_LINK_SHARED_ONLY');
    const card = await r.admin.send(
      'post',
      hq(),
      { ...giftCardProduct, name: 'Bon', locationsMayLinkType: true },
      { headers: idempotency() },
    );
    expect(card.status).toBe(422);
    await expect(
      owner.query(`UPDATE gift_card_product SET locations_may_link_type = true WHERE id = $1`, [pkg.id]),
    ).rejects.toMatchObject({ code: '23514', constraint: 'gift_card_product_link_type_check' });
    const on = await r.admin.send(
      'put',
      hq(`/${shared.id}`),
      { ...packageProduct, name: 'Proeverij', active: true, locationsMayLinkType: true, version: shared.version },
      { headers: idempotency() },
    );
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    shared = GiftCardProduct.parse(on.body);
    expect(shared.locationsMayLinkType).toBe(true);
    const kept = await r.admin.send(
      'put',
      hq(`/${shared.id}`),
      { ...packageProduct, name: 'Proeverij alle zaken', active: true, version: shared.version },
      { headers: idempotency() },
    );
    shared = GiftCardProduct.parse(kept.body);
    expect(shared).toMatchObject({ name: 'Proeverij alle zaken', locationsMayLinkType: true });
  });

  it('a location links one of its own active types, version-checked and audited', async () => {
    const before = await r.admin.send('get', link(shared.id));
    expect(before.status).toBe(200);
    expect(before.body).toEqual({ productId: shared.id, allowed: true, reservationTypeId: null, version: 0 });
    const saved = await r.admin.send(
      'put',
      link(shared.id),
      { reservationTypeId: typeId, version: 0 },
      { headers: idempotency() },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body).toEqual({ productId: shared.id, allowed: true, reservationTypeId: typeId, version: 1 });
    // The same version again is stale.
    const stale = await r.admin.send(
      'put',
      link(shared.id),
      { reservationTypeId: null, version: 0 },
      { headers: idempotency() },
    );
    expect(stale.status).toBe(409);
    expect(err(stale).code).toBe('STALE_VERSION');
    // The same Idempotency-Key answers the first result and writes nothing more.
    const key = idempotency();
    const first = await r.admin.send(
      'put',
      link(shared.id),
      { reservationTypeId: typeId, version: 1 },
      { headers: key },
    );
    const again = await r.admin.send(
      'put',
      link(shared.id),
      { reservationTypeId: typeId, version: 1 },
      { headers: key },
    );
    expect(first.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect(first.body.version).toBe(2);
    const { rows } = await owner.query(
      `SELECT location_id, before_json, after_json FROM audit_event
        WHERE action = 'gift_card_product.location_type' AND entity_id = $1 ORDER BY occurred_at, id`,
      [shared.id],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      location_id: r.scope.locationId,
      before_json: { reservationTypeId: null },
      after_json: { reservationTypeId: typeId, allowed: true },
    });
  });

  it('refuses another location’s type (422), an inactive one (422) and a product that is not a shared package (404)', async () => {
    const second = await r.secondLocation('link');
    const theirs = await type('Brunch', true, second);
    const current = (await r.admin.send('get', link(shared.id))).body.version as number;
    const elsewhere = await r.admin.send(
      'put',
      link(shared.id),
      { reservationTypeId: theirs, version: current },
      { headers: idempotency() },
    );
    expect(elsewhere.status).toBe(422);
    expect(err(elsewhere).details).toEqual([{ field: 'reservationTypeId', code: 'unknown' }]);
    const off = await type('Gesloten menu', false);
    const inactive = await r.admin.send(
      'put',
      link(shared.id),
      { reservationTypeId: off, version: current },
      { headers: idempotency() },
    );
    expect(inactive.status).toBe(422);
    expect(err(inactive).details).toEqual([{ field: 'reservationTypeId', code: 'inactive' }]);
    // The database holds the type to the row's own location as well (composite foreign key).
    await expect(
      owner.query(
        `INSERT INTO gift_card_product_location_type
           (organisation_id, product_id, location_id, reservation_type_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, now(), now())`,
        [r.scope.organisationId, shared.id, second, typeId],
      ),
    ).rejects.toMatchObject({ code: '23503', constraint: 'gift_card_product_location_type_type_fkey' });
    // A location’s own package, a shared gift card, an unknown id: 404.
    const sharedCard = GiftCardProduct.parse(
      (await r.admin.send('post', hq(), { ...giftCardProduct, name: 'Bon alle zaken' }, { headers: idempotency() }))
        .body,
    );
    for (const id of [pkg.id, card.id, sharedCard.id, '0192f0a0-0000-7000-8000-0000000000ee']) {
      expect((await r.admin.send('get', link(id))).status, id).toBe(404);
      const put = await r.admin.send(
        'put',
        link(id),
        { reservationTypeId: null, version: 0 },
        { headers: idempotency() },
      );
      expect(put.status, id).toBe(404);
    }
    // Each location keeps its own link.
    expect((await r.admin.send('get', link(shared.id, second))).body).toMatchObject({
      reservationTypeId: null,
      version: 0,
    });
  });

  it('only giftcard.manage at the location may link; another organisation gets 404', async () => {
    const floor = await r.staff('floor_staff');
    expect((await floor.send('get', link(shared.id))).status).toBe(403);
    const put = await floor.send(
      'put',
      link(shared.id),
      { reservationTypeId: null, version: 2 },
      {
        headers: idempotency(),
      },
    );
    expect(put.status).toBe(403);
    const manager = await r.staff('location_manager');
    expect((await manager.send('get', link(shared.id))).status).toBe(200);
    const other = await giftCardRestaurant(app, 'gc-int-link');
    expect(
      (await other.admin.send('get', other.path(`/gift-card-products/${shared.id}/reservation-type`))).status,
    ).toBe(404);
    const foreign = await other.admin.send(
      'put',
      other.path(`/gift-card-products/${shared.id}/reservation-type`),
      { reservationTypeId: null, version: 0 },
      { headers: idempotency() },
    );
    expect(foreign.status).toBe(404);
  });

  it('HQ switching it off keeps the link but refuses a new type (409); clearing is still allowed', async () => {
    const off = await r.admin.send(
      'put',
      hq(`/${shared.id}`),
      { ...packageProduct, name: shared.name, active: true, locationsMayLinkType: false, version: shared.version },
      { headers: idempotency() },
    );
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    shared = GiftCardProduct.parse(off.body);
    const kept = await r.admin.send('get', link(shared.id));
    expect(kept.body).toMatchObject({ allowed: false, reservationTypeId: typeId });
    const refused = await r.admin.send(
      'put',
      link(shared.id),
      { reservationTypeId: typeId, version: kept.body.version },
      { headers: idempotency() },
    );
    expect(refused.status).toBe(409);
    expect(err(refused).code).toBe('GIFT_CARD_TYPE_LINK_NOT_ALLOWED');
    const cleared = await r.admin.send(
      'put',
      link(shared.id),
      { reservationTypeId: null, version: kept.body.version },
      { headers: idempotency() },
    );
    expect(cleared.status).toBe(200);
    expect(cleared.body).toMatchObject({ allowed: false, reservationTypeId: null });
  });

  it('the application cannot delete a link', async () => {
    const app_ = new Client({ connectionString: tdb.appUrl });
    await app_.connect();
    try {
      await expect(app_.query(`DELETE FROM gift_card_product_location_type`)).rejects.toMatchObject({ code: '42501' });
    } finally {
      await app_.end();
    }
  });
});

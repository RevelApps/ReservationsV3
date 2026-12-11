import type { INestApplication } from '@nestjs/common';
import { normaliseGiftCardCode } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GiftCardCodes } from '../../src/modules/gift-cards/gift-card-codes';
import { idempotency } from '../support/authz';
import { startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  createProduct,
  giftCardProduct,
  type GiftCardRestaurant,
  giftCardRestaurant,
  redeem,
  sell,
} from './gift-cards-setup';

// FEAT-025 acceptance 6 and § 5:
//   - the code never appears in a log line, an audit entry, a stored
//     idempotency answer or any column in clear, and never in a URL;
//   - the audit of a sale holds no e-mail address and no names;
//   - each role can do what AUTHORIZATION-MATRIX.md says, and no more.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: GiftCardRestaurant;
const logs: string[] = [];

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, logs });
  r = await giftCardRestaurant(app, 'gc-sec');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the code is a bearer secret (FEAT-025 AC-6)', () => {
  it('appears nowhere after the sale: not in logs, audit, stored answers or any text column', async () => {
    const product = await createProduct(r, giftCardProduct);
    const sold = await sell(r, product.id, { amountCents: 5000 });
    const plain = normaliseGiftCardCode(sold.code);
    await r.admin.send('post', r.path('/gift-cards/lookup'), { code: sold.code }, { headers: idempotency() });
    await redeem(r, sold.card, 1000);
    // Slice 2 (DR-168): the voucher is opened for the e-mail and the PDF, still never logged or audited.
    expect(
      (await r.admin.send('post', r.path(`/gift-cards/${sold.card.id}/voucher-email`), {}, { headers: idempotency() }))
        .status,
    ).toBe(202);
    expect((await r.admin.send('get', r.path(`/gift-cards/${sold.card.id}/voucher.pdf`))).status).toBe(200);

    for (const form of [plain, sold.code]) {
      expect(logs.filter((line) => line.includes(form))).toEqual([]);
    }
    const audit = await owner.query(
      `SELECT before_json::text AS b, after_json::text AS a FROM audit_event WHERE entity_id = $1`,
      [sold.card.id],
    );
    expect(audit.rows.length).toBeGreaterThan(0);
    for (const row of audit.rows) {
      const text = `${row.b} ${row.a}`;
      expect(text).not.toContain(plain);
      expect(text).not.toContain(sold.code);
      expect(text).not.toContain('anna@example.test');
      expect(text).not.toContain('Anna de Boer');
    }
    const stored = await owner.query(`SELECT response_body::text AS body FROM idempotency_record`);
    for (const row of stored.rows) {
      expect(row.body ?? '').not.toContain(plain);
      expect(row.body ?? '').not.toContain(sold.code);
    }
    const card = await owner.query(`SELECT row_to_json(c)::text AS row FROM gift_card c WHERE id = $1`, [sold.card.id]);
    expect(card.rows[0].row).not.toContain(plain);
    const mails = await owner.query(`SELECT row_to_json(n)::text AS row FROM notification n WHERE gift_card_id = $1`, [
      sold.card.id,
    ]);
    expect(mails.rows).toHaveLength(2);
    for (const row of mails.rows) expect(row.row).not.toContain(plain);
    // DR-168: the sealed copy opens to the code with the app's key, bound to this card only.
    const sealed = await owner.query(`SELECT code_sealed FROM gift_card WHERE id = $1`, [sold.card.id]);
    const codes = app.get(GiftCardCodes);
    expect(codes.open(sold.card.id, sealed.rows[0].code_sealed)).toBe(plain);
    expect(codes.open(r.scope.locationId, sealed.rows[0].code_sealed)).toBeNull();
  });

  it('a lookup with a malformed code answers 422 without echoing it', async () => {
    const res = await r.admin.send(
      'post',
      r.path('/gift-cards/lookup'),
      { code: 'NOT-A-REAL-CODE-0000' },
      {
        headers: idempotency(),
      },
    );
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).not.toContain('NOT-A-REAL-CODE');
  });
});

describe('who may do what (AUTHORIZATION-MATRIX.md, FEAT-025 § 5)', () => {
  it('floor staff read and redeem; they cannot sell, adjust or set up', async () => {
    const product = await createProduct(r, { ...giftCardProduct, name: 'Matrix' });
    const sold = await sell(r, product.id, { amountCents: 5000 });
    const floor = await r.staff('floor_staff');
    expect((await floor.send('get', r.path('/gift-cards'))).status).toBe(200);
    expect((await redeem(r, sold.card, 500, floor)).status).toBe(200);
    const sale = await floor.send(
      'post',
      r.path('/gift-cards'),
      { productId: product.id, amountCents: 2500, buyerName: 'X', paymentMethod: 'cash' },
      { headers: idempotency() },
    );
    expect(sale.status).toBe(403);
    expect(
      (
        await floor.send(
          'post',
          r.path(`/gift-cards/${sold.card.id}/cancel`),
          { reason: 'x', version: 2 },
          { headers: idempotency() },
        )
      ).status,
    ).toBe(403);
    expect(
      (await floor.send('post', r.path('/gift-card-products'), giftCardProduct, { headers: idempotency() })).status,
    ).toBe(403);
  });

  it('a host sells; read-only staff only read; nobody changes without an Idempotency-Key', async () => {
    const product = await createProduct(r, { ...giftCardProduct, name: 'Matrix 2' });
    const host = await r.staff('host');
    expect((await sell(r, product.id, { amountCents: 2500, client: host })).card.status).toBe('active');
    const readOnly = await r.staff('read_only');
    expect((await readOnly.send('get', r.path('/gift-cards'))).status).toBe(200);
    expect(
      (
        await readOnly.send(
          'post',
          r.path('/gift-cards/lookup'),
          { code: 'ABCD-EFGH-JKLM-NPQR' },
          { headers: idempotency() },
        )
      ).status,
    ).toBe(403);
    const noKey = await host.send('post', r.path('/gift-cards'), {
      productId: product.id,
      amountCents: 2500,
      buyerName: 'X',
      paymentMethod: 'cash',
    });
    expect(noKey.status).toBe(400);
  });
});

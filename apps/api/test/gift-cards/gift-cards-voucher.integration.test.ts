import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  type GiftCardProduct,
  GiftCardVoucherQueued,
  normaliseGiftCardCode,
  PublicVoucher,
  SoldGiftCard,
} from '@guestit/contracts';
import { winAnsi } from '@guestit/backend';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from '../support/auth-client';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { eventually, PUBLIC_BASE_URL, startTestWorker } from '../support/test-worker';
import {
  createProduct,
  giftCardProduct,
  type GiftCardRestaurant,
  giftCardRestaurant,
  packageProduct,
  sell,
} from './gift-cards-setup';

// FEAT-025 P1 slice 2 (registers DR-164, DR-168) against the real api, worker and database:
//   - a sale queues the voucher e-mail in its own transaction; the worker opens
//     the sealed code and link and sends them, in the voucher's language;
//   - "resend" queues it again (idempotent), only for an active card with an
//     address, only with giftcard.sell;
//   - the PDF carries the code: giftcard.sell only, never cached, audited;
//   - the public page and its QR answer by link token: no code, no buyer, a
//     cancelled card or a malformed token is 404.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Awaited<ReturnType<typeof startTestWorker>>;
let r: GiftCardRestaurant;
let card: GiftCardProduct;
let pkg: GiftCardProduct;
const clock = new FakeClock(new Date('2026-12-11T11:00:00.000Z'));
const BUYER = 'anna@example.test';

const err = (res: { body: unknown }) => ErrorEnvelope.parse(res.body).error;
const mailsTo = (to: string) => worker.transport.to(to);
const linkToken = (text: string) => /\/bon\/([A-Za-z0-9_-]{43})/.exec(text)?.[1] ?? null;
let ips = 0;
const guest = (path: string) =>
  request(app.getHttpServer())
    .get(path)
    .set('X-Forwarded-For', `198.51.100.${(ips = (ips % 250) + 1)}`);

/** A binary answer with the client's session (supertest does not buffer a PDF by itself). */
function binary(client: Browser, path: string) {
  return request(app.getHttpServer())
    .get(path)
    .set('Cookie', [...client.cookies].map(([name, value]) => `${name}=${value}`).join('; '))
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
}

async function sellTo(body: Record<string, unknown>) {
  const res = await r.admin.send(
    'post',
    r.path('/gift-cards'),
    { productId: card.id, amountCents: 2500, buyerName: 'Bas', paymentMethod: 'cash', ...body },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return SoldGiftCard.parse(res.body);
}

const resend = (id: string, client: Browser = r.admin, key = idempotency()) =>
  client.send('post', r.path(`/gift-cards/${id}/voucher-email`), {}, { headers: key });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  worker = await startTestWorker(tdb.appUrl, { now: () => clock.now() });
  r = await giftCardRestaurant(app, 'gc-vch');
  card = await createProduct(r, giftCardProduct);
  pkg = await createProduct(r, packageProduct);
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await worker?.stop();
  await app?.close();
  await tdb?.stop();
});

describe('the voucher e-mail (FEAT-025 § 3.3, acceptance 1)', () => {
  it('a sale queues it in its own transaction; the worker sends the code and the page link', async () => {
    const sold = await sell(r, card.id, { amountCents: 5000 });
    const rows = await owner.query(
      `SELECT template, channel, language, to_masked, row_to_json(n)::text AS row FROM notification n WHERE gift_card_id = $1`,
      [sold.card.id],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({ template: 'gift_card_voucher', channel: 'email', language: 'nl' });
    expect(rows.rows[0].to_masked).not.toContain('anna@');
    // The row holds neither the code nor the address.
    expect(rows.rows[0].row).not.toContain(normaliseGiftCardCode(sold.code));
    expect(rows.rows[0].row).not.toContain(BUYER);

    const [mail] = await eventually(() => {
      const mails = mailsTo(BUYER);
      expect(mails).toHaveLength(1);
      return mails;
    });
    expect(mail!.subject).toMatch(/^Je cadeaubon van /);
    expect(mail!.text).toContain(sold.code);
    expect(mail!.html).toContain(sold.code);
    expect(mail!.text).toContain('Fijne verjaardag!');
    expect(mail!.text).toContain('Voor: Pieter');
    const token = linkToken(mail!.text)!;
    expect(mail!.text).toContain(`${PUBLIC_BASE_URL}/bon/${token}`);
    expect(mail!.html).toContain(`${PUBLIC_BASE_URL}/api/public/vouchers/${token}/qr.png`);
    await eventually(async () => {
      const sent = await owner.query(`SELECT status FROM notification WHERE gift_card_id = $1`, [sold.card.id]);
      expect(sent.rows[0].status).toBe('sent');
    });
  });

  it('without an e-mail address the voucher e-mail is recorded as skipped; the language follows the sale', async () => {
    const silent = await sellTo({ buyerEmail: null });
    const skipped = await owner.query(`SELECT status, skip_reason FROM notification WHERE gift_card_id = $1`, [
      silent.card.id,
    ]);
    expect(skipped.rows).toEqual([{ status: 'skipped', skip_reason: 'no_address' }]);

    const english = await sellTo({ buyerEmail: 'en@example.test', language: 'en' });
    expect(english.card.language).toBe('en');
    const [mail] = await eventually(() => {
      const mails = mailsTo('en@example.test');
      expect(mails).toHaveLength(1);
      return mails;
    });
    expect(mail!.subject).toMatch(/^Your gift card from /);
    expect(mail!.text).toContain(english.code!);
  });

  it('a package e-mail names the package and its guests', async () => {
    const res = await r.admin.send(
      'post',
      r.path('/gift-cards'),
      { productId: pkg.id, buyerName: 'Cor', buyerEmail: 'pkg@example.test', paymentMethod: 'till' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const [mail] = await eventually(() => {
      const mails = mailsTo('pkg@example.test');
      expect(mails).toHaveLength(1);
      return mails;
    });
    expect(mail!.subject).toMatch(/^Je arrangement bij /);
    expect(mail!.text).toContain('Chef’s table voor twee');
    expect(mail!.text).toContain('Voor 2 personen');
  });
});

describe('resend (FEAT-025 § 4, card panel)', () => {
  it('queues the e-mail once more; the same key is one e-mail; audited without the address', async () => {
    const sold = await sellTo({ buyerEmail: 'again@example.test' });
    await eventually(() => expect(mailsTo('again@example.test')).toHaveLength(1));
    const key = idempotency();
    const first = await resend(sold.card.id, r.admin, key);
    expect(first.status, JSON.stringify(first.body)).toBe(202);
    expect(GiftCardVoucherQueued.parse(first.body).toMasked).not.toContain('again@');
    const repeat = await resend(sold.card.id, r.admin, key);
    expect([200, 202]).toContain(repeat.status);
    const mails = await eventually(() => {
      const all = mailsTo('again@example.test');
      expect(all).toHaveLength(2);
      return all;
    });
    expect(mails[1]!.text).toContain(sold.code!);
    expect(linkToken(mails[1]!.text)).toBe(linkToken(mails[0]!.text));
    const audit = await owner.query(
      `SELECT row_to_json(a)::text AS details FROM audit_event a WHERE action = 'gift_card.voucher_resend' AND entity_id = $1`,
      [sold.card.id],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].details).not.toContain('again@');
  });

  it('is refused without an address, for a cancelled card and without giftcard.sell', async () => {
    const silent = await sellTo({ buyerEmail: null });
    const none = await resend(silent.card.id);
    expect(none.status).toBe(422);
    expect(err(none).code).toBe('GIFT_CARD_NO_EMAIL');

    const sold = await sellTo({ buyerEmail: 'cancel@example.test' });
    const floor = await r.staff('floor_staff');
    expect((await resend(sold.card.id, floor)).status).toBe(403);
    const cancelled = await r.admin.send(
      'post',
      r.path(`/gift-cards/${sold.card.id}/cancel`),
      { reason: 'Verkeerd verkocht', version: sold.card.version },
      { headers: idempotency() },
    );
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    const refused = await resend(sold.card.id);
    expect(refused.status).toBe(409);
    expect(err(refused).code).toBe('GIFT_CARD_NOT_ACTIVE');
  });
});

describe('the voucher PDF (FEAT-025 § 3.3)', () => {
  it('shows the code to giftcard.sell only, is never cached and is audited', async () => {
    const sold = await sell(r, card.id, { amountCents: 2500 });
    const path = r.path(`/gift-cards/${sold.card.id}/voucher.pdf`);
    const res = await binary(r.admin, path);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="voucher-${sold.card.codeLast4}.pdf"`);
    const pdf = (res.body as Buffer).toString('latin1');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf).toContain(winAnsi(sold.code).toString('hex').toUpperCase());

    for (const role of ['floor_staff', 'read_only']) {
      const client = await r.staff(role);
      expect((await binary(client, path)).status, role).toBe(403);
    }
    const audit = await owner.query(
      `SELECT count(*)::int AS n FROM audit_event WHERE action = 'gift_card.voucher_pdf' AND entity_id = $1`,
      [sold.card.id],
    );
    expect(audit.rows[0].n).toBe(1);
  });
});

describe('the public voucher page (FEAT-025 § 4)', () => {
  it('answers by link token with the balance, never the code or the buyer; a cancelled card is 404', async () => {
    const sold = await sellTo({ buyerEmail: 'page@example.test', recipientName: 'Lotte', message: 'Proost' });
    const [mail] = await eventually(() => {
      const mails = mailsTo('page@example.test');
      expect(mails).toHaveLength(1);
      return mails;
    });
    const token = linkToken(mail!.text)!;
    const page = await guest(`/public/vouchers/${token}`);
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    expect(page.headers['cache-control']).toBe('no-store');
    const voucher = PublicVoucher.parse(page.body);
    expect(voucher).toMatchObject({
      kind: 'gift_card',
      initialCents: 2500,
      balanceCents: 2500,
      status: 'active',
      recipientName: 'Lotte',
      message: 'Proost',
      language: 'nl',
    });
    const raw = JSON.stringify(page.body);
    expect(raw).not.toContain(normaliseGiftCardCode(sold.code!));
    expect(raw).not.toContain(sold.code!);
    expect(raw).not.toContain('page@example.test');
    expect(raw).not.toContain('Bas');

    const qr = await guest(`/public/vouchers/${token}/qr.png`).buffer(true);
    expect(qr.status).toBe(200);
    expect(qr.headers['content-type']).toBe('image/png');

    await r.admin.send(
      'post',
      r.path(`/gift-cards/${sold.card.id}/cancel`),
      { reason: 'Terugbetaald', version: sold.card.version },
      { headers: idempotency() },
    );
    expect((await guest(`/public/vouchers/${token}`)).status).toBe(404);
  });

  it('an unknown or malformed token is the same 404', async () => {
    expect((await guest(`/public/vouchers/${'x'.repeat(43)}`)).status).toBe(404);
    expect((await guest('/public/vouchers/short')).status).toBe(404);
    expect((await guest(`/public/vouchers/${'x'.repeat(43)}/qr.png`)).status).toBe(404);
  });
});

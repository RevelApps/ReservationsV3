import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, GiftCardProduct, PublicVoucher, SoldGiftCard } from '@guestit/contracts';
import { memoryObjectStore, widgetAssetKey } from '@guestit/backend';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { png } from '../../src/modules/files/test-files';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { eventually, PUBLIC_BASE_URL, startTestWorker } from '../support/test-worker';
import { createProduct, giftCardProduct, type GiftCardRestaurant, giftCardRestaurant } from './gift-cards-setup';

// FEAT-025 P1, the voucher design (FEATURE-PROMPT § 3.1 "design (image,
// colour, message field on/off)"; register DR-171 e) against the real api,
// worker and database, with an in-memory object store:
//   - a product keeps a colour (#RRGGBB), an image from its own location's
//     widget images and the message switch; an image of another location, an
//     unknown one or one the virus check refused is 422; a shared product
//     (HQ) cannot have an image, in the API and in the database;
//   - a sale with a message is refused when the product's message field is off;
//   - the public page answers the colour and whether there is an image; the
//     image route serves only a clean image of the product, else 404;
//   - the voucher e-mail shows the image and uses the colour as its accent.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Awaited<ReturnType<typeof startTestWorker>>;
let r: GiftCardRestaurant;
let second: string;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-12-11T11:00:00.000Z'));

const err = (res: { body: unknown }) => ErrorEnvelope.parse(res.body).error;
const linkToken = (text: string) => /\/bon\/([A-Za-z0-9_-]{43})/.exec(text)?.[1] ?? null;
let ips = 0;
const guest = (path: string) =>
  request(app.getHttpServer())
    .get(path)
    .set('X-Forwarded-For', `198.51.100.${(ips = (ips % 250) + 1)}`)
    .buffer(true);

/** A widget image row as the upload and the scan leave it; a clean one has its bytes in the clean area. */
async function asset(locationId: string, status: 'clean' | 'quarantined' | 'infected', seed: number) {
  const bytes = png(seed);
  const { rows } = await owner.query<{ id: string }>(`SELECT app_uuid_v7() AS id`);
  const id = rows[0]!.id;
  const key = widgetAssetKey({ organisationId: r.scope.organisationId, locationId, assetId: id });
  await owner.query(
    `INSERT INTO widget_asset (id, organisation_id, location_id, content_type, size_bytes, sha256, storage_key, scan_status)
     VALUES ($1, $2, $3, 'image/png', $4, $5, $6, $7)`,
    [id, r.scope.organisationId, locationId, bytes.length, `${seed}`.padStart(64, '0'), key, status],
  );
  if (status === 'clean') await store.put('clean', key, bytes, 'image/png');
  return { id, bytes };
}

async function sellAndOpen(productId: string, email: string, message: string | null = null) {
  const res = await r.admin.send(
    'post',
    r.path('/gift-cards'),
    { productId, amountCents: 2500, buyerName: 'Bas', buyerEmail: email, message, paymentMethod: 'cash' },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const sold = SoldGiftCard.parse(res.body);
  const [mail] = await eventually(() => {
    const mails = worker.transport.to(email);
    expect(mails).toHaveLength(1);
    return mails;
  });
  return { sold, mail: mail!, token: linkToken(mail!.text)! };
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock,
    attachments: { store, linkSecret: 'integration-test-link-secret-of-32-chars' },
  });
  worker = await startTestWorker(tdb.appUrl, { now: () => clock.now() });
  r = await giftCardRestaurant(app, 'gc-dsg');
  second = await r.secondLocation('two');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await worker?.stop();
  await app?.close();
  await tdb?.stop();
});

describe('the design of a product (DR-171 e)', () => {
  it('keeps the colour, an own widget image and the message switch; left out of an update, unchanged', async () => {
    const image = await asset(r.scope.locationId, 'clean', 1);
    const product = await createProduct(r, {
      ...giftCardProduct,
      designColour: '#aa3366',
      designImageId: image.id,
      messageEnabled: false,
    });
    expect(product).toMatchObject({ designColour: '#AA3366', designImageId: image.id, messageEnabled: false });
    const plain = await createProduct(r, giftCardProduct);
    expect(plain).toMatchObject({ designColour: null, designImageId: null, messageEnabled: true });

    const updated = await r.admin.send(
      'put',
      r.path(`/gift-card-products/${product.id}`),
      { ...giftCardProduct, name: 'Kerstbon', active: true, version: product.version },
      { headers: idempotency() },
    );
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    expect(GiftCardProduct.parse(updated.body)).toMatchObject({
      name: 'Kerstbon',
      designColour: '#AA3366',
      designImageId: image.id,
      messageEnabled: false,
    });
    const audit = await owner.query(
      `SELECT after_json FROM audit_event WHERE entity_id = $1 AND action = 'gift_card_product.create'`,
      [product.id],
    );
    expect(audit.rows[0].after_json).toMatchObject({ designImageId: image.id, messageEnabled: false });
  });

  it('refuses an image of another location, an unknown one and one the virus check refused (422)', async () => {
    const elsewhere = await asset(second, 'clean', 2);
    const infected = await asset(r.scope.locationId, 'infected', 3);
    for (const id of [elsewhere.id, infected.id, '0193c2a4-0000-7000-8000-0000000000ff']) {
      const res = await r.admin.send(
        'post',
        r.path('/gift-card-products'),
        { ...giftCardProduct, designImageId: id },
        { headers: idempotency() },
      );
      expect(res.status, id).toBe(422);
      expect(err(res).details?.[0]).toMatchObject({ field: 'designImageId', code: 'WIDGET_IMAGE_UNKNOWN' });
    }
    // An image still being scanned may be chosen; guests see it once it is clean.
    const scanning = await asset(r.scope.locationId, 'quarantined', 4);
    await createProduct(r, { ...giftCardProduct, designImageId: scanning.id });
  });

  it('a shared product (HQ) takes a colour but no image — in the API and in the database', async () => {
    const image = await asset(r.scope.locationId, 'clean', 5);
    const shared = `/orgs/${r.scope.organisationId}/gift-card-products`;
    const refused = await r.admin.send(
      'post',
      shared,
      { ...giftCardProduct, designImageId: image.id },
      { headers: idempotency() },
    );
    expect(refused.status).toBe(422);
    expect(err(refused).details?.[0]).toMatchObject({ field: 'designImageId', code: 'GIFT_CARD_SHARED_NO_IMAGE' });
    const made = await r.admin.send(
      'post',
      shared,
      { ...giftCardProduct, designColour: '#123456' },
      { headers: idempotency() },
    );
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const product = GiftCardProduct.parse(made.body);
    expect(product).toMatchObject({ shared: true, designColour: '#123456', designImageId: null });
    await expect(
      owner.query(`UPDATE gift_card_product SET design_image_id = $1 WHERE id = $2`, [image.id, product.id]),
    ).rejects.toThrow(/gift_card_product_design_image_check/);
    await expect(
      owner.query(`UPDATE gift_card_product SET design_colour = 'red' WHERE id = $1`, [product.id]),
    ).rejects.toThrow(/gift_card_product_design_colour_check/);
  });
});

describe('selling with the message switch (DR-171 e)', () => {
  it('refuses a message when the product has the message field off; without one the sale goes through', async () => {
    const product = await createProduct(r, { ...giftCardProduct, messageEnabled: false });
    const body = { productId: product.id, amountCents: 2500, buyerName: 'Bas', paymentMethod: 'cash' };
    const refused = await r.admin.send(
      'post',
      r.path('/gift-cards'),
      { ...body, message: 'Proost!' },
      { headers: idempotency() },
    );
    expect(refused.status).toBe(422);
    expect(err(refused).details?.[0]).toMatchObject({ field: 'message', code: 'GIFT_CARD_MESSAGE_OFF' });
    const count = await owner.query(`SELECT count(*)::int AS n FROM gift_card WHERE product_id = $1`, [product.id]);
    expect(count.rows[0].n).toBe(0);
    const sold = await r.admin.send('post', r.path('/gift-cards'), body, { headers: idempotency() });
    expect(sold.status, JSON.stringify(sold.body)).toBe(201);
    expect(SoldGiftCard.parse(sold.body).card.message).toBeNull();
  });
});

describe('the design for guests (DR-171 e)', () => {
  it('the page answers the colour and the image; the image route serves it; the e-mail shows both', async () => {
    const image = await asset(r.scope.locationId, 'clean', 6);
    const product = await createProduct(r, {
      ...giftCardProduct,
      designColour: '#AA3366',
      designImageId: image.id,
    });
    const { token, mail } = await sellAndOpen(product.id, 'design@example.test');
    const page = await guest(`/public/vouchers/${token}`);
    expect(page.status).toBe(200);
    expect(PublicVoucher.parse(page.body)).toMatchObject({ designColour: '#AA3366', hasImage: true });

    const served = await guest(`/public/vouchers/${token}/image`);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toBe('image/png');
    expect(served.headers['cache-control']).toBe('public, max-age=86400');
    expect(served.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.from(served.body as Buffer)).toEqual(image.bytes);

    expect(mail.html).toContain(`${PUBLIC_BASE_URL}/api/public/vouchers/${token}/image`);
    expect(mail.html).toContain('border:2px solid #AA3366');
  });

  it('without an image, or with one not clean, the page says so and the image route is 404', async () => {
    const plain = await createProduct(r, giftCardProduct);
    const none = await sellAndOpen(plain.id, 'plain@example.test');
    expect(PublicVoucher.parse((await guest(`/public/vouchers/${none.token}`)).body)).toMatchObject({
      designColour: null,
      hasImage: false,
    });
    expect((await guest(`/public/vouchers/${none.token}/image`)).status).toBe(404);
    expect(none.mail.html).not.toContain('/image"');

    const scanning = await asset(r.scope.locationId, 'quarantined', 7);
    const quarantined = await createProduct(r, { ...giftCardProduct, designImageId: scanning.id });
    const held = await sellAndOpen(quarantined.id, 'held@example.test');
    expect(PublicVoucher.parse((await guest(`/public/vouchers/${held.token}`)).body).hasImage).toBe(false);
    expect((await guest(`/public/vouchers/${held.token}/image`)).status).toBe(404);
    expect(held.mail.html).not.toContain(`/api/public/vouchers/${held.token}/image`);

    // A refused scan later: the image is no longer served.
    await owner.query(`UPDATE widget_asset SET scan_status = 'infected' WHERE id = $1`, [scanning.id]);
    expect((await guest(`/public/vouchers/${held.token}/image`)).status).toBe(404);
    expect((await guest(`/public/vouchers/${'x'.repeat(43)}/image`)).status).toBe(404);
  });
});

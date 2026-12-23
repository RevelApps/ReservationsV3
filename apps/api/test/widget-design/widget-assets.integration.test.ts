import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  PublicLocation,
  type WidgetAsset,
  WidgetAssetList,
  WidgetAssetUploadResult,
  type WidgetDesign,
  WidgetDesignState,
  WidgetEmbed,
} from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore, scanWidgetAsset, widgetAssetKey } from '@guestit/backend';
import { createLogger } from '@guestit/observability/node';
import { Writable } from 'node:stream';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakeScanner, html, jpegWithExif, pdf, png, svg } from '../../src/modules/files/test-files';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// FEAT-021 part (b) — widget images and embedding against the real api and
// database, with an in-memory object store and a scanner double (register
// DR-146, DR-158):
//   - AC-4: JPEG, PNG and WebP are accepted by their content, other files are
//     refused with a clear code; metadata is stripped; an image is
//     quarantined until the scan says clean, and a refused one can never be
//     used;
//   - public delivery: only a clean image the published design uses, else
//     404; the guest payload leaves out an image that is not clean yet;
//   - the allowed-domain list: validated, version-checked, audited, and the
//     frame policy the web server asks for /embed/<slug>;
//   - floor staff and another organisation get nothing.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let r: Restaurant;
let other: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const store = memoryObjectStore();
const scanner = fakeScanner();
const SLUG = 'pub-wa-a';
let ips = 0;
const logger = createLogger({
  service: 'worker',
  level: 'warn',
  destination: new Writable({ write: (_chunk, _encoding, done) => done() }),
});

const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;
const anonymous = (path: string) =>
  request(app.getHttpServer())
    .get(path)
    .set('X-Forwarded-For', `198.51.100.${(ips += 1) % 250}`);

function upload(bytes: Buffer, type = 'application/octet-stream', client = r.admin) {
  return client.send('post', r.path('/widget-assets'), bytes, {
    headers: { ...idempotency(), 'Content-Type': type },
  });
}
async function uploaded(bytes: Buffer): Promise<WidgetAsset> {
  const res = await upload(bytes);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return WidgetAssetUploadResult.parse(res.body).asset;
}
const scan = (id: string, using: Parameters<typeof scanWidgetAsset>[0]['scanner'] = scanner) =>
  scanWidgetAsset({ db: worker, store, scanner: using, logger, now: () => clock.now() }, r.scope, id, {
    number: 1,
    last: true,
  });
const design = async () => {
  const res = await r.admin.send('get', r.path('/widget-design'));
  expect(res.status).toBe(200);
  return WidgetDesignState.parse(res.body);
};
const saveDraft = (version: number, next: WidgetDesign) =>
  r.admin.send('put', r.path('/widget-design/draft'), { version, design: next }, { headers: idempotency() });
async function publishWith(change: (d: WidgetDesign) => WidgetDesign): Promise<void> {
  const { draft, version } = await design();
  const saved = await saveDraft(version, change(draft));
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const published = await r.admin.send(
    'post',
    r.path('/widget-design/publish'),
    { version: WidgetDesignState.parse(saved.body).version },
    { headers: idempotency() },
  );
  expect(published.status, JSON.stringify(published.body)).toBe(200);
}

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock,
    attachments: { store, linkSecret: 'integration-test-link-secret-of-32-chars' },
  });
  r = await restaurant(app, 'wa-a');
  other = await restaurant(app, 'wa-b');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('widget images (FEAT-021 part (b), AC-4)', () => {
  it('accepts JPEG, PNG and WebP by content, strips metadata, and stores the same bytes once', async () => {
    const photo = await uploaded(jpegWithExif({ seed: 1 }));
    expect(photo).toMatchObject({ contentType: 'image/jpeg', scanStatus: 'quarantined' });
    const key = widgetAssetKey({ ...r.scope, locationId: r.scope.locationId, assetId: photo.id });
    const stored = await store.get('quarantine', key);
    expect(stored).not.toBeNull();
    expect(stored!.includes('GPS-SECRET')).toBe(false);

    const again = await upload(jpegWithExif({ seed: 1 }));
    expect(again.status).toBe(200);
    expect(WidgetAssetUploadResult.parse(again.body)).toMatchObject({ duplicate: true, asset: { id: photo.id } });

    const { rows } = await owner.query(
      `SELECT action, after_json FROM audit_event WHERE entity_id = $1 AND action = 'widget.image_uploaded'`,
      [photo.id],
    );
    expect(rows).toHaveLength(1);
  });

  it('refuses other files with a clear code (AC-4)', async () => {
    for (const [bytes, status, code] of [
      [svg(), 415, 'WIDGET_IMAGE_TYPE'],
      [html(), 415, 'WIDGET_IMAGE_TYPE'],
      [pdf(3), 415, 'WIDGET_IMAGE_TYPE'],
      [Buffer.alloc(0), 422, 'ATTACHMENT_EMPTY'],
      [png(5).subarray(0, 40), 422, 'ATTACHMENT_MALFORMED'],
    ] as const) {
      const res = await upload(bytes);
      expect(res.status, code).toBe(status);
      expect(err(res).code).toBe(code);
    }
    const tooLarge = await upload(Buffer.alloc(10 * 1024 * 1024 + 1, 1));
    expect(tooLarge.status).toBe(413);
    // The declared type is only a transport label; JSON is never an upload.
    expect((await upload(png(6), 'application/json')).status).toBe(415);
  });

  it('shows an image to the editor only once it is scanned clean; a refused image cannot be used', async () => {
    const logo = await uploaded(png(10));
    const content = () => r.admin.send('get', r.path(`/widget-assets/${logo.id}/content`));
    expect((await content()).status).toBe(409);
    expect(await scan(logo.id)).toBe('clean');
    const shown = await content();
    expect(shown.status).toBe(200);
    expect(shown.headers['content-type']).toBe('image/png');
    expect(shown.headers['cache-control']).toBe('private, no-store');
    expect(shown.headers['x-content-type-options']).toBe('nosniff');
    expect(shown.headers['content-security-policy']).toContain('sandbox');

    const bad = await uploaded(png(11));
    const flagged = { scan: () => Promise.resolve({ clean: false as const, signature: 'Test-Signature' }) };
    expect(await scan(bad.id, flagged)).toBe('infected');
    expect((await r.admin.send('get', r.path(`/widget-assets/${bad.id}/content`))).status).toBe(409);
    const { rows } = await owner.query(`SELECT action FROM audit_event WHERE entity_id = $1`, [bad.id]);
    expect(rows.map((row) => row.action)).toContain('widget.image_rejected');

    const list = WidgetAssetList.parse((await r.admin.send('get', r.path('/widget-assets'))).body);
    expect(list.items.find((item) => item.id === logo.id)?.scanStatus).toBe('clean');
    expect(list.items.find((item) => item.id === bad.id)?.scanStatus).toBe('infected');

    // The draft may use a clean or a still quarantined image, never a refused or unknown one.
    const { draft, version } = await design();
    const refused = await saveDraft(version, { ...draft, logo: { ...draft.logo, image: bad.id } });
    expect(refused.status).toBe(422);
    expect(err(refused).code).toBe('WIDGET_IMAGE_UNKNOWN');
    const unknown = await saveDraft(version, {
      ...draft,
      top: { ...draft.top, photo: '0190a000-0000-7000-8000-0000000000aa' },
    });
    expect(err(unknown).code).toBe('WIDGET_IMAGE_UNKNOWN');
    expect((await saveDraft(version, { ...draft, logo: { ...draft.logo, image: logo.id } })).status).toBe(200);
  });

  it('gives guests only a clean image the published design uses (DR-146)', async () => {
    const logo = await uploaded(png(20));
    const banner = await uploaded(jpegWithExif({ seed: 21 }));
    const unused = await uploaded(png(22));
    await scan(logo.id);
    await scan(unused.id);
    const image = (id: string) => anonymous(`/public/book/${SLUG}/images/${id}`);
    // Not published yet: unknown.
    expect((await image(logo.id)).status).toBe(404);

    await publishWith((d) => ({
      ...d,
      logo: { ...d.logo, image: logo.id },
      top: { ...d.top, variant: 'photo_above_logo', photo: banner.id },
    }));
    const shown = await image(logo.id);
    expect(shown.status).toBe(200);
    expect(shown.headers['content-type']).toBe('image/png');
    expect(shown.headers['cache-control']).toBe('public, max-age=86400');
    expect(shown.headers['content-security-policy']).toContain('sandbox');
    // Web mail is another site: with `same-site` it would show a broken logo.
    expect(shown.headers['cross-origin-resource-policy']).toBe('cross-origin');
    // Still being checked: not delivered, and the booking page leaves it out until it is clean.
    expect((await image(banner.id)).status).toBe(404);
    const before = PublicLocation.parse((await anonymous(`/public/book/${SLUG}`)).body).design;
    expect(before.logo.image).toBe(logo.id);
    expect(before.top).toMatchObject({ variant: 'photo_above_logo', photo: null });
    await scan(banner.id);
    expect((await image(banner.id)).status).toBe(200);
    const after = PublicLocation.parse((await anonymous(`/public/book/${SLUG}`)).body).design;
    expect(after.top.photo).toBe(banner.id);
    // Clean but not in the published design; malformed; another location's slug.
    expect((await image(unused.id)).status).toBe(404);
    expect((await image('not-a-uuid')).status).toBe(404);
    expect((await anonymous(`/public/book/pub-wa-b/images/${logo.id}`)).status).toBe(404);
  });
});

describe('embedding (FEAT-021 part (b), DR-146, DR-158)', () => {
  const policy = async (slug: string) => {
    const res = await request(app.getHttpServer()).get(`/public/frame-policy/${slug}`);
    expect(res.status).toBe(204);
    return res.headers['x-frame-ancestors'];
  };
  const put = (version: number, domains: string[], client = r.admin) =>
    client.send('put', r.path('/widget-embed'), { version, domains }, { headers: idempotency() });

  it('keeps a validated, version-checked, audited list of hosts and answers the frame policy', async () => {
    const start = WidgetEmbed.parse((await r.admin.send('get', r.path('/widget-embed'))).body);
    expect(start).toEqual({ domains: [], version: 0, slug: SLUG, baseUrl: expect.any(String) });
    expect(await policy(SLUG)).toBe("'none'");

    for (const bad of [
      ['https://restaurant.nl'],
      ['restaurant.nl/menu'],
      ['restaurant'],
      ['a b.nl'],
      ["x.nl 'self'"],
    ]) {
      const res = await put(0, bad);
      expect(res.status, bad[0]).toBe(422);
    }
    expect((await put(0, ['restaurant.nl', 'RESTAURANT.nl'])).status).toBe(422);
    expect(
      (
        await put(
          0,
          Array.from({ length: 21 }, (_, i) => `site${i}.nl`),
        )
      ).status,
    ).toBe(422);

    const saved = await put(0, ['Restaurant.nl', 'www.restaurant.nl', '*.groep.nl']);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(WidgetEmbed.parse(saved.body)).toEqual({
      domains: ['restaurant.nl', 'www.restaurant.nl', '*.groep.nl'],
      version: 1,
      slug: SLUG,
      baseUrl: expect.any(String),
    });
    expect(await policy(SLUG)).toBe('restaurant.nl www.restaurant.nl *.groep.nl');
    expect((await put(0, ['late.nl'])).status).toBe(409);
    const { rows } = await owner.query(
      `SELECT before_json AS before, after_json AS after FROM audit_event
        WHERE action = 'widget.embed_domains_changed' AND location_id = $1`,
      [r.scope.locationId],
    );
    expect(rows).toEqual([
      { before: { domains: [] }, after: { domains: ['restaurant.nl', 'www.restaurant.nl', '*.groep.nl'] } },
    ]);
    // Another location's list is its own; an unknown or malformed slug is 'none'.
    expect(await policy('pub-wa-b')).toBe("'none'");
    expect(await policy('pub-nobody-here')).toBe("'none'");
    expect(await policy('NOT a slug')).toBe("'none'");
  });

  it('needs settings.modify; another organisation sees and changes nothing', async () => {
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, 'floor_staff');
    const floor = await signIn(app, user.email);
    expect((await floor.send('get', r.path('/widget-embed'))).status).toBe(403);
    expect((await put(1, ['x.nl'], floor)).status).toBe(403);
    expect((await floor.send('get', r.path('/widget-assets'))).status).toBe(403);
    expect((await upload(png(30), 'image/png', floor)).status).toBe(403);

    const outside = `/orgs/${other.scope.organisationId}/locations/${r.scope.locationId}`;
    expect((await other.admin.send('get', `${outside}/widget-embed`)).status).toBe(404);
    expect((await other.admin.send('get', `${outside}/widget-assets`)).status).toBe(404);
    const list = WidgetAssetList.parse((await r.admin.send('get', r.path('/widget-assets'))).body);
    const mine = list.items[0]!.id;
    expect((await other.admin.send('get', other.path(`/widget-assets/${mine}/content`))).status).toBe(404);
    // Their draft cannot borrow our image.
    const theirs = WidgetDesignState.parse((await other.admin.send('get', other.path('/widget-design'))).body);
    const borrowed = await other.admin.send(
      'put',
      other.path('/widget-design/draft'),
      { version: theirs.version, design: { ...theirs.draft, logo: { ...theirs.draft.logo, image: mine } } },
      { headers: idempotency() },
    );
    expect(err(borrowed).code).toBe('WIDGET_IMAGE_UNKNOWN');
  });

  it('needs an Idempotency-Key on every change', async () => {
    expect((await r.admin.send('put', r.path('/widget-embed'), { version: 1, domains: [] })).status).toBe(400);
    expect(
      (await r.admin.send('post', r.path('/widget-assets'), png(40), { headers: { 'Content-Type': 'image/png' } }))
        .status,
    ).toBe(400);
  });
});

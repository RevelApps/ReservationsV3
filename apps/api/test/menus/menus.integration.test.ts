import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, Menu, MenuList, PublicLocation } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore, scanMenuFile } from '@guestit/backend';
import { createLogger } from '@guestit/observability/node';
import { Writable } from 'node:stream';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakeScanner, pdf, pdfWithEicar, png } from '../../src/modules/files/test-files';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// FEAT-024 P9 — menu cards as PDF (prototype v48 `SCR.menus`; register
// DR-161 ab) against the real api and database, with an in-memory object
// store and a scanner double:
//   - a card is created hidden, changed with its version, reordered and
//     removed (kept, but gone for staff and guests), each audited;
//   - only a PDF is accepted, quarantined until the scan; publishing needs a
//     clean file (the server and the database refuse anything else);
//   - guests get a published card's file only, and each open counts;
//   - a new file hides the card again until it is scanned;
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
let ips = 0;
const SLUG = 'pub-mn-a';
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
const create = async (name: string, client = r.admin) => {
  const res = await client.send('post', r.path('/menus'), { name }, { headers: idempotency() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return Menu.parse(res.body);
};
const update = (menu: Menu, change: Partial<Pick<Menu, 'name' | 'description' | 'published'>>) =>
  r.admin.send(
    'put',
    r.path(`/menus/${menu.id}`),
    {
      name: change.name ?? menu.name,
      description: change.description === undefined ? menu.description : change.description,
      published: change.published ?? menu.published,
      version: menu.version,
    },
    { headers: idempotency() },
  );
const upload = (id: string, bytes: Buffer, client = r.admin) =>
  client.send('post', r.path(`/menus/${id}/file?filename=${encodeURIComponent('Diner 2026.pdf')}`), bytes, {
    headers: { ...idempotency(), 'Content-Type': 'application/octet-stream' },
  });
const list = async () => MenuList.parse((await r.admin.send('get', r.path('/menus'))).body).items;
const scan = async (id: string) => {
  const { rows } = await owner.query(`SELECT storage_key FROM location_menu WHERE id = $1`, [id]);
  return scanMenuFile(
    { db: worker, store, scanner, logger, now: () => clock.now() },
    r.scope,
    { menuId: id, storageKey: rows[0].storage_key as string },
    { number: 1, last: true },
  );
};
const page = async () => PublicLocation.parse((await anonymous(`/public/book/${SLUG}`)).body);

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock,
    attachments: { store, linkSecret: 'integration-test-link-secret-of-32-chars' },
  });
  r = await restaurant(app, 'mn-a');
  other = await restaurant(app, 'mn-b');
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

describe('menu cards (FEAT-024 P9, DR-161 ab)', () => {
  it('creates a hidden card, changes it with its version and refuses to publish it without a file', async () => {
    const lunch = await create('Lunchkaart 2026');
    expect(lunch).toMatchObject({ published: false, file: null, viewsMonth: 0, description: null });
    const changed = await update(lunch, { description: 'Dagelijks 12:00–15:00' });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(Menu.parse(changed.body)).toMatchObject({ description: 'Dagelijks 12:00–15:00', version: 2 });
    // The old version is stale.
    expect((await update(lunch, { name: 'Lunch' })).status).toBe(409);
    const publish = await update(Menu.parse(changed.body), { published: true });
    expect(publish.status).toBe(422);
    expect(err(publish).code).toBe('MENU_FILE_NEEDED');
    const { rows } = await owner.query(
      `SELECT action FROM audit_event WHERE entity_id = $1 ORDER BY occurred_at, action`,
      [lunch.id],
    );
    expect(rows.map((row) => row.action)).toEqual(expect.arrayContaining(['menu.create', 'menu.update']));
  });

  it('accepts only a PDF, keeps it in quarantine until the scan, then publishes it for guests', async () => {
    const dinner = await create('Dinerkaart');
    for (const [bytes, status, code] of [
      [png(1), 415, 'MENU_FILE_TYPE'],
      [Buffer.alloc(0), 422, 'ATTACHMENT_EMPTY'],
    ] as const) {
      const res = await upload(dinner.id, bytes);
      expect(res.status, code).toBe(status);
      expect(err(res).code).toBe(code);
    }
    expect((await upload(dinner.id, Buffer.alloc(10 * 1024 * 1024 + 1, 1))).status).toBe(413);

    const res = await upload(dinner.id, pdf(1));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const withFile = Menu.parse(res.body);
    expect(withFile.file).toMatchObject({ name: 'Diner 2026.pdf', scanStatus: 'quarantined' });
    // Not before the scan: neither published nor shown to staff.
    expect((await update(withFile, { published: true })).status).toBe(422);
    expect((await r.admin.send('get', r.path(`/menus/${dinner.id}/file`))).status).toBe(409);

    expect(await scan(dinner.id)).toBe('clean');
    const clean = (await list()).find((m) => m.id === dinner.id)!;
    expect(clean.file!.scanStatus).toBe('clean');
    const staffFile = await r.admin.send('get', r.path(`/menus/${dinner.id}/file`));
    expect(staffFile.status).toBe(200);
    expect(staffFile.headers['content-type']).toBe('application/pdf');
    expect(staffFile.headers['cache-control']).toBe('private, no-store');

    // Hidden: not on the booking page, and the file is unknown to guests.
    expect((await page()).menus).toEqual([]);
    expect((await anonymous(`/public/book/${SLUG}/menus/${dinner.id}`)).status).toBe(404);

    const published = await update(clean, { published: true });
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    expect((await page()).menus).toEqual([{ id: dinner.id, name: 'Dinerkaart', description: null }]);
    const opened = await anonymous(`/public/book/${SLUG}/menus/${dinner.id}`);
    expect(opened.status).toBe(200);
    expect(opened.headers['content-type']).toBe('application/pdf');
    expect(opened.headers['x-content-type-options']).toBe('nosniff');
    expect(opened.headers['content-security-policy']).toContain('sandbox');
    expect(opened.headers['content-disposition']).toContain('Diner%202026.pdf');
    await anonymous(`/public/book/${SLUG}/menus/${dinner.id}`);
    expect((await list()).find((m) => m.id === dinner.id)!.viewsMonth).toBe(2);

    // A new file hides the card again until it is scanned.
    const replaced = Menu.parse((await upload(dinner.id, pdf(2))).body);
    expect(replaced).toMatchObject({ published: false, file: { scanStatus: 'quarantined' } });
    expect((await page()).menus).toEqual([]);
    expect((await anonymous(`/public/book/${SLUG}/menus/${dinner.id}`)).status).toBe(404);
  });

  it('marks a file with malware as infected; that card can never be published', async () => {
    const drinks = await create('Drankenkaart');
    await upload(drinks.id, pdfWithEicar());
    expect(await scan(drinks.id)).toBe('infected');
    const menu = (await list()).find((m) => m.id === drinks.id)!;
    expect(menu.file!.scanStatus).toBe('infected');
    expect((await update(menu, { published: true })).status).toBe(422);
    expect((await r.admin.send('get', r.path(`/menus/${drinks.id}/file`))).status).toBe(409);
    const { rows } = await owner.query(`SELECT action FROM audit_event WHERE entity_id = $1`, [drinks.id]);
    expect(rows.map((row) => row.action)).toContain('menu.file_rejected');
    // The database refuses it too, whatever the application does.
    await expect(owner.query(`UPDATE location_menu SET published = true WHERE id = $1`, [drinks.id])).rejects.toThrow(
      /location_menu_published_check/,
    );
  });

  it('reorders every card once, and removes a card for staff and guests while keeping its row', async () => {
    const before = await list();
    const reversed = [...before].reverse().map((m) => m.id);
    const res = await r.admin.send('put', r.path('/menus/order'), { ids: reversed }, { headers: idempotency() });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(MenuList.parse(res.body).items.map((m) => m.id)).toEqual(reversed);
    const missing = await r.admin.send(
      'put',
      r.path('/menus/order'),
      { ids: reversed.slice(1) },
      { headers: idempotency() },
    );
    expect(missing.status).toBe(422);

    const gone = before[0]!;
    const removed = await r.admin.send('delete', r.path(`/menus/${gone.id}`), undefined, { headers: idempotency() });
    expect(removed.status).toBe(204);
    expect((await list()).map((m) => m.id)).not.toContain(gone.id);
    const { rows } = await owner.query(`SELECT removed_at FROM location_menu WHERE id = $1`, [gone.id]);
    expect(rows[0].removed_at).not.toBeNull();
    expect(
      (
        await r.admin.send(
          'put',
          r.path(`/menus/${gone.id}`),
          { name: 'x', description: null, published: false, version: 9 },
          { headers: idempotency() },
        )
      ).status,
    ).toBe(404);
  });

  it('needs settings.modify; another organisation sees and changes nothing', async () => {
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, 'floor_staff');
    const floor = await signIn(app, user.email);
    expect((await floor.send('get', r.path('/menus'))).status).toBe(403);
    expect((await floor.send('post', r.path('/menus'), { name: 'X' }, { headers: idempotency() })).status).toBe(403);

    const mine = (await list())[0]!;
    const outside = `/orgs/${other.scope.organisationId}/locations/${r.scope.locationId}`;
    expect((await other.admin.send('get', `${outside}/menus`)).status).toBe(404);
    expect((await other.admin.send('get', other.path(`/menus/${mine.id}/file`))).status).toBe(404);
    expect((await upload(mine.id, pdf(9), other.admin)).status).toBe(404);
    expect(MenuList.parse((await other.admin.send('get', other.path('/menus'))).body).items).toEqual([]);
    // Another location's booking page never shows this location's card.
    expect((await anonymous(`/public/book/pub-mn-b/menus/${mine.id}`)).status).toBe(404);
  });
});

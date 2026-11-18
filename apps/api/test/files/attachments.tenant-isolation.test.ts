import type { INestApplication } from '@nestjs/common';
import { type Attachment, AttachmentLink } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore, scanAttachment } from '@guestit/backend';
import { createLogger } from '@guestit/observability/node';
import { Writable } from 'node:stream';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakeScanner, png } from '../../src/modules/files/test-files';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { attach, newReservation, sendFile } from './attachments-setup';

// Block B30: attachments are per tenant (three locks: scope from the
// request, repository filters, row-level security). Another organisation's
// reservation or attachment is 404 on every route — through its own URL and
// through the caller's own URL with a foreign id — and a scan job carrying
// the wrong scope finds nothing.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let a: Restaurant;
let b: Restaurant;
let aReservation: string;
let aFile: Attachment;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));
const silent = createLogger({
  service: 'worker',
  level: 'fatal',
  destination: new Writable({ write: (_c, _e, d) => d() }),
});

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock,
    attachments: { store, linkSecret: 'isolation-test-link-secret-of-32-chars' },
  });
  a = await restaurant(app, 'files-iso-a');
  b = await restaurant(app, 'files-iso-b');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
  aReservation = await newReservation(a);
  aFile = await attach(a, aReservation, png(1));
  await scanAttachment(
    { db: worker, store, scanner: fakeScanner(), logger: silent, now: () => clock.now() },
    a.scope,
    aFile.id,
    { number: 0, last: false },
  );
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('attachment isolation', () => {
  it("another organisation's location is 404 on every attachment route", async () => {
    const reads = [`/reservations/${aReservation}/attachments`, `/attachments/${aFile.id}/link`];
    for (const suffix of reads) expect((await b.admin.send('get', a.path(suffix))).status, suffix).toBe(404);
    expect((await sendFile(b.admin, a.path(`/reservations/${aReservation}/attachments`), png(2))).status).toBe(404);
    const del = await b.admin.send('delete', a.path(`/attachments/${aFile.id}`), undefined, { headers: idempotency() });
    expect(del.status).toBe(404);
  });

  it("A's ids through B's own location are 404 too (repository filters and row-level security)", async () => {
    expect((await b.admin.send('get', b.path(`/reservations/${aReservation}/attachments`))).status).toBe(404);
    expect((await b.admin.send('get', b.path(`/attachments/${aFile.id}/link`))).status).toBe(404);
    expect((await sendFile(b.admin, b.path(`/reservations/${aReservation}/attachments`), png(3))).status).toBe(404);
    const del = await b.admin.send('delete', b.path(`/attachments/${aFile.id}`), undefined, { headers: idempotency() });
    expect(del.status).toBe(404);
    // A link issued at A does not open through B's location, even for A's own admin's token shape.
    const issued = AttachmentLink.parse((await a.admin.send('get', a.path(`/attachments/${aFile.id}/link`))).body);
    const token = new URL(issued.url, 'http://x').searchParams.get('token')!;
    const viaB = await b.admin.send(
      'get',
      b.path(`/attachments/${aFile.id}/content?token=${encodeURIComponent(token)}`),
    );
    expect(viaB.status).toBe(404);
    // Nothing changed at A.
    const { rows } = await owner.query('SELECT deleted_at FROM reservation_attachment WHERE id = $1', [aFile.id]);
    expect(rows).toEqual([{ deleted_at: null }]);
  });

  it('a scan job with the wrong scope finds nothing and changes nothing', async () => {
    const quarantined = await attach(a, aReservation, png(4));
    const outcome = await scanAttachment(
      { db: worker, store, scanner: fakeScanner(), logger: silent, now: () => clock.now() },
      b.scope,
      quarantined.id,
      { number: 0, last: false },
    );
    expect(outcome).toBe('skipped');
    const { rows } = await owner.query('SELECT scan_status FROM reservation_attachment WHERE id = $1', [
      quarantined.id,
    ]);
    expect(rows).toEqual([{ scan_status: 'quarantined' }]);
  });

  it('the application login cannot hard-delete attachment rows', async () => {
    const app = new Client({ connectionString: tdb.appUrl });
    await app.connect();
    try {
      await expect(app.query('DELETE FROM reservation_attachment')).rejects.toThrow(/permission denied/);
    } finally {
      await app.end();
    }
  });
});

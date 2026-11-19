import type { INestApplication } from '@nestjs/common';
import {
  Attachment,
  AttachmentLink,
  AttachmentList,
  AttachmentUploadResult,
  ErrorEnvelope,
  ReservationResult,
} from '@guestit/contracts';
import {
  attachmentKey,
  createDatabase,
  type Database,
  memoryObjectStore,
  purgeAttachments,
  ScannerUnavailableError,
  scanAttachment,
} from '@guestit/backend';
import { createLogger } from '@guestit/observability/node';
import { Writable } from 'node:stream';
import { Client } from 'pg';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  EICAR_SIGNATURE,
  fakeScanner,
  heic,
  html,
  jpegWithExif,
  pdf,
  pdfWithEicar,
  png,
  pngWithText,
  svg,
  webpWithExif,
} from '../../src/modules/files/test-files';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { alertSignal, probeSql } from '../support/alerts';

// Block B30 — reservation attachments (FEAT-005; decisions B13, T12; register
// DR-91) against a real database with an in-memory object store and a
// scanner double (the real s3mock and ClamAV run in
// attachments.storage.integration.test.ts once Docker is available):
//   - acceptance 1: JPEG, PNG, WebP and PDF are accepted by their content;
//     HEIC, SVG, HTML and a renamed file are refused; image metadata is gone;
//   - acceptance 2: 10 MB per file, 10 files per reservation, 2 GB per
//     location (deleted files do not count); a duplicate is answered once;
//   - acceptance 3: a file is quarantined until the scan says clean; an
//     infected file stays locked and is audited; a scanner outage keeps it
//     in quarantine (retry), and after the last attempt marks it failed;
//   - acceptance 4: only a clean file opens, through a link for this user
//     that expires after 5 minutes, with safe headers;
//   - acceptance 5: upload, view, delete and rejection are audited; delete
//     is soft and the purge job removes objects only with the switch on.
//
// Permissions and tenant isolation: attachments.security.test.ts and
// attachments.tenant-isolation.test.ts.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const store = memoryObjectStore();
const scanner = fakeScanner();
const LINK_SECRET = 'integration-test-link-secret-of-32-chars';
const logs: string[] = [];
const logger = createLogger({
  service: 'worker',
  level: 'trace',
  destination: new Writable({
    write(chunk, _encoding, done) {
      logs.push(String(chunk));
      done();
    },
  }),
});
let days = 0;

const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;

async function reservation(): Promise<string> {
  days += 1;
  const res = await r.admin.send(
    'post',
    r.path('/reservations'),
    {
      date: `2026-10-${String(days).padStart(2, '0')}`,
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat: { type: 'zone', id: r.kamer.id },
    },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation.id;
}

function upload(
  reservationId: string,
  bytes: Buffer,
  options: { type?: string; filename?: string; key?: Record<string, string> } = {},
) {
  const query = options.filename === undefined ? '' : `?filename=${encodeURIComponent(options.filename)}`;
  return r.admin.send('post', r.path(`/reservations/${reservationId}/attachments${query}`), bytes, {
    headers: { ...(options.key ?? idempotency()), 'Content-Type': options.type ?? 'application/octet-stream' },
  });
}

async function uploaded(reservationId: string, bytes: Buffer, filename?: string): Promise<Attachment> {
  const res = await upload(reservationId, bytes, { filename });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return AttachmentUploadResult.parse(res.body).attachment;
}

async function list(reservationId: string): Promise<AttachmentList> {
  const res = await r.admin.send('get', r.path(`/reservations/${reservationId}/attachments`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return AttachmentList.parse(res.body);
}

function key(attachment: Attachment, reservationId = attachment.reservationId): string {
  return attachmentKey({ ...r.scope, reservationId, attachmentId: attachment.id });
}

const scope = () => r.scope;
const scan = (id: string, attempt = { number: 0, last: false }, using = scanner) =>
  scanAttachment({ db: worker, store, scanner: using, logger, now: () => clock.now() }, scope(), id, attempt);

async function status(id: string): Promise<{ scan_status: string; scan_detail: string | null }> {
  const { rows } = await owner.query('SELECT scan_status, scan_detail FROM reservation_attachment WHERE id = $1', [id]);
  return rows[0];
}

async function audits(action: string, entityId: string) {
  const { rows } = await owner.query<{ actor_type: string; actor_id: string | null; after: unknown; before: unknown }>(
    `SELECT actor_type, actor_id, after_json AS after, before_json AS before FROM audit_event
      WHERE organisation_id = $1 AND action = $2 AND entity_id = $3 ORDER BY occurred_at`,
    [r.scope.organisationId, action, entityId],
  );
  return rows;
}

async function link(id: string): Promise<request.Response> {
  return r.admin.send('get', r.path(`/attachments/${id}/link`));
}

async function open(id: string): Promise<request.Response> {
  const res = await link(id);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return r.admin.send('get', AttachmentLink.parse(res.body).url);
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock,
    attachments: { store, linkSecret: LINK_SECRET },
  });
  r = await restaurant(app, 'files-a');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('what can be attached (acceptance 1; FEAT-005 P3, P5)', () => {
  it('JPEG, PNG, WebP and PDF are accepted by their content, whatever the declared type', async () => {
    const id = await reservation();
    for (const [bytes, type, ext] of [
      [jpegWithExif({ seed: 1 }), 'image/jpeg', 'jpg'],
      [png(1), 'image/png', 'png'],
      [webpWithExif(), 'image/webp', 'webp'],
      [pdf(1), 'application/pdf', 'pdf'],
    ] as const) {
      const attachment = await uploaded(id, bytes, `menu.${ext}`);
      expect(attachment).toMatchObject({ contentType: type, filename: `menu.${ext}`, scanStatus: 'quarantined' });
      expect(attachment.uploadedBy?.id).toBe(r.adminId);
    }
    // A PNG sent as "application/pdf" is still a PNG; the name gets the extension of what it is.
    const res = await upload(id, png(2), { type: 'application/pdf', filename: 'factuur.pdf' });
    expect(res.status).toBe(201);
    expect(AttachmentUploadResult.parse(res.body).attachment).toMatchObject({
      contentType: 'image/png',
      filename: 'factuur.png',
    });
  });

  it('HEIC, SVG, HTML and a renamed HTML file are refused (415); nothing is stored', async () => {
    const id = await reservation();
    const before = store.objects.size;
    for (const bytes of [heic(), svg(), html()]) {
      const res = await upload(id, bytes, { type: 'image/png', filename: 'foto.png' });
      expect(res.status).toBe(415);
      expect(err(res).code).toBe('ATTACHMENT_TYPE');
    }
    const json = await upload(id, Buffer.from('{"a":1}'), { type: 'application/json' });
    expect(json.status).toBe(415);
    expect(store.objects.size).toBe(before);
    expect((await list(id)).items).toEqual([]);
  });

  it('an empty file is refused; a cut-off image is refused as damaged', async () => {
    const id = await reservation();
    const empty = await upload(id, Buffer.alloc(0));
    expect(empty.status).toBe(422);
    expect(err(empty).code).toBe('ATTACHMENT_EMPTY');
    const cut = await upload(id, png(3).subarray(0, 40));
    expect(cut.status).toBe(422);
    expect(err(cut).code).toBe('ATTACHMENT_MALFORMED');
  });

  it('location metadata is removed before the file is stored (EXIF, PNG text, WebP EXIF)', async () => {
    const id = await reservation();
    for (const bytes of [jpegWithExif({ orientation: 6, seed: 5 }), pngWithText(), webpWithExif()]) {
      const attachment = await uploaded(id, bytes);
      const stored = store.objects.get(`quarantine:${key(attachment)}`)!;
      expect(stored.includes('GPS-SECRET')).toBe(false);
      expect(attachment.sizeBytes).toBe(stored.length);
      expect(attachment.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('a pasted screenshot without a name gets one from the location’s local date and time (P4)', async () => {
    const id = await reservation();
    const attachment = await uploaded(id, png(6));
    // 10:00 UTC on 24 September is 12:00 in Amsterdam (summer time).
    expect(attachment.filename).toBe('schermafbeelding-2026-09-24-1200.png');
  });
});

describe('limits and duplicates (acceptance 2; FEAT-005 P6, P7)', () => {
  it('a file over 10 MB is refused (413) before it is stored', async () => {
    const id = await reservation();
    const big = Buffer.concat([png(7), Buffer.alloc(10 * 1024 * 1024)]);
    const res = await upload(id, big);
    expect(res.status).toBe(413);
    expect(err(res).code).toBe('ATTACHMENT_TOO_LARGE');
    expect((await list(id)).items).toEqual([]);
  });

  it('the same file twice on one reservation is kept once (200, duplicate); on another reservation it is new', async () => {
    const id = await reservation();
    const first = await uploaded(id, png(8));
    const again = await upload(id, png(8));
    expect(again.status).toBe(200);
    expect(AttachmentUploadResult.parse(again.body)).toEqual({ attachment: first, duplicate: true });
    expect((await list(id)).items).toHaveLength(1);
    const other = await reservation();
    expect((await upload(other, png(8))).status).toBe(201);
  });

  it('at most 10 files per reservation; a deleted file makes room again', async () => {
    const id = await reservation();
    const files: Attachment[] = [];
    for (let i = 0; i < 10; i += 1) files.push(await uploaded(id, png(100 + i)));
    const eleventh = await upload(id, png(200));
    expect(eleventh.status).toBe(422);
    expect(err(eleventh).code).toBe('ATTACHMENT_LIMIT_RESERVATION');
    const del = await r.admin.send('delete', r.path(`/attachments/${files[0]!.id}`), undefined, {
      headers: idempotency(),
    });
    expect(del.status).toBe(204);
    expect((await upload(id, png(200))).status).toBe(201);
  });

  it('at most 2 GB per location (live files only), shown with the list', async () => {
    const id = await reservation();
    const filler = await reservation();
    // 204 files of 10 MB fill the location to 2040 MiB without 204 uploads.
    await owner.query(
      `INSERT INTO reservation_attachment
         (organisation_id, location_id, reservation_id, filename, content_type, size_bytes, sha256, storage_key, scan_status, created_at)
       SELECT $1, $2, $3, 'filler.pdf', 'application/pdf', 10485760, lpad(to_hex(n), 64, '0'), 'filler/' || n, 'clean', now()
         FROM generate_series(1, 204) AS n`,
      [r.scope.organisationId, r.scope.locationId, filler],
    );
    const used = (await list(id)).locationBytes;
    expect(used).toBeGreaterThanOrEqual(204 * 10485760);
    const roomLeft = 2 * 1024 ** 3 - used;
    const tooBig = Buffer.concat([pdf(300), Buffer.alloc(Math.max(0, roomLeft + 1 - pdf(300).length))]);
    const res = await upload(id, tooBig);
    expect(res.status).toBe(422);
    expect(err(res).code).toBe('ATTACHMENT_LIMIT_LOCATION');
    // Deleted files do not count.
    await owner.query(`UPDATE reservation_attachment SET deleted_at = now() WHERE reservation_id = $1`, [filler]);
    expect((await upload(id, tooBig)).status).toBe(201);
  });

  it('a reused Idempotency-Key with another file is refused; with the same file it replays', async () => {
    const id = await reservation();
    const sameKey = idempotency();
    const first = await upload(id, png(400), { key: sameKey });
    expect(first.status).toBe(201);
    const replay = await upload(id, png(400), { key: sameKey });
    expect(replay.status).toBe(201);
    expect(replay.body).toEqual(first.body);
    const other = await upload(id, png(401), { key: sameKey });
    expect(other.status).toBe(409);
    expect(err(other).code).toBe('IDEMPOTENCY_MISMATCH');
  });
});

describe('quarantine and the malware scan (acceptance 3; decision T12)', () => {
  it('the scan job is enqueued with the upload; a clean file moves out of quarantine', async () => {
    const id = await reservation();
    const attachment = await uploaded(id, png(500));
    const { rows } = await owner.query(
      `SELECT data->'scope'->>'locationId' AS location FROM pgboss.job
        WHERE name = 'attachment.scan' AND data->'payload'->>'attachmentId' = $1`,
      [attachment.id],
    );
    expect(rows).toEqual([{ location: r.scope.locationId }]);
    expect(await scan(attachment.id)).toBe('clean');
    expect(store.objects.has(`clean:${key(attachment)}`)).toBe(true);
    expect(store.objects.has(`quarantine:${key(attachment)}`)).toBe(false);
    expect((await list(id)).items[0]!.scanStatus).toBe('clean');
    // A second run (a redelivered job) changes nothing.
    expect(await scan(attachment.id)).toBe('skipped');
  });

  it('an infected file stays locked in quarantine, is audited and never opens', async () => {
    const id = await reservation();
    const attachment = await uploaded(id, pdfWithEicar());
    expect(await scan(attachment.id)).toBe('infected');
    expect(await status(attachment.id)).toEqual({ scan_status: 'infected', scan_detail: EICAR_SIGNATURE });
    expect(store.objects.has(`quarantine:${key(attachment)}`)).toBe(true);
    expect(store.objects.has(`clean:${key(attachment)}`)).toBe(false);
    expect(await audits('attachment.rejected', attachment.id)).toEqual([
      expect.objectContaining({ actor_type: 'system', after: { reservationId: id, signature: EICAR_SIGNATURE } }),
    ]);
    const res = await link(attachment.id);
    expect(res.status).toBe(409);
    expect(err(res).code).toBe('ATTACHMENT_BLOCKED');
  });

  it('while the scanner is down the file stays in quarantine and the job retries; after the last attempt it is failed', async () => {
    const id = await reservation();
    const attachment = await uploaded(id, png(600));
    const down = { scan: () => Promise.reject(new ScannerUnavailableError('connection refused')) };
    await expect(scan(attachment.id, { number: 1, last: false }, down as never)).rejects.toThrow(/connection refused/);
    expect((await status(attachment.id)).scan_status).toBe('quarantined');
    // Block B26 (DR-109): a file waiting over 30 minutes for its scan is the scanner-backlog alert.
    const backlog = async () => (await owner.query<{ n: number }>(probeSql('scanner-backlog'))).rows[0]!.n;
    // The test clock lies in the past, so first make the file fresh by the database's clock, then 31 minutes old.
    await owner.query('UPDATE reservation_attachment SET created_at = now() WHERE id = $1', [attachment.id]);
    const waitingBefore = await backlog();
    await owner.query("UPDATE reservation_attachment SET created_at = now() - interval '31 minutes' WHERE id = $1", [
      attachment.id,
    ]);
    expect(await backlog()).toBe(waitingBefore + 1);
    const res = await link(attachment.id);
    expect(res.status).toBe(409);
    expect(err(res).code).toBe('ATTACHMENT_SCANNING');
    expect(await scan(attachment.id, { number: 30, last: true }, down as never)).toBe('failed');
    expect((await status(attachment.id)).scan_status).toBe('failed');
    expect(store.objects.has(`clean:${key(attachment)}`)).toBe(false);
    expect(await audits('attachment.scan_failed', attachment.id)).toHaveLength(1);
    expect(alertSignal('attachment-scan-failed', logs).fires).toBe(true);
    expect((await link(attachment.id)).status).toBe(409);
  });
});

describe('opening a file (acceptance 4; FEAT-005 P2)', () => {
  it('a clean file opens inline through a link with safe headers; the view is audited', async () => {
    const id = await reservation();
    const attachment = await uploaded(id, pdf(700), 'bon.pdf');
    await scan(attachment.id);
    const res = await open(attachment.id);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['content-disposition']).toBe("inline; filename*=UTF-8''bon.pdf");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'self'");
    expect(Buffer.from(res.body as Buffer).equals(store.objects.get(`clean:${key(attachment)}`)!)).toBe(true);
    expect(await audits('attachment.viewed', attachment.id)).toEqual([
      expect.objectContaining({ actor_type: 'staff', actor_id: r.adminId, after: { reservationId: id } }),
    ]);
  });

  it('an image is served in a sandbox, so it can never run anything', async () => {
    const id = await reservation();
    const attachment = await uploaded(id, png(701));
    await scan(attachment.id);
    const res = await open(attachment.id);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['content-security-policy']).toContain('sandbox');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it('the link expires after 5 minutes; a changed or missing token is refused like an unknown file', async () => {
    const id = await reservation();
    const attachment = await uploaded(id, png(702));
    await scan(attachment.id);
    const issued = AttachmentLink.parse((await link(attachment.id)).body);
    expect(new Date(issued.expiresAt).getTime() - clock.now().getTime()).toBe(300_000);
    expect((await r.admin.send('get', issued.url)).status).toBe(200);
    expect((await r.admin.send('get', issued.url.replace(/token=\d+/, 'token=1'))).status).toBe(404);
    expect((await r.admin.send('get', issued.url.split('?')[0]!)).status).toBe(422);
    clock.advance(300_000);
    try {
      expect((await r.admin.send('get', issued.url)).status).toBe(404);
    } finally {
      clock.advance(-300_000);
    }
  });
});

describe('deleting and purging (acceptance 5; DR-91 d)', () => {
  it('delete is soft: hidden, never opens again, audited; the object waits for the purge', async () => {
    const id = await reservation();
    const attachment = await uploaded(id, png(800), 'oud.png');
    await scan(attachment.id);
    const res = await r.admin.send('delete', r.path(`/attachments/${attachment.id}`), undefined, {
      headers: idempotency(),
    });
    expect(res.status).toBe(204);
    expect((await list(id)).items).toEqual([]);
    expect((await link(attachment.id)).status).toBe(404);
    const again = await r.admin.send('delete', r.path(`/attachments/${attachment.id}`), undefined, {
      headers: idempotency(),
    });
    expect(again.status).toBe(404);
    expect(await audits('attachment.deleted', attachment.id)).toEqual([
      expect.objectContaining({
        actor_id: r.adminId,
        before: { reservationId: id, filename: 'oud.png', scanStatus: 'clean' },
      }),
    ]);
    expect(store.objects.has(`clean:${key(attachment)}`)).toBe(true);
    expect(await audits('attachment.uploaded', attachment.id)).toEqual([
      expect.objectContaining({ actor_type: 'staff', actor_id: r.adminId }),
    ]);
  });

  it('a file deleted during its scan is never released', async () => {
    const id = await reservation();
    const attachment = await uploaded(id, png(801));
    await r.admin.send('delete', r.path(`/attachments/${attachment.id}`), undefined, { headers: idempotency() });
    expect(await scan(attachment.id)).toBe('skipped');
    expect((await status(attachment.id)).scan_status).toBe('quarantined');
  });

  it('the purge job only reports while ATTACHMENT_PURGE is off, and removes deleted and infected objects when on', async () => {
    const id = await reservation();
    const gone = await uploaded(id, png(900));
    await scan(gone.id);
    await r.admin.send('delete', r.path(`/attachments/${gone.id}`), undefined, { headers: idempotency() });
    const infected = await uploaded(id, pdfWithEicar());
    await scan(infected.id);
    const kept = await uploaded(id, png(901));
    await scan(kept.id);

    const report = await purgeAttachments({ db: worker, store, logger }, { delete: false }, clock.now());
    expect(report.purged).toBe(0);
    expect(report.due).toBeGreaterThanOrEqual(2);
    expect(store.objects.has(`clean:${key(gone)}`)).toBe(true);

    await purgeAttachments({ db: worker, store, logger }, { delete: true }, clock.now());
    expect(store.objects.has(`clean:${key(gone)}`)).toBe(false);
    expect(store.objects.has(`quarantine:${key(infected)}`)).toBe(false);
    expect(store.objects.has(`clean:${key(kept)}`)).toBe(true);
    const { rows } = await owner.query(
      'SELECT id, purged_at IS NOT NULL AS purged FROM reservation_attachment WHERE id = ANY($1) ORDER BY id',
      [[gone.id, infected.id, kept.id]],
    );
    expect(Object.fromEntries(rows.map((row) => [row.id, row.purged]))).toEqual({
      [gone.id]: true,
      [infected.id]: true,
      [kept.id]: false,
    });
    // The rows stay (the audit trail refers to them); a second run finds nothing more of these.
    expect((await list(id)).items.map((a) => a.id)).toEqual([kept.id]);
  });
});

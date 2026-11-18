import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import type { INestApplication } from '@nestjs/common';
import { AttachmentLink, AttachmentList, AttachmentUploadResult, ErrorEnvelope } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore, scanAttachment } from '@guestit/backend';
import { createLogger } from '@guestit/observability/node';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { fakeScanner, html, png } from '../../src/modules/files/test-files';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { newReservation, sendFile } from './attachments-setup';

// Block B30 contract tests: every answer of the attachment endpoints parses
// with its Zod schema (or the error envelope), and its status and media type
// are declared in the OpenAPI document.

type Operation = { responses: Record<string, { content?: Record<string, unknown> }> };
const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, Operation>>;
};
const BASE = '/orgs/{orgId}/locations/{locationId}';

let tdb: TestDatabase;
let app: INestApplication;
let worker: Database;
let r: Restaurant;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));

function check(res: request.Response, method: string, path: string, schema: z.ZodType | null): void {
  const declared = doc.paths[`${BASE}${path}`]?.[method]?.responses ?? {};
  expect(Object.keys(declared), `${method.toUpperCase()} ${path} declares ${res.status}`).toContain(String(res.status));
  if (res.status === 204) return;
  if (res.status >= 300) {
    expect(ErrorEnvelope.safeParse(res.body).success, JSON.stringify(res.body)).toBe(true);
    return;
  }
  if (schema) {
    expect(schema.safeParse(res.body).success, JSON.stringify(res.body)).toBe(true);
  } else {
    const type = String(res.headers['content-type']).split(';')[0]!;
    expect(Object.keys(declared[String(res.status)]?.content ?? {})).toContain(type);
  }
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock,
    attachments: { store, linkSecret: 'contract-test-link-secret-of-32-chars!' },
  });
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
  r = await restaurant(app, 'files-contract');
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await app?.close();
  await tdb?.stop();
});

describe('attachment endpoints match the contract', () => {
  it('upload, duplicate, refusals, list, link, content and delete', async () => {
    const id = await newReservation(r);
    const files = `/reservations/${id}/attachments`;
    const filesDoc = '/reservations/{reservationId}/attachments';
    const created = await sendFile(r.admin, r.path(files), png(1));
    check(created, 'post', filesDoc, AttachmentUploadResult);
    check(await sendFile(r.admin, r.path(files), png(1)), 'post', filesDoc, AttachmentUploadResult);
    check(await sendFile(r.admin, r.path(files), html(), { type: 'image/png' }), 'post', filesDoc, null);
    check(await sendFile(r.admin, r.path(files), Buffer.alloc(0)), 'post', filesDoc, null);
    check(await r.admin.send('get', r.path(files)), 'get', filesDoc, AttachmentList);

    const attachment = AttachmentUploadResult.parse(created.body).attachment;
    const linkDoc = '/attachments/{attachmentId}/link';
    check(await r.admin.send('get', r.path(`/attachments/${attachment.id}/link`)), 'get', linkDoc, AttachmentLink);
    await scanAttachment(
      {
        db: worker,
        store,
        scanner: fakeScanner(),
        logger: createLogger({
          service: 'worker',
          level: 'fatal',
          destination: new Writable({ write: (_c, _e, d) => d() }),
        }),
        now: () => clock.now(),
      },
      r.scope,
      attachment.id,
      { number: 0, last: false },
    );
    const link = await r.admin.send('get', r.path(`/attachments/${attachment.id}/link`));
    check(link, 'get', linkDoc, AttachmentLink);
    const contentDoc = '/attachments/{attachmentId}/content';
    check(await r.admin.send('get', AttachmentLink.parse(link.body).url), 'get', contentDoc, null);
    check(await r.admin.send('get', r.path(`/attachments/${attachment.id}/content`)), 'get', contentDoc, null);

    const deleteDoc = '/attachments/{attachmentId}';
    const del = () =>
      r.admin.send('delete', r.path(`/attachments/${attachment.id}`), undefined, { headers: idempotency() });
    check(await del(), 'delete', deleteDoc, null);
    check(await del(), 'delete', deleteDoc, null);
  });
});

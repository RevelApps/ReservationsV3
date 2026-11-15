import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, WaitlistEntry, WaitlistList, WaitlistResult } from '@guestit/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B17 contract tests, one per waitlist endpoint: every answer parses
// with its Zod schema and its status is declared in the OpenAPI document.

const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
};

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));
const base = '/orgs/{orgId}/locations/{locationId}/waitlist';
const entry = `${base}/{entryId}`;

function check(res: request.Response, method: string, path: string, schema: z.ZodType): void {
  const declared = Object.keys(doc.paths[path]?.[method]?.responses ?? {});
  expect(declared, `${method} ${path} declares ${res.status}`).toContain(String(res.status));
  const parsed = (res.status < 300 ? schema : ErrorEnvelope).safeParse(res.body);
  expect(parsed.success, `${method} ${path} ${res.status}: ${JSON.stringify(res.body)}`).toBe(true);
}

const post = (path: string, body: object = {}) => r.admin.send('post', r.path(path), body, { headers: idempotency() });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'waitlist-contract');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('waitlist endpoints match the contract', () => {
  it('list, add, change, offer, answer, convert and remove', async () => {
    check(await r.admin.send('get', r.path('/waitlist?businessDate=2026-09-24')), 'get', base, WaitlistList);
    check(await r.admin.send('get', r.path('/waitlist?businessDate=x')), 'get', base, WaitlistList);
    const added = await post('/waitlist', { name: 'Gast', phone: '0612345678', partySize: 2 });
    check(added, 'post', base, WaitlistEntry);
    check(await post('/waitlist', { name: '', partySize: 2 }), 'post', base, WaitlistEntry);
    const id = WaitlistEntry.parse(added.body).id;
    check(
      await r.admin.send(
        'patch',
        r.path(`/waitlist/${id}`),
        { version: 1, patch: { priority: 'high' } },
        { headers: idempotency() },
      ),
      'patch',
      entry,
      WaitlistEntry,
    );
    check(
      await r.admin.send(
        'patch',
        r.path(`/waitlist/${id}`),
        { version: 1, patch: { priority: 'normal' } },
        { headers: idempotency() },
      ),
      'patch',
      entry,
      WaitlistEntry,
    );
    check(await post(`/waitlist/${id}/answer`, { answer: 'accepted' }), 'post', `${entry}/answer`, WaitlistResult);
    check(await post(`/waitlist/${id}/offer`), 'post', `${entry}/offer`, WaitlistEntry);
    check(await post(`/waitlist/${id}/answer`, { answer: 'declined' }), 'post', `${entry}/answer`, WaitlistResult);
    check(await post(`/waitlist/${id}/convert`, { time: '15:00' }), 'post', `${entry}/convert`, WaitlistResult);
    check(await post(`/waitlist/${id}/convert`, { time: '21:00' }), 'post', `${entry}/convert`, WaitlistResult);
    const other = WaitlistEntry.parse((await post('/waitlist', { name: 'Ander', partySize: 2 })).body);
    check(await post(`/waitlist/${other.id}/remove`), 'post', `${entry}/remove`, WaitlistEntry);
    check(await post(`/waitlist/${id}/remove`), 'post', `${entry}/remove`, WaitlistEntry);
  });
});

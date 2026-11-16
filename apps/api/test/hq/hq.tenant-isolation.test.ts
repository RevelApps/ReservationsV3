import type { INestApplication } from '@nestjs/common';
import { HqDay, PublicLocation, SiblingLinks } from '@guestit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp, TestCaptcha } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B22c: HQ sees its own organisation only (three locks). Another
// organisation's day list, week strip and sibling links are 404; this
// organisation's list never shows another's bookings or locations; the
// public page suggests only locations of its own organisation; a sibling
// change cannot hide another organisation's location.

let tdb: TestDatabase;
let app: INestApplication;
let a: Restaurant;
let b: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const DATE = '2026-09-28';

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, captcha: new TestCaptcha() });
  a = await restaurant(app, 'hq-iso-a');
  b = await restaurant(app, 'hq-iso-b');
  const booked = await a.admin.send(
    'post',
    a.path('/reservations'),
    {
      date: DATE,
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat: { type: 'zone', id: a.kamer.id },
      guest: { name: 'Gast A' },
    },
    { headers: idempotency() },
  );
  expect(booked.status, JSON.stringify(booked.body)).toBe(201);
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('HQ isolation', () => {
  it("another organisation's HQ routes are 404", async () => {
    const crossed = `/orgs/${a.scope.organisationId}`;
    for (const path of [`/reservations?businessDate=${DATE}`, `/reservations/week?from=${DATE}`, '/sibling-links']) {
      expect((await b.admin.send('get', `${crossed}${path}`)).status, path).toBe(404);
    }
    const put = await b.admin.send(
      'put',
      `${crossed}/sibling-links`,
      { enabled: false, hidden: [], version: 0 },
      { headers: idempotency() },
    );
    expect(put.status).toBe(404);
  });

  it("this organisation's list and sibling settings show nothing of another", async () => {
    const day = HqDay.parse(
      (await b.admin.send('get', `/orgs/${b.scope.organisationId}/reservations?businessDate=${DATE}`)).body,
    );
    expect(day.locations.map((l) => l.locationId)).toEqual([b.scope.locationId]);
    expect(day.totals.reservations).toBe(0);
    const links = SiblingLinks.parse((await b.admin.send('get', `/orgs/${b.scope.organisationId}/sibling-links`)).body);
    expect(links.locations.map((l) => l.locationId)).toEqual([b.scope.locationId]);
  });

  it("hiding another organisation's location is refused (422) and changes nothing there", async () => {
    const res = await b.admin.send(
      'put',
      `/orgs/${b.scope.organisationId}/sibling-links`,
      { enabled: true, hidden: [a.scope.locationId], version: 0 },
      { headers: idempotency() },
    );
    expect(res.status).toBe(422);
    const links = SiblingLinks.parse((await a.admin.send('get', `/orgs/${a.scope.organisationId}/sibling-links`)).body);
    expect(links.locations.every((l) => l.shown)).toBe(true);
  });

  it('the public page suggests no location of another organisation', async () => {
    for (const slug of ['pub-hq-iso-a', 'pub-hq-iso-b']) {
      const page = PublicLocation.parse((await request(app.getHttpServer()).get(`/public/book/${slug}`)).body);
      expect(page.siblings, slug).toEqual([]);
    }
  });
});

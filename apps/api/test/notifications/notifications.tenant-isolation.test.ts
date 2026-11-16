import type { INestApplication } from '@nestjs/common';
import { NotificationLog } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B22b: e-mail texts, notifications and manage tokens are per tenant
// (three locks). Another tenant's texts and log are 404 in this tenant's
// scope, this tenant's log never shows another tenant's messages, another
// tenant's text never reaches this tenant's guests, and row-level security
// keeps the rows out of reach.

let tdb: TestDatabase;
let app: INestApplication;
let a: Restaurant;
let b: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const text = (subject: string) => ({ subject, body: 'Beste {name}', version: 0 });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  a = await restaurant(app, 'notify-iso-a');
  b = await restaurant(app, 'notify-iso-b');
  const put = (path: string, body: object) => a.admin.send('put', path, body, { headers: idempotency() });
  expect((await put(a.path('/notification-templates/confirmation/nl'), text('A lokaal'))).status).toBe(200);
  expect(
    (await put(`/orgs/${a.scope.organisationId}/notification-templates/confirmation/nl`, text('A HQ'))).status,
  ).toBe(200);
  const booked = await a.admin.send(
    'post',
    a.path('/reservations'),
    {
      date: '2026-09-28',
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat: { type: 'zone', id: a.kamer.id },
      guest: { name: 'Gast A', email: 'gast-a@example.nl' },
    },
    { headers: idempotency() },
  );
  expect(booked.status, JSON.stringify(booked.body)).toBe(201);
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('notification isolation', () => {
  it("another tenant's texts and log are 404 in this tenant's scope", async () => {
    const crossedOrg = `/orgs/${a.scope.organisationId}`;
    const crossed = `${crossedOrg}/locations/${a.scope.locationId}`;
    const send = (method: 'get' | 'put' | 'delete', path: string, body?: object) =>
      method === 'get' ? b.admin.send('get', path) : b.admin.send(method, path, body ?? {}, { headers: idempotency() });
    for (const [method, path, body] of [
      ['get', `${crossedOrg}/notification-templates`, undefined],
      ['put', `${crossedOrg}/notification-templates/confirmation/nl`, text('X')],
      ['delete', `${crossedOrg}/notification-templates/confirmation/nl`, undefined],
      ['get', `${crossed}/notification-templates`, undefined],
      ['put', `${crossed}/notification-templates/confirmation/nl`, text('X')],
      ['get', `${crossed}/notifications`, undefined],
    ] as const) {
      expect((await send(method, path, body)).status, `${method} ${path}`).toBe(404);
    }
  });

  it("this tenant's log and texts show nothing of another tenant", async () => {
    expect(NotificationLog.parse((await b.admin.send('get', b.path('/notifications'))).body).items).toEqual([]);
    const texts = (await b.admin.send('get', b.path('/notification-templates'))).body.items as {
      key: string;
      locale: string;
      subject: string;
      source: string;
    }[];
    const confirmation = texts.find((t) => t.key === 'confirmation' && t.locale === 'nl')!;
    expect(confirmation.source).toBe('default');
    expect(JSON.stringify(texts)).not.toMatch(/A lokaal|A HQ/);
  });

  it("row-level security hides another tenant's notifications, texts and manage tokens", async () => {
    const client = await appClient(tdb);
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.organisation_id', $1, true), set_config('app.location_id', $2, true)`,
        [b.scope.organisationId, b.scope.locationId],
      );
      for (const table of ['notification', 'notification_template', 'reservation_manage_token']) {
        const seen = await client.query(`SELECT count(*)::int AS n FROM ${table} WHERE organisation_id = $1`, [
          a.scope.organisationId,
        ]);
        expect(seen.rows[0].n, table).toBe(0);
      }
      const changed = await client.query(
        `UPDATE notification_template SET subject = 'overgenomen' WHERE organisation_id = $1`,
        [a.scope.organisationId],
      );
      expect(changed.rowCount).toBe(0);
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  });
});

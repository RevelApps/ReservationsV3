import type { INestApplication } from '@nestjs/common';
import { Offer, OfferList, PhaseList, TagDefinition } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B22a: settings, offers, phases and attribute catalogues are per
// tenant (three locks). Another tenant's settings, HQ offers, phases and
// attributes are 404 in this tenant's scope, an offer or phase of another
// tenant cannot be booked or set, and row-level security keeps the rows
// (and another organisation's HQ defaults) out of reach.

let tdb: TestDatabase;
let app: INestApplication;
let a: Restaurant;
let b: Restaurant;
let aOffer: Offer;
let aHqOffer: Offer;
let aTag: TagDefinition;
let aPhase: string;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const offer = (name: string) => ({
  name,
  description: 'Omschrijving',
  weekdays: [],
  fromTime: null,
  toTime: null,
  minParty: 1,
  maxParty: null,
  validFrom: null,
  validTo: null,
  active: true,
  online: true,
});

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  a = await restaurant(app, 'settings-iso-a');
  b = await restaurant(app, 'settings-iso-b');
  const post = (path: string, body: object) => a.admin.send('post', path, body, { headers: idempotency() });
  aOffer = Offer.parse((await post(a.path('/offers'), offer('A lokaal'))).body);
  aHqOffer = Offer.parse((await post(`/orgs/${a.scope.organisationId}/offers`, offer('A HQ'))).body);
  aTag = TagDefinition.parse(
    (
      await post(a.path('/tags'), {
        kind: 'reservation',
        name: 'A',
        colour: '#000000',
        description: null,
        active: true,
      })
    ).body,
  );
  aPhase = PhaseList.parse((await a.admin.send('get', a.path('/phases'))).body).items[0]!.id;
  const hq = await a.admin.send('get', `/orgs/${a.scope.organisationId}/settings`);
  await a.admin.send(
    'put',
    `/orgs/${a.scope.organisationId}/settings`,
    { ...hq.body, organisationId: undefined, leadMinutes: 333 },
    { headers: idempotency() },
  );
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('settings isolation', () => {
  it("another tenant's settings, offers, phases and attributes are 404 in this tenant's scope", async () => {
    const crossedOrg = `/orgs/${a.scope.organisationId}`;
    const crossed = `${crossedOrg}/locations/${a.scope.locationId}`;
    const send = (method: 'get' | 'put' | 'delete' | 'post', path: string, body?: object) =>
      method === 'get' ? b.admin.send('get', path) : b.admin.send(method, path, body ?? {}, { headers: idempotency() });
    for (const path of [
      `${crossedOrg}/settings`,
      `${crossedOrg}/offers`,
      `${crossed}/settings`,
      `${crossed}/offers`,
      `${crossed}/phases`,
      `${crossed}/tags?kind=reservation`,
    ]) {
      expect((await send('get', path)).status, path).toBe(404);
    }
    // Named in its own scope: another tenant's ids are not found.
    expect(
      (await send('put', b.path(`/offers/${aOffer.id}`), { ...offer('X'), archived: false, version: 1 })).status,
    ).toBe(404);
    expect((await send('put', b.path(`/offers/${aHqOffer.id}/state`), { enabled: false })).status).toBe(404);
    expect((await send('delete', `/orgs/${b.scope.organisationId}/offers/${aHqOffer.id}`)).status).toBe(404);
    expect((await send('delete', b.path(`/tags/${aTag.id}`))).status).toBe(404);
    expect((await send('delete', b.path(`/phases/${aPhase}`))).status).toBe(404);
    // B's own lists do not show A's rows; B's HQ defaults are untouched by A's.
    const offers = OfferList.parse((await send('get', b.path('/offers'))).body).items;
    expect(offers.map((o) => o.id)).not.toContain(aHqOffer.id);
    expect((await send('get', `/orgs/${b.scope.organisationId}/settings`)).body.leadMinutes).toBe(60);
  });

  it("another tenant's offer or phase cannot be booked or set", async () => {
    const res = await b.admin.send(
      'post',
      b.path('/reservations'),
      {
        date: '2026-09-28',
        time: '19:00',
        partySize: 2,
        channel: 'counter',
        seat: { type: 'zone', id: b.kamer.id },
        offerId: aHqOffer.id,
      },
      { headers: idempotency() },
    );
    expect(res.status).toBe(422);
    expect(res.body.error.details).toEqual([{ field: 'offerId', code: 'unknown' }]);
    const ok = await b.admin.send(
      'post',
      b.path('/reservations'),
      { date: '2026-09-28', time: '19:00', partySize: 2, channel: 'counter', seat: { type: 'zone', id: b.kamer.id } },
      { headers: idempotency() },
    );
    const reservation = ok.body.reservation;
    const phase = await b.admin.send(
      'post',
      b.path(`/reservations/${reservation.id}/phase`),
      { phaseId: aPhase, version: reservation.version },
      { headers: idempotency() },
    );
    expect(phase.status).toBe(422);
    expect(phase.body.error.details).toEqual([{ field: 'phaseId', code: 'unknown' }]);
  });

  it("row-level security hides another tenant's settings rows", async () => {
    const client = await appClient(tdb);
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.organisation_id', $1, true), set_config('app.location_id', $2, true)`,
        [b.scope.organisationId, b.scope.locationId],
      );
      for (const [table, column, id] of [
        ['offer', 'id', aOffer.id],
        ['offer', 'id', aHqOffer.id],
        ['tag_definition', 'id', aTag.id],
        ['reservation_phase', 'id', aPhase],
        ['organisation_settings', 'organisation_id', a.scope.organisationId],
      ] as const) {
        const seen = await client.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${column} = $1`, [id]);
        expect(seen.rows[0].n, table).toBe(0);
      }
      const changed = await client.query(`UPDATE offer SET name = 'overgenomen' WHERE id = $1`, [aHqOffer.id]);
      expect(changed.rowCount).toBe(0);
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  });
});

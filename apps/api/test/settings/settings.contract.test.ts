import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  LocationSettings,
  Offer,
  OfferList,
  OrganisationSettings,
  Phase,
  PhaseList,
  Reservation,
  ReservationResult,
  TagDefinition,
  TagList,
} from '@guestit/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B22a contract tests, one per endpoint: every answer parses with its Zod
// schema and its status is declared in the OpenAPI document.

const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
};

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));
const Empty = z.unknown();

function check(res: request.Response, method: string, template: string, schema: z.ZodType): void {
  const declared = Object.keys(doc.paths[template]?.[method]?.responses ?? {});
  expect(declared, `${method} ${template} declares ${res.status}`).toContain(String(res.status));
  if (res.status === 204) return;
  const parsed = (res.status < 300 ? schema : ErrorEnvelope).safeParse(res.body);
  expect(parsed.success, `${method} ${template} ${res.status}: ${JSON.stringify(res.body)}`).toBe(true);
}

const L = '/orgs/{orgId}/locations/{locationId}';
const O = '/orgs/{orgId}';
const org = (suffix: string) => `/orgs/${r.scope.organisationId}${suffix}`;
const send = (method: 'get' | 'post' | 'put' | 'delete', path: string, body: object = {}) =>
  method === 'get' ? r.admin.send('get', path) : r.admin.send(method, path, body, { headers: idempotency() });
const offerBody = {
  name: 'Aanbod',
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
};

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'settings-contract');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('settings endpoints match the contract', () => {
  it('HQ and location settings', async () => {
    const hq = await send('get', org('/settings'));
    check(hq, 'get', `${O}/settings`, OrganisationSettings);
    const { organisationId: _o, ...hqBody } = OrganisationSettings.parse(hq.body);
    check(
      await send('put', org('/settings'), { ...hqBody, leadMinutes: 90 }),
      'put',
      `${O}/settings`,
      OrganisationSettings,
    );
    check(
      await send('put', org('/settings'), { ...hqBody, version: 99 }),
      'put',
      `${O}/settings`,
      OrganisationSettings,
    );
    check(
      await send('put', org('/settings'), { ...hqBody, leadMinutes: -1 }),
      'put',
      `${O}/settings`,
      OrganisationSettings,
    );

    const local = await send('get', r.path('/settings'));
    check(local, 'get', `${L}/settings`, LocationSettings);
    const { locationId: _l, inherited: _i, ...rest } = LocationSettings.parse(local.body);
    const overrides = {
      leadMinutes: 30,
      horizonDays: null,
      onlineMaxParty: null,
      cancelHours: null,
      widgetStyle: null,
      widgetAccent: null,
      widgetHeadings: null,
      widgetCorners: null,
    };
    check(await send('put', r.path('/settings'), { ...rest, overrides }), 'put', `${L}/settings`, LocationSettings);
    check(
      await send('put', r.path('/settings'), { ...rest, overrides, version: 99 }),
      'put',
      `${L}/settings`,
      LocationSettings,
    );
  });

  it('offers at HQ and at the location', async () => {
    const hqCreated = await send('post', org('/offers'), offerBody);
    check(hqCreated, 'post', `${O}/offers`, Offer);
    const house = Offer.parse(hqCreated.body);
    check(await send('get', org('/offers')), 'get', `${O}/offers`, OfferList);
    check(
      await send('put', org(`/offers/${house.id}`), { ...offerBody, archived: false, version: house.version }),
      'put',
      `${O}/offers/{offerId}`,
      Offer,
    );
    check(
      await send('put', r.path(`/offers/${house.id}/state`), { enabled: false }),
      'put',
      `${L}/offers/{offerId}/state`,
      Offer,
    );

    const created = await send('post', r.path('/offers'), offerBody);
    check(created, 'post', `${L}/offers`, Offer);
    const own = Offer.parse(created.body);
    check(await send('get', r.path('/offers')), 'get', `${L}/offers`, OfferList);
    check(
      await send('put', r.path(`/offers/${own.id}`), { ...offerBody, archived: true, version: own.version }),
      'put',
      `${L}/offers/{offerId}`,
      Offer,
    );
    check(await send('post', r.path('/offers'), { ...offerBody, minParty: 0 }), 'post', `${L}/offers`, Offer);
    check(await send('delete', r.path(`/offers/${own.id}`)), 'delete', `${L}/offers/{offerId}`, Empty);
    check(await send('delete', org(`/offers/${house.id}`)), 'delete', `${O}/offers/{offerId}`, Empty);
  });

  it('phases, the phase of a reservation, and attributes', async () => {
    const list = await send('get', r.path('/phases'));
    check(list, 'get', `${L}/phases`, PhaseList);
    const created = await send('post', r.path('/phases'), {
      stage: 'seated',
      icon: 'bowl',
      name: 'Amuse',
      description: null,
      active: true,
    });
    check(created, 'post', `${L}/phases`, Phase);
    const phase = Phase.parse(created.body);
    check(
      await send('put', r.path(`/phases/${phase.id}`), {
        ...phase,
        id: undefined,
        position: undefined,
        usage: undefined,
        name: 'Amuse bouche',
      }),
      'put',
      `${L}/phases/{phaseId}`,
      Phase,
    );
    const ids = PhaseList.parse((await send('get', r.path('/phases'))).body).items.map((p) => p.id);
    check(await send('put', r.path('/phases/order'), { ids }), 'put', `${L}/phases/order`, PhaseList);

    const booked = await send('post', r.path('/reservations'), {
      date: '2026-09-28',
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat: { type: 'zone', id: r.kamer.id },
    });
    const reservation = ReservationResult.parse(booked.body).reservation;
    const set = await send('post', r.path(`/reservations/${reservation.id}/phase`), {
      phaseId: phase.id,
      version: reservation.version,
    });
    check(set, 'post', `${L}/reservations/{reservationId}/phase`, Reservation);
    check(
      await send('post', r.path(`/reservations/${reservation.id}/phase`), { phaseId: phase.id, version: 1 }),
      'post',
      `${L}/reservations/{reservationId}/phase`,
      Reservation,
    );
    check(await send('delete', r.path(`/phases/${phase.id}`)), 'delete', `${L}/phases/{phaseId}`, Empty);

    const tag = await send('post', r.path('/tags'), {
      kind: 'guest',
      name: 'Vaste gast',
      colour: '#123456',
      description: null,
      active: true,
    });
    check(tag, 'post', `${L}/tags`, TagDefinition);
    const t = TagDefinition.parse(tag.body);
    check(await send('get', r.path('/tags?kind=guest')), 'get', `${L}/tags`, TagList);
    check(
      await send('put', r.path(`/tags/${t.id}`), {
        name: 'Stamgast',
        colour: t.colour,
        description: null,
        active: true,
        version: t.version,
      }),
      'put',
      `${L}/tags/{tagId}`,
      TagDefinition,
    );
    check(await send('delete', r.path(`/tags/${t.id}`)), 'delete', `${L}/tags/{tagId}`, Empty);
  });
});

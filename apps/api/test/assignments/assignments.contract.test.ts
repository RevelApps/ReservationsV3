import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  FeasibleList,
  Reservation,
  ReservationList,
  ReservationResult,
  WalkInOptions,
} from '@guestit/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';

// Block B18 contract tests, one per endpoint: every answer parses with its Zod
// schema and its status is declared in the OpenAPI document.

const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
};

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T17:32:00.000Z'));
const base = '/orgs/{orgId}/locations/{locationId}';

function check(res: request.Response, method: string, path: string, schema: z.ZodType): void {
  const declared = Object.keys(doc.paths[`${base}${path}`]?.[method]?.responses ?? {});
  expect(declared, `${method} ${path} declares ${res.status}`).toContain(String(res.status));
  const parsed = (res.status < 300 ? schema : ErrorEnvelope).safeParse(res.body);
  expect(parsed.success, `${method} ${path} ${res.status}: ${JSON.stringify(res.body)}`).toBe(true);
}

const post = (path: string, body: object = {}) => r.admin.send('post', r.path(path), body, { headers: idempotency() });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'assign-contract');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('assignment and walk-in endpoints match the contract', () => {
  it('valid seats, lock, unlock, the work list, walk-in options and walk-ins', async () => {
    const created = await post('/reservations', {
      date: '2026-09-28',
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat: { type: 'table', id: r.k1.id },
    });
    const booked = ReservationResult.parse(created.body).reservation;
    check(
      await post('/assignments/feasible', { reservationId: booked.id }),
      'post',
      '/assignments/feasible',
      FeasibleList,
    );
    check(await post('/assignments/feasible', { reservationId: 'x' }), 'post', '/assignments/feasible', FeasibleList);
    const lockPath = '/assignments/{assignmentId}/lock';
    const locked = await post(`/assignments/${booked.assignment!.id}/lock`, { version: booked.version });
    check(locked, 'post', lockPath, Reservation);
    check(await post(`/assignments/${booked.assignment!.id}/lock`, { version: 99 }), 'post', lockPath, Reservation);
    const moved = await r.admin.send(
      'patch',
      r.path(`/reservations/${booked.id}`),
      { version: Reservation.parse(locked.body).version, patch: { seat: { type: 'table', id: r.k2.id } } },
      { headers: idempotency() },
    );
    check(moved, 'patch', '/reservations/{reservationId}', ReservationResult);
    check(
      await post(`/assignments/${booked.assignment!.id}/unlock`, { version: Reservation.parse(locked.body).version }),
      'post',
      '/assignments/{assignmentId}/unlock',
      Reservation,
    );
    const list = '/reservations';
    check(
      await r.admin.send('get', r.path('/reservations?from=2026-09-28&to=2026-09-30&unassigned=true')),
      'get',
      list,
      ReservationList,
    );
    check(
      await r.admin.send('get', r.path('/reservations?from=2026-09-30&to=2026-09-28')),
      'get',
      list,
      ReservationList,
    );
    check(
      await r.admin.send('get', r.path('/walk-ins/options?partySize=2')),
      'get',
      '/walk-ins/options',
      WalkInOptions,
    );
    check(
      await r.admin.send('get', r.path('/walk-ins/options?partySize=0')),
      'get',
      '/walk-ins/options',
      WalkInOptions,
    );
    check(await post('/walk-ins', { partySize: 2 }), 'post', '/walk-ins', ReservationResult);
    check(await post('/walk-ins', { partySize: 40 }), 'post', '/walk-ins', ReservationResult);
  });
});

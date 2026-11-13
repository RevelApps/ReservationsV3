import type { INestApplication } from '@nestjs/common';
import { Combination, Table, Zone } from '@guestit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '../../src/common/api-error';
import { ConstraintEngineError, feasibleSet } from '../../src/modules/constraints/constraint-engine';
import { ConstraintsService, type SeatingRequest } from '../../src/modules/constraints/constraints.service';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B11: the feasible-set service on a real database — the floor of block
// B10 and the services and stay settings of block B09, configured through the
// API, read back in the caller's scope.

let tdb: TestDatabase;
let app: INestApplication;
let engine: ConstraintsService;
let org: { organisationId: string; locationId: string };
let scope: { organisationId: string; locationId: string };
let admin: Awaited<ReturnType<typeof signIn>>;
const t: Record<string, Table> = {};
let duo: Combination;
let terrace: Zone;

const path = (suffix: string) => `/orgs/${org.organisationId}/locations/${org.locationId}${suffix}`;
async function post<T>(suffix: string, body: object, schema: { parse: (v: unknown) => T }): Promise<T> {
  const res = await admin.send('post', path(suffix), body, { headers: idempotency() });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return schema.parse(res.body);
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  engine = app.get(ConstraintsService);
  org = await services(app).onboarding.createOrganisation(onboardingCommand('constraints-a'));
  scope = { organisationId: org.organisationId, locationId: org.locationId };
  const user = await createStaff(app);
  await grant(app, user.id, { organisationId: org.organisationId }, 'organisation_admin');
  admin = await signIn(app, user.email);
  // Dinner every day 17:00–23:00; online only from 18:00.
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    const res = await admin.send(
      'post',
      path('/services'),
      {
        weekday,
        name: 'Diner',
        startTime: '17:00',
        endTime: '23:00',
        channels: { online: { mode: 'own', from: '18:00', to: '23:00' } },
      },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  }
  const room = await post('/zones', { name: 'Restaurant' }, Zone);
  terrace = await post('/zones', { name: 'Terras', onlineBookable: false, sortOrder: 1 }, Zone);
  t.a = await post('/tables', { zoneId: room.id, label: 'A', seats: 2, attributes: ['wheelchair'] }, Table);
  t.b = await post('/tables', { zoneId: room.id, label: 'B', seats: 2 }, Table);
  t.c = await post('/tables', { zoneId: room.id, label: 'C', seats: 6, minParty: 5 }, Table);
  t.x = await post('/tables', { zoneId: room.id, label: 'X', seats: 4, excluded: true }, Table);
  t.t = await post('/tables', { zoneId: terrace.id, label: 'T', seats: 4 }, Table);
  duo = await post(
    '/table-combinations',
    { zoneId: room.id, name: 'A+B', tableIds: [t.a!.id, t.b!.id], seats: 4 },
    Combination,
  );
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const request = (extra: Partial<SeatingRequest> = {}): SeatingRequest => ({
  date: '2026-10-06',
  time: '19:00',
  partySize: 2,
  channel: 'counter',
  ...extra,
});
const feasibleIds = async (extra: Partial<SeatingRequest> = {}) =>
  (await engine.feasibleSet(scope, request(extra))).feasible.map((seat) => seat.seatId);

describe('the feasible set from the configured floor and services', () => {
  it('lists every valid seat in a stable order, with the stay from the location’s rules', async () => {
    const set = await engine.feasibleSet(scope, request());
    expect(set.candidateReasons).toEqual([]);
    expect(set.feasible.map((seat) => seat.name)).toEqual(['A', 'B', 'C', 'X', 'A+B', 'T']);
    expect(set.feasible.find((seat) => seat.name === 'C')?.warnings).toEqual(['below-minimum']);
    expect(set.feasible.find((seat) => seat.name === 'X')?.warnings).toEqual(['excluded']);
  });

  it('online: the channel window and online-bookable zones and tables apply; below the minimum is refused', async () => {
    expect((await engine.feasibleSet(scope, request({ channel: 'online', time: '17:30' }))).candidateReasons).toEqual([
      'outside-service',
    ]);
    const online = await engine.feasibleSet(scope, request({ channel: 'online' }));
    expect(online.feasible.map((seat) => seat.name)).toEqual(['A', 'B', 'X', 'A+B']);
    expect(online.discarded.find((seat) => seat.name === 'T')?.reasons).toEqual(['not-online']);
    expect(online.discarded.find((seat) => seat.name === 'C')?.reasons).toEqual(['below-minimum']);
  });

  it('existing occupancy and turn time come in from the caller (block B12 reads table_assignment)', async () => {
    const starts = new Date('2026-10-06T16:00:00Z'); // 18:00 in Amsterdam
    const occupancies = [
      { reservationId: 'r1', seatId: duo.id, startsAt: starts, endsAt: new Date(starts.getTime() + 90 * 60_000) },
    ];
    const set = await engine.feasibleSet(scope, request(), occupancies);
    expect(set.discarded.filter((seat) => seat.reasons.includes('occupied')).map((seat) => seat.name)).toEqual([
      'A',
      'B',
      'A+B',
    ]);
    expect((await engine.validate(scope, request({ reservationId: 'r1' }), duo.id, occupancies)).ok).toBe(true);
  });

  it('a whole service is answered from one read', async () => {
    const sets = await engine.feasibleSets(scope, '2026-10-06', [
      request({ partySize: 4 }),
      request({ partySize: 6 }),
      request({ partySize: 9 }),
    ]);
    expect(sets.map((set) => set.feasible.map((seat) => seat.name))).toEqual([['C', 'X', 'A+B', 'T'], ['C'], []]);
  });
});

describe('blocked and archived tables never appear (acceptance 2)', () => {
  it('a block over the stay removes the table and every combination with it', async () => {
    const block = await admin.send(
      'post',
      path('/table-blocks'),
      {
        tableId: t.b!.id,
        from: { date: '2026-10-07', time: '19:30' },
        until: { date: '2026-10-07', time: '21:00' },
        reason: 'maintenance',
      },
      { headers: idempotency() },
    );
    expect(block.status).toBe(201);
    const ids = await feasibleIds({ date: '2026-10-07' });
    expect(ids).not.toContain(t.b!.id);
    expect(ids).not.toContain(duo.id);
    expect(await feasibleIds({ date: '2026-10-07', time: '17:00', durationMinutes: 150 })).toContain(t.b!.id);
  });

  it('an archived table, and a combination with it, are discarded with the reason', async () => {
    const res = await admin.send(
      'put',
      path(`/tables/${t.a!.id}`),
      { zoneId: t.a!.zoneId, label: 'A', seats: 2, attributes: ['wheelchair'], archived: true, version: t.a!.version },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const set = await engine.feasibleSet(scope, request({ date: '2026-10-08' }));
    expect(set.feasible.map((seat) => seat.seatId)).not.toContain(t.a!.id);
    expect(set.discarded.find((seat) => seat.seatId === duo.id)?.reasons).toContain('archived');
    // Restore for the next case.
    const back = await admin.send(
      'put',
      path(`/tables/${t.a!.id}`),
      {
        zoneId: t.a!.zoneId,
        label: 'A',
        seats: 2,
        attributes: ['wheelchair'],
        archived: false,
        version: t.a!.version + 1,
      },
      { headers: idempotency() },
    );
    t.a = Table.parse(back.body);
  });
});

describe('accessibility (acceptance 3)', () => {
  it('a reservation requiring a wheelchair place only gets accessible tables', async () => {
    expect(await feasibleIds({ date: '2026-10-08', requiredAttributes: ['wheelchair'] })).toEqual([t.a!.id]);
  });
});

describe('time on the location’s clock (ADR 0016)', () => {
  it('a non-existent or ambiguous arrival is refused, not guessed', async () => {
    // The engine resolves the wall clock before anything else, inside or outside a service.
    await expect(engine.feasibleSet(scope, request({ date: '2026-03-29', time: '02:30' }))).rejects.toMatchObject({
      code: 'nonexistent-local-time',
    });
    await expect(engine.feasibleSet(scope, request({ date: '2026-10-25', time: '02:30' }))).rejects.toBeInstanceOf(
      ApiError,
    );
  });
});

describe('failure leaves nothing to assign (acceptance 4)', () => {
  it('a floor that contradicts itself makes the engine refuse instead of answer', async () => {
    // The database keeps combination members in one zone, so the contradiction is made in the loaded input.
    const loaded = await engine.load(scope, '2026-10-08');
    loaded.world.combinations[0]!.tableIds = [t.a!.id, t.t!.id];
    expect(() =>
      feasibleSet(loaded.world, {
        date: '2026-10-08',
        time: '19:00',
        startsAt: new Date('2026-10-08T17:00:00Z'),
        durationMinutes: 90,
        partySize: 2,
        channel: 'counter',
        requiredAttributes: [],
      }),
    ).toThrow(ConstraintEngineError);
  });

  it('a location outside the scope answers 404 and gives no set', async () => {
    const other = await services(app).onboarding.createOrganisation(onboardingCommand('constraints-b'));
    await expect(
      engine.feasibleSet({ organisationId: other.organisationId, locationId: org.locationId }, request()),
    ).rejects.toMatchObject({ status: 404 });
  });
});

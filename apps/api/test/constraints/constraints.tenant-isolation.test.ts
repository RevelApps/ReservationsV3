import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConstraintsService } from '../../src/modules/constraints/constraints.service';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B11: the engine reads only the caller's location. Another
// organisation's floor never enters a feasible set, even when its ids are
// passed in as occupancy, and another location of the same organisation has
// its own floor.

let tdb: TestDatabase;
let app: INestApplication;
let engine: ConstraintsService;
let a: { organisationId: string; locationId: string };
let b: { organisationId: string; locationId: string };
let secondA: string;
let tableA: string;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false });
  engine = app.get(ConstraintsService);
  const { onboarding, locations } = services(app);
  a = await onboarding.createOrganisation(onboardingCommand('constraints-iso-a'));
  b = await onboarding.createOrganisation(onboardingCommand('constraints-iso-b'));
  secondA = (
    await locations.create(
      { organisationId: a.organisationId },
      {
        ...onboardingCommand('constraints-iso-a2').firstLocation,
        slug: 'second',
        publicSlug: 'constraints-iso-second',
      },
      { actorType: 'system', actorId: null },
    )
  ).id;
  const owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  for (const location of [a, b]) {
    await owner.query(
      `INSERT INTO service (organisation_id, location_id, weekday, name, start_time, end_time)
       SELECT $1, $2, d, 'Diner', '17:00', '23:00' FROM generate_series(1, 7) AS d`,
      [location.organisationId, location.locationId],
    );
    const zone = await owner.query(
      `INSERT INTO zone (organisation_id, location_id, name) VALUES ($1, $2, 'Zaal') RETURNING id`,
      [location.organisationId, location.locationId],
    );
    const table = await owner.query(
      `INSERT INTO floor_table (organisation_id, location_id, zone_id, label, seats) VALUES ($1, $2, $3, 'T1', 4) RETURNING id`,
      [location.organisationId, location.locationId, zone.rows[0].id],
    );
    if (location === a) tableA = table.rows[0].id;
  }
  await owner.end();
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

const request = { date: '2026-10-06', time: '19:00', partySize: 2, channel: 'counter' as const };

describe('the feasible set stays inside the tenant', () => {
  it('organisation B sees only its own table; A’s table is unknown to B’s validation', async () => {
    const set = await engine.feasibleSet(b, request);
    expect(set.feasible).toHaveLength(1);
    expect(set.feasible[0]!.seatId).not.toBe(tableA);
    expect((await engine.validate(b, request, tableA)).reasons).toEqual(['unknown-seat']);
  });

  it('B cannot pass A’s table as occupancy: the engine refuses input naming an unknown seat', async () => {
    const startsAt = new Date('2026-10-06T17:00:00Z');
    await expect(
      engine.feasibleSet(b, request, [
        { reservationId: 'x', seatId: tableA, startsAt, endsAt: new Date(startsAt.getTime() + 3_600_000) },
      ]),
    ).rejects.toThrow(/unknown seat/);
  });

  it('A’s location within B’s organisation scope answers 404', async () => {
    await expect(
      engine.feasibleSet({ organisationId: b.organisationId, locationId: a.locationId }, request),
    ).rejects.toMatchObject({
      status: 404,
    });
  });

  it('a second location of the same organisation has its own, empty floor', async () => {
    const set = await engine.feasibleSet({ organisationId: a.organisationId, locationId: secondA }, request);
    expect([set.feasible, set.discarded]).toEqual([[], []]);
  });
});

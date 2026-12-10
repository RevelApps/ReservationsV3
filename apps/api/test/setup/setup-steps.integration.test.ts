import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, SetupSteps } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// FEAT-024 P10 — the five setup steps (prototype v48 `SCR.setup`; register
// DR-161 ad) against the real api and database:
//   - tables, opening hours and staff are read from the location's data, live;
//   - the widget and e-mail steps are marked by hand, once (a second mark
//     keeps the first and is not audited again), and kept on the server;
//   - a data step cannot be marked by hand, an unknown step is 404;
//   - floor staff and another organisation get nothing.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let other: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));

const steps = async (client = r.admin, path = r.path('/setup-steps')) => {
  const res = await client.send('get', path);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return SetupSteps.parse(res.body);
};
const step = (all: SetupSteps, key: string) => all.items.find((s) => s.key === key)!;
const mark = (key: string, client = r.admin, path = r.path(`/setup-steps/${key}/done`)) =>
  client.send('post', path, undefined, { headers: idempotency() });

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'su-a');
  other = await restaurant(app, 'su-b');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('setup steps (FEAT-024 P10, DR-161 ad)', () => {
  it('lists five steps in order; tables and opening hours are read from the location', async () => {
    const all = await steps();
    expect(all.items.map((s) => [s.key, s.manual])).toEqual([
      ['zones', false],
      ['hours', false],
      ['widget', true],
      ['emails', true],
      ['users', false],
    ]);
    expect(step(all, 'zones').done).toBe(true);
    expect(step(all, 'hours').done).toBe(true);
    expect(step(all, 'widget')).toMatchObject({ done: false, doneAt: null });
    expect(all.done).toBe(all.items.filter((s) => s.done).length);

    // Live: without a table that is not archived, the step is open again.
    await owner.query(`UPDATE floor_table SET archived_at = now() WHERE location_id = $1`, [r.scope.locationId]);
    expect(step(await steps(), 'zones').done).toBe(false);
    await owner.query(`UPDATE floor_table SET archived_at = NULL WHERE location_id = $1`, [r.scope.locationId]);
    await owner.query(`UPDATE service SET active = false WHERE location_id = $1`, [r.scope.locationId]);
    expect(step(await steps(), 'hours').done).toBe(false);
    await owner.query(`UPDATE service SET active = true WHERE location_id = $1`, [r.scope.locationId]);
  });

  it('the staff step is done once a second person has access to the location', async () => {
    const { rows } = await owner.query(
      `SELECT count(DISTINCT user_id)::int AS n FROM membership
        WHERE organisation_id = $1 AND status IN ('active', 'invited') AND (location_id IS NULL OR location_id = $2)`,
      [r.scope.organisationId, r.scope.locationId],
    );
    expect(step(await steps(), 'users').done).toBe(rows[0].n > 1);
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, 'floor_staff');
    expect(step(await steps(), 'users').done).toBe(true);
  });

  it('marks the widget step once, keeps it on the server and audits it once', async () => {
    const first = await mark('widget');
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const after = SetupSteps.parse(first.body);
    expect(step(after, 'widget')).toMatchObject({ done: true, doneAt: '2026-09-24T10:00:00.000Z' });
    clock.advance(60_000);
    const again = SetupSteps.parse((await mark('widget')).body);
    expect(step(again, 'widget').doneAt).toBe('2026-09-24T10:00:00.000Z');
    expect(step(await steps(), 'widget').done).toBe(true);
    const { rows } = await owner.query(
      `SELECT after_json FROM audit_event WHERE action = 'setup.step_done' AND location_id = $1`,
      [r.scope.locationId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].after_json).toEqual({ step: 'widget' });
    // Another location of another organisation is untouched.
    expect(step(await steps(other.admin, other.path('/setup-steps')), 'widget').done).toBe(false);
  });

  it('refuses to mark a data step by hand, and an unknown step', async () => {
    const zones = await mark('zones');
    expect(zones.status).toBe(422);
    expect(ErrorEnvelope.parse(zones.body).error.code).toBe('SETUP_STEP_AUTOMATIC');
    expect((await mark('coffee')).status).toBe(404);
    expect((await r.admin.send('post', r.path('/setup-steps/emails/done'))).status).toBe(400);
  });

  it('needs settings.modify; another organisation sees and marks nothing', async () => {
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, 'floor_staff');
    const floor = await signIn(app, user.email);
    expect((await floor.send('get', r.path('/setup-steps'))).status).toBe(403);
    expect((await mark('emails', floor)).status).toBe(403);
    const outside = `/orgs/${other.scope.organisationId}/locations/${r.scope.locationId}`;
    expect((await other.admin.send('get', `${outside}/setup-steps`)).status).toBe(404);
    expect((await mark('emails', other.admin, `${outside}/setup-steps/emails/done`)).status).toBe(404);
    const { rows } = await owner.query(`SELECT step FROM location_setup_step WHERE location_id = $1`, [
      r.scope.locationId,
    ]);
    expect(rows.map((row) => row.step)).toEqual(['widget']);
  });
});

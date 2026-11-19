import type { INestApplication } from '@nestjs/common';
import type { ImportJob } from '@guestit/contracts';
import { createDatabase, type Database, memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff, errorOf } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import {
  exceptionsOf,
  fixture,
  getJob,
  requestAnalysis,
  requestDryRun,
  RESOLUTION_MAPPING,
  runAnalysis,
  runDryRun,
  saveMapping,
  seedResolutionGuests,
  sendDryRun,
  sendResolve,
  uploaded,
} from './imports-setup';

// Block B24: the server decides (AUTHORIZATION-MATRIX.md; DR-102 b).
//   - dry run, exceptions and decisions need import.execute (Organisation
//     Admin, Location Manager); Host, Floor Staff and Read Only get 403;
//   - allergy and dietary data need import.dietary as well — Organisation
//     Admin only: a Location Manager's dry run with it is 403 and records
//     nothing (acceptance 5);
//   - a merge decision needs guest.merge: a role that may import but not
//     merge gets 403, and may still link;
//   - no session 401; writes need an Idempotency-Key and the CSRF token.

type Browser = Restaurant['admin'];
let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Database;
let r: Restaurant;
let guests: Awaited<ReturnType<typeof seedResolutionGuests>>;
const store = memoryObjectStore();
const clock = new FakeClock(new Date('2026-09-24T10:00:00Z'));
const people = {} as Record<'manager' | 'host' | 'floor' | 'readOnly' | 'importer', Browser>;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, imports: { store } });
  r = await restaurant(app, 'resolution-sec');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
  guests = await seedResolutionGuests(owner, r);
  // An organisation's own role that may import, but not merge guests.
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO role (organisation_id, key, name, scope_type, system)
     VALUES ($1, 'importer', 'Importer', 'location', false) RETURNING id`,
    [r.scope.organisationId],
  );
  await owner.query(
    `INSERT INTO role_permission (role_id, permission_key)
     SELECT $1, unnest(ARRAY['reservation.read', 'location.read', 'guest.read', 'import.execute'])`,
    [rows[0]!.id],
  );
  for (const [who, role] of [
    ['manager', 'location_manager'],
    ['host', 'host'],
    ['floor', 'floor_staff'],
    ['readOnly', 'read_only'],
    ['importer', 'importer'],
  ] as const) {
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, role);
    people[who] = await signIn(app, user.email);
  }
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

async function mapped(who: Browser = r.admin): Promise<ImportJob> {
  const job = await requestAnalysis(r, await uploaded(r, 'resolution.csv', fixture('resolution.csv')), who);
  await runAnalysis({ db: worker, store, ai: null }, r, job.id);
  return saveMapping(r, await getJob(r, job.id), RESOLUTION_MAPPING, who);
}

async function validated(who: Browser = r.admin): Promise<ImportJob> {
  const job = await requestDryRun(r, await mapped(who), {}, who);
  await runDryRun({ db: worker, store, now: () => clock.now() }, r, job.id);
  return getJob(r, job.id);
}

describe('dry run permissions', () => {
  it('a Location Manager runs the dry run, reads the exceptions and decides', async () => {
    const job = await validated(people.manager);
    const exceptions = await exceptionsOf(r, job.id, '?cause=identity_ambiguous', people.manager);
    const res = await sendResolve(
      r,
      job,
      [{ kind: 'identity', group: exceptions.items[0]!.group, resolution: 'new' }],
      people.manager,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });

  it('acceptance 5: a Location Manager cannot permit dietary data (import.dietary); nothing is recorded', async () => {
    const job = await mapped(people.manager);
    const res = await sendDryRun(r, job, { dietary: { lawfulBasis: 'consent' } }, people.manager);
    expect([res.status, errorOf(res).code]).toEqual([403, 'FORBIDDEN']);
    const { rows } = await owner.query(
      `SELECT status, dietary_lawful_basis, dietary_granted_by, version FROM import_job WHERE id = $1`,
      [job.id],
    );
    expect(rows[0]).toEqual({
      status: 'mapped',
      dietary_lawful_basis: null,
      dietary_granted_by: null,
      version: job.version,
    });
  });

  it('an Organisation Admin permits it; the permission names the admin', async () => {
    const job = await mapped();
    const res = await sendDryRun(r, job, { dietary: { lawfulBasis: 'other', note: 'Contract with the guest' } });
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    const { rows } = await owner.query(
      `SELECT dietary_lawful_basis, dietary_note, dietary_granted_by FROM import_job WHERE id = $1`,
      [job.id],
    );
    expect(rows[0]).toEqual({
      dietary_lawful_basis: 'other',
      dietary_note: 'Contract with the guest',
      dietary_granted_by: r.adminId,
    });
  });

  it('a merge decision needs guest.merge; the same role may still link', async () => {
    const job = await validated(people.importer);
    const exceptions = await exceptionsOf(r, job.id, '?cause=identity_conflict', people.importer);
    const g5 = exceptions.items.find((i) => i.rowNumber === 5)!;
    const merge = await sendResolve(
      r,
      job,
      [{ kind: 'identity', group: g5.group, resolution: 'merge', guestId: guests.dirk, mergeGuestId: guests.eva }],
      people.importer,
    );
    expect([merge.status, errorOf(merge).code]).toEqual([403, 'FORBIDDEN']);
    const link = await sendResolve(
      r,
      job,
      [{ kind: 'identity', group: g5.group, resolution: 'link', guestId: guests.dirk }],
      people.importer,
    );
    expect(link.status, JSON.stringify(link.body)).toBe(200);
  });

  it.each(['host', 'floor', 'readOnly'] as const)('%s cannot run, read or decide (403)', async (who) => {
    const job = await validated();
    const browser = people[who];
    expect((await sendDryRun(r, job, {}, browser)).status).toBe(403);
    expect((await browser.send('get', r.path(`/imports/${job.id}/exceptions`))).status).toBe(403);
    expect((await sendResolve(r, job, [{ kind: 'identity', group: 'g4', resolution: 'new' }], browser)).status).toBe(
      403,
    );
  });

  it('no session is 401; writes need an Idempotency-Key and the CSRF token', async () => {
    const job = await mapped();
    const server = () => request(app.getHttpServer());
    expect(
      (
        await server()
          .post(r.path(`/imports/${job.id}/dry-run`))
          .set(idempotency())
          .send({ version: 0 })
      ).status,
    ).toBe(401);
    expect((await server().get(r.path(`/imports/${job.id}/exceptions`))).status).toBe(401);
    expect(
      (
        await server()
          .post(r.path(`/imports/${job.id}/resolve`))
          .set(idempotency())
          .send({ version: 0, decisions: [] })
      ).status,
    ).toBe(401);
    const noKey = await r.admin.send('post', r.path(`/imports/${job.id}/dry-run`), { version: job.version });
    expect([noKey.status, errorOf(noKey).code]).toEqual([400, 'IDEMPOTENCY_KEY_REQUIRED']);
    const noCsrf = await r.admin.send(
      'post',
      r.path(`/imports/${job.id}/dry-run`),
      { version: job.version },
      { csrf: null, headers: idempotency() },
    );
    expect([noCsrf.status, errorOf(noCsrf).code]).toEqual([403, 'CSRF_INVALID']);
  });

  it('error answers echo no value from the file or the request', async () => {
    const job = await validated();
    const res = await sendResolve(r, job, [{ kind: 'identity', group: 'anna@example.test', resolution: 'new' }]);
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).not.toContain('anna');
  });
});

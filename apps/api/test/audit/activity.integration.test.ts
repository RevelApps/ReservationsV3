import type { INestApplication } from '@nestjs/common';
import { ActivityPage, ActivityPeople, type ActivityEntry, Reservation, ReservationResult } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GUEST_ACTOR } from '../../src/modules/audit/audit-writer';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { booking, restaurant, type Restaurant } from '../capacity/capacity-setup';

// FEAT-016 (register DR-141, DR-150): the activity log of a location through
// the HTTP API on a real database. AC-1 one entry per action with the right
// old and new values; AC-2 a table change by drag reads "T4 → T7" with the
// acting user; AC-3 filters and search combine and the CSV holds exactly the
// filtered rows; AC-4 no route changes or deletes an entry; AC-5 without the
// permission 403. AC-6 (100,000 entries) is activity.performance.test.ts.
//
// The restaurant (capacity-setup.ts): dinner 17:00–22:00 every day; Kamer K1,
// K2 (4 seats); Serre S1, S2 (2) and S1+S2 (4); Europe/Amsterdam.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));
const TODAY = '2026-09-20';
const ADMIN_NAME = 'Marco de Vries';

const table = (id: string) => ({ type: 'table', id });

async function book(extra: Record<string, unknown>): Promise<Reservation> {
  const res = await r.admin.send(
    'post',
    r.path('/reservations'),
    { date: '2026-10-01', time: '19:00', partySize: 2, channel: 'counter', ...extra },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
}

async function patch(made: Reservation, change: Record<string, unknown>): Promise<Reservation> {
  const res = await r.admin.send(
    'patch',
    r.path(`/reservations/${made.id}`),
    { version: made.version, patch: change },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ReservationResult.parse(res.body).reservation;
}

async function command(made: Reservation, name: string, body: object = {}): Promise<Reservation> {
  const res = await r.admin.send('post', r.path(`/reservations/${made.id}/${name}`), body, {
    headers: idempotency(),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  // restore and confirm answer with the reservation and its capacity result.
  return Reservation.parse(res.body.reservation ?? res.body);
}

async function log(query: string, who = r.admin): Promise<ActivityPage> {
  const res = await who.send('get', r.path(`/activity?${query}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ActivityPage.parse(res.body);
}

const of = async (id: string) => (await log(`reservation=${id}`)).items;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'activity-log');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  await owner.query('UPDATE user_ SET name = $1 WHERE id = $2', [ADMIN_NAME, r.adminId]);
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('one entry per action, with old and new values (AC-1)', () => {
  it('created, time, party size, table, status, cancelled, no-show, restored, tags and note', async () => {
    const made = await book({ seat: table(r.k1.id), guest: { name: 'Okonkwo' }, source: 'phone' });
    let now = await patch(made, { time: '19:30' });
    now = await patch(now, { partySize: 3 });
    now = await patch(now, { tags: ['vip'], note: 'Allergic to nuts' });
    now = await command(now, 'cancel');
    now = await command(now, 'restore', { version: now.version });
    await command(now, 'no-show', { version: now.version });

    const entries = await of(made.id);
    // Newest first; one entry per action.
    expect(entries.map((e) => e.action)).toEqual([
      'reservation.no_show',
      'reservation.restore',
      'reservation.cancel',
      'reservation.update',
      'reservation.update',
      'reservation.update',
      'reservation.create',
    ]);
    const [noShow, restore, cancel, details, party, time, created] = entries as ActivityEntry[];
    expect(created).toMatchObject({ kinds: ['new'], changes: [{ field: 'source', from: null, to: 'phone' }] });
    expect(time).toMatchObject({ kinds: ['time'], changes: [{ field: 'time', from: '19:00', to: '19:30' }] });
    expect(party).toMatchObject({ kinds: ['time'], changes: [{ field: 'partySize', from: 2, to: 3 }] });
    expect(details!.kinds).toEqual(['other']);
    expect(details!.changes).toEqual(
      expect.arrayContaining([
        { field: 'tags', from: [], to: ['vip'] },
        // The note is free text: only that it changed, never its words.
        { field: 'note', from: null, to: null },
      ]),
    );
    expect(JSON.stringify(entries)).not.toContain('nuts');
    expect(cancel).toMatchObject({
      kinds: ['status'],
      changes: [{ field: 'status', from: 'confirmed', to: 'cancelled' }],
    });
    expect(restore).toMatchObject({ changes: [{ field: 'status', from: 'cancelled', to: 'confirmed' }] });
    expect(noShow).toMatchObject({ changes: [{ field: 'status', from: 'confirmed', to: 'no_show' }] });
    for (const entry of entries) {
      // The owner acts through an organisation-wide membership, which the log marks (block B22c).
      expect(entry.actor).toEqual({ type: 'staff', id: r.adminId, name: ADMIN_NAME, via: null, viaHq: true });
      expect(entry.reservation).toMatchObject({ id: made.id, guestName: 'Okonkwo', date: '2026-10-01', time: '19:30' });
    }
  });

  it('a guest booking and a guest cancellation read "via the website" and "via the confirmation e-mail"', async () => {
    const created = await r.reservations.create(
      r.scope,
      booking({
        date: '2026-10-02',
        partySize: 2,
        channel: 'online',
        source: 'widget',
        zoneId: r.kamer.id,
        contact: { name: 'Wiersma' },
      }),
      GUEST_ACTOR,
    );
    await r.reservations.cancel(r.scope, created.id, GUEST_ACTOR);
    const [cancel, create] = await of(created.id);
    expect(create!.actor).toEqual({ type: 'guest', id: null, name: null, via: 'website', viaHq: false });
    expect(cancel!.actor).toMatchObject({ type: 'guest', via: 'email' });
  });
});

describe('a table change by drag (AC-2)', () => {
  it('reads "Table changed K1 → K2" with the acting user, and shows the table’s current name', async () => {
    const made = await book({ seat: table(r.k1.id), guest: { name: 'Jansen' }, date: '2026-10-05' });
    // The grid's drag sends this PATCH (AssignPage, ReservationsPage).
    await patch(made, { seat: table(r.k2.id) });
    const [moved] = await of(made.id);
    expect(moved!.kinds[0]).toBe('table');
    expect(moved!.changes).toEqual([{ field: 'table', from: 'K1', to: 'K2' }]);
    expect(moved!.actor.name).toBe(ADMIN_NAME);
    expect(moved!.reservation!.table).toBe('K2');

    // Names are looked up when the log is read, never stored in the audit row (DR-141).
    await owner.query('UPDATE floor_table SET label = $1 WHERE id = $2', ['T7', r.k2.id]);
    try {
      expect((await of(made.id))[0]!.changes).toEqual([{ field: 'table', from: 'K1', to: 'T7' }]);
      const { rows } = await owner.query<{ raw: string }>(
        "SELECT after_json::text AS raw FROM audit_event WHERE entity_id = $1 AND action = 'reservation.update'",
        [made.id],
      );
      expect(rows[0]!.raw).not.toContain('T7');
    } finally {
      await owner.query('UPDATE floor_table SET label = $1 WHERE id = $2', ['K2', r.k2.id]);
    }
  });
});

describe('filters, search and CSV combine (AC-3)', () => {
  let host: Awaited<ReturnType<typeof signIn>>;
  let hostId: string;
  let target: Reservation;

  beforeAll(async () => {
    const user = await createStaff(app, { name: 'Ming Hua Huang' });
    hostId = user.id;
    await grant(app, user.id, r.scope, 'location_manager');
    host = await signIn(app, user.email);
    const res = await host.send(
      'post',
      r.path('/reservations'),
      {
        date: '2026-10-03',
        time: '18:00',
        partySize: 2,
        channel: 'counter',
        seat: table(r.s1.id),
        guest: { name: 'El Amrani' },
      },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    target = ReservationResult.parse(res.body).reservation;
    const moved = await host.send(
      'patch',
      r.path(`/reservations/${target.id}`),
      { version: target.version, patch: { seat: table(r.s2.id), time: '18:30' } },
      { headers: idempotency() },
    );
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
  });

  const period = `from=${TODAY}&to=${TODAY}`;

  it('kind, actor and text narrow together; one save of time and table is in both kinds', async () => {
    const all = await log(`${period}&limit=200`);
    expect(all.items.length).toBeGreaterThan(5);

    const tables = await log(`${period}&kind=table&limit=200`);
    expect(tables.items.every((e) => e.kinds.includes('table'))).toBe(true);
    const times = await log(`${period}&kind=time&limit=200`);
    const both = tables.items.find((e) => e.reservation?.id === target.id)!;
    expect(both.kinds).toEqual(['table', 'time']);
    expect(both.changes).toEqual(
      expect.arrayContaining([
        { field: 'table', from: 'S1', to: 'S2' },
        { field: 'time', from: '18:00', to: '18:30' },
      ]),
    );
    expect(times.items.map((e) => e.id)).toContain(both.id);

    const mine = await log(`${period}&actor=${hostId}&limit=200`);
    expect(mine.items.map((e) => e.action)).toEqual(['reservation.update', 'reservation.create']);
    const combined = await log(`${period}&actor=${hostId}&kind=new&q=amrani`);
    expect(combined.items.map((e) => e.action)).toEqual(['reservation.create']);
    expect((await log(`${period}&actor=${hostId}&kind=new&q=okonkwo`)).items).toEqual([]);

    // The text search finds a staff member's name and a table (before, after or now).
    expect((await log(`${period}&q=hua huang&limit=200`)).items.length).toBe(2);
    const s1 = (await log(`${period}&q=S1&limit=200`)).items;
    expect(s1.map((e) => e.id)).toContain(both.id);
    expect((await log(`${period}&actor=guest&limit=200`)).items.every((e) => e.actor.type === 'guest')).toBe(true);
    // A wildcard in the search is a letter, not a pattern.
    expect((await log(`${period}&q=%25`)).items).toEqual([]);
  });

  it('pages newest first without gaps or repeats', async () => {
    const all = (await log(`${period}&limit=200`)).items.map((e) => e.id);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: ActivityPage = await log(`${period}&limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      seen.push(...page.items.map((e) => e.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(all);
  });

  it('the CSV holds exactly the filtered rows, headers in the staff language, formula-safe', async () => {
    const query = `${period}&kind=table&q=s2`;
    const filtered = (await log(`${query}&limit=200`)).items;
    expect(filtered.length).toBeGreaterThan(0);
    const res = await r.admin.send('get', r.path(`/activity?${query}&format=csv`));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('attachment');
    const text = (typeof res.text === 'string' ? res.text : Buffer.from(res.body).toString('utf8')).replace(
      /^\uFEFF/,
      '',
    );
    const lines = text.trim().split('\r\n');
    expect(lines[0]).toContain('Tijdstip');
    expect(lines.length - 1).toBe(filtered.length);
    for (const entry of filtered) expect(text).toContain(entry.reservation!.id);
    expect(text).toContain('table: S1 → S2');
  });

  it('the staff filter lists who changed something in the period', async () => {
    const res = await r.admin.send('get', r.path(`/activity/people?${period}`));
    expect(res.status).toBe(200);
    const people = ActivityPeople.parse(res.body).items;
    expect(people.map((p) => p.name)).toEqual([ADMIN_NAME, 'Ming Hua Huang']);
  });

  it('refuses a request without a period, a period longer than 366 days and a bad cursor', async () => {
    expect((await r.admin.send('get', r.path('/activity'))).status).toBe(422);
    expect((await r.admin.send('get', r.path('/activity?from=2025-01-01&to=2026-09-20'))).status).toBe(422);
    expect((await r.admin.send('get', r.path(`/activity?${period}&cursor=nonsense`))).status).toBe(422);
  });
});

describe('entries are immutable (AC-4)', () => {
  it('no route changes or deletes an entry', async () => {
    const [entry] = (await log(`from=${TODAY}&to=${TODAY}`)).items;
    for (const method of ['put', 'patch', 'delete', 'post'] as const) {
      for (const path of ['/activity', `/activity/${entry!.id}`]) {
        const res = await r.admin.send(method, r.path(path), {}, { headers: idempotency() });
        expect([404, 405], `${method} ${path}`).toContain(res.status);
      }
    }
    const { rows } = await owner.query<{ n: string }>('SELECT count(*) AS n FROM audit_event WHERE id = $1', [
      entry!.id,
    ]);
    expect(rows[0]!.n).toBe('1');
  });
});

describe('the permission "view activity log" (AC-5)', () => {
  it('owner and managers read the log; host, floor staff and read-only get 403', async () => {
    for (const [role, status] of [
      ['reservation_manager', 200],
      ['location_manager', 200],
      ['host', 403],
      ['floor_staff', 403],
      ['read_only', 403],
    ] as const) {
      const user = await createStaff(app);
      await grant(app, user.id, r.scope, role);
      const who = await signIn(app, user.email);
      const res = await who.send('get', r.path(`/activity?from=${TODAY}&to=${TODAY}`));
      expect(res.status, role).toBe(status);
      const me = await who.send('get', '/me');
      const permissions = (me.body.memberships as { permissions: string[] }[]).flatMap((m) => m.permissions);
      expect(permissions.includes('audit.activity_read'), role).toBe(status === 200);
    }
  });

  it('another organisation’s location is 404', async () => {
    const other = await restaurant(app, 'activity-other');
    const res = await r.admin.send('get', other.path(`/activity?from=${TODAY}&to=${TODAY}`));
    expect(res.status).toBe(404);
  });
});

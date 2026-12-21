import type { INestApplication } from '@nestjs/common';
import {
  ErrorEnvelope,
  ManageView,
  PublicReservationResult,
  Reservation,
  ReservationType,
  Zone,
} from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp, TestCaptcha } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { booking, restaurant, type Restaurant } from '../capacity/capacity-setup';

// ZC item 6 (Zenchef: propose a new time on a request): staff propose another
// time for a request, the guest gets the time_proposal message and accepts it
// from the manage link, which moves and confirms the request in one step.
//
// The restaurant (capacity-setup.ts): dinner 17:00–22:00 every day; Kamer K1,
// K2 (4); Serre S1, S2 (2) and S1+S2 (4); Europe/Amsterdam. Online up to 2
// guests here, so a party of 4 online is a request that still fits a table.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const slug = 'pub-proposal-a';
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));
let ips = 0;
const freshIp = () => `198.51.100.${(ips += 1)}`;
const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;
const tokenOf = (url: string) => url.slice(url.lastIndexOf('/') + 1);

function client(ip = freshIp()) {
  const server = () => request(app.getHttpServer());
  return {
    get: (path: string) => server().get(path).set('X-Forwarded-For', ip),
    post: (path: string, body: object, headers: Record<string, string> = idempotency()) => {
      let req = server().post(path).set('X-Forwarded-For', ip);
      for (const [name, value] of Object.entries(headers)) req = req.set(name, value);
      return req.send(body);
    },
  };
}

async function ask(email: string, date = '2026-09-23', time = '19:00') {
  const res = await client().post(`/public/book/${slug}/reservations`, {
    date,
    time,
    partySize: 4,
    language: 'nl',
    guest: { name: 'Voorstel Gast', email, phone: '+31 6 1234 5678' },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return PublicReservationResult.parse(res.body).reservation;
}

const view = async (token: string) => ManageView.parse((await client().get(`/manage/${token}`)).body);
// The guest accepts the proposal their page shows (Codex: an acceptance is bound to it).
const accept = (token: string, shown: { date: string; time: string }) =>
  client().post(`/manage/${token}/proposal/accept`, shown);
const staffGet = async (id: string) =>
  Reservation.parse((await r.admin.send('get', r.path(`/reservations/${id}`))).body);
const propose = (id: string, body: object) =>
  r.admin.send('post', r.path(`/reservations/${id}/proposal`), body, { headers: idempotency() });
const mails = async (id: string, template: string) =>
  Number(
    (
      await owner.query<{ n: string }>(
        'SELECT count(*) AS n FROM notification WHERE reservation_id = $1 AND template = $2 AND channel = $3',
        [id, template, 'email'],
      )
    ).rows[0]!.n,
  );

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock, captcha: new TestCaptcha() });
  r = await restaurant(app, 'proposal-a');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  await owner.query(
    `INSERT INTO location_reservation_settings (organisation_id, location_id, online_max_party, lead_minutes)
     VALUES ($1, $2, 2, 60)
     ON CONFLICT (location_id) DO UPDATE SET online_max_party = 2, lead_minutes = 60,
       version = location_reservation_settings.version + 1`,
    [r.scope.organisationId, r.scope.locationId],
  );
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  delete process.env.PUBLIC_BOOKING_BASE_URL;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('a time proposed for a request (ZC item 6)', () => {
  it('staff propose, the guest sees only the date and time, gets one message, and accepting moves and confirms', async () => {
    const asked = await ask('voorstel@test.nl');
    const token = tokenOf(asked.manageUrl);
    const before = await staffGet(asked.id);
    expect(before).toMatchObject({ bookingStatus: 'request', proposal: null });
    expect((await view(token)).proposal).toBeNull();

    const res = await propose(asked.id, { date: '2026-09-23', time: '20:00', version: before.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(Reservation.parse(res.body)).toMatchObject({
      bookingStatus: 'request',
      time: '19:00',
      proposal: { date: '2026-09-23', time: '20:00', startAt: '2026-09-23T18:00:00.000Z' },
    });
    const shown = await view(token);
    expect(shown.proposal).toEqual({ date: '2026-09-23', time: '20:00' });
    expect(await mails(asked.id, 'time_proposal')).toBe(1);

    const ok = await accept(token, shown.proposal!);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ManageView.parse(ok.body)).toMatchObject({
      reservation: { date: '2026-09-23', time: '20:00', bookingStatus: 'confirmed' },
      proposal: null,
    });
    const after = await staffGet(asked.id);
    expect(after).toMatchObject({ bookingStatus: 'confirmed', time: '20:00', proposal: null });
    expect(await mails(asked.id, 'request_confirmed')).toBe(1);
    const { rows } = await owner.query(
      "SELECT action, actor_type, after_json FROM audit_event WHERE entity_id = $1 AND action IN ('reservation.time_proposed', 'reservation.confirm') ORDER BY occurred_at, id",
      [asked.id],
    );
    expect(rows.map((row: { action: string; actor_type: string }) => [row.action, row.actor_type])).toEqual([
      ['reservation.time_proposed', 'staff'],
      ['reservation.confirm', 'guest'],
    ]);
    expect(rows[1].after_json).toMatchObject({ proposalAccepted: true });

    // A second click answers the confirmed reservation; nothing more is sent.
    const twice = await accept(token, shown.proposal!);
    expect(twice.status).toBe(200);
    expect(await mails(asked.id, 'request_confirmed')).toBe(1);
  });

  it('no proposal, or one that has passed: 409 NO_PROPOSAL; staff cannot propose for a confirmed booking', async () => {
    const asked = await ask('geen-voorstel@test.nl', '2026-09-24');
    const token = tokenOf(asked.manageUrl);
    const none = await accept(token, { date: '2026-09-24', time: '20:00' });
    expect(none.status).toBe(409);
    expect(err(none).code).toBe('NO_PROPOSAL');

    const current = await staffGet(asked.id);
    const past = await propose(asked.id, { date: '2026-09-19', time: '19:00', version: current.version });
    expect(past.status).toBeGreaterThanOrEqual(400);
    expect((await staffGet(asked.id)).proposal).toBeNull();

    // Confirmed by staff: the proposal no longer applies, and a new one is refused.
    const proposed = await propose(asked.id, { date: '2026-09-24', time: '20:00', version: current.version });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(200);
    const confirmed = await r.admin.send(
      'post',
      r.path(`/reservations/${asked.id}/confirm`),
      { version: Reservation.parse(proposed.body).version },
      { headers: idempotency() },
    );
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    const cleared = await staffGet(asked.id);
    expect(cleared).toMatchObject({ bookingStatus: 'confirmed', time: '19:00', proposal: null });
    expect((await view(token)).proposal).toBeNull();
    const refused = await propose(asked.id, { date: '2026-09-24', time: '20:00', version: cleared.version });
    expect(refused.status).toBe(409);
    expect(err(refused).code).toBe('INVALID_TRANSITION');
  });

  it('a new proposal replaces the old; the database keeps a proposal on requests only', async () => {
    const asked = await ask('twee-voorstellen@test.nl', '2026-09-25');
    const first = await propose(asked.id, {
      date: '2026-09-25',
      time: '18:00',
      version: (await staffGet(asked.id)).version,
    });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const second = await propose(asked.id, {
      date: '2026-09-25',
      time: '18:30',
      version: Reservation.parse(first.body).version,
    });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(Reservation.parse(second.body).proposal).toMatchObject({ time: '18:30' });

    // Any change of status clears the proposal (trigger); a proposal on a non-request is refused (CHECK).
    await owner.query("UPDATE reservation SET booking_status = 'confirmed' WHERE id = $1", [asked.id]);
    const { rows } = await owner.query('SELECT proposed_start_at FROM reservation WHERE id = $1', [asked.id]);
    expect(rows[0].proposed_start_at).toBeNull();
    await expect(
      owner.query("UPDATE reservation SET proposed_start_at = now() + interval '1 day' WHERE id = $1", [asked.id]),
    ).rejects.toThrow(/reservation_proposal_request_check/);
  });

  it('accepting is bound to the proposal the page showed: one replaced meanwhile answers 409 NO_PROPOSAL', async () => {
    const asked = await ask('vervangen@test.nl', '2026-09-26');
    const token = tokenOf(asked.manageUrl);
    const first = await propose(asked.id, {
      date: '2026-09-26',
      time: '20:00',
      version: (await staffGet(asked.id)).version,
    });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const seen = (await view(token)).proposal!;
    expect(seen).toEqual({ date: '2026-09-26', time: '20:00' });
    // Staff replace the proposal while the guest's page still shows 20:00.
    const second = await propose(asked.id, {
      date: '2026-09-26',
      time: '20:30',
      version: Reservation.parse(first.body).version,
    });
    expect(second.status, JSON.stringify(second.body)).toBe(200);

    const stale = await accept(token, seen);
    expect(stale.status, JSON.stringify(stale.body)).toBe(409);
    expect(err(stale).code).toBe('NO_PROPOSAL');
    expect(await staffGet(asked.id)).toMatchObject({
      bookingStatus: 'request',
      time: '19:00',
      proposal: { time: '20:30' },
    });
    expect(await mails(asked.id, 'request_confirmed')).toBe(0);

    const ok = await accept(token, (await view(token)).proposal!);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await staffGet(asked.id)).toMatchObject({ bookingStatus: 'confirmed', time: '20:30', proposal: null });
  });

  it('a locked table fixes the stay: no proposal for it (409 ASSIGNMENT_LOCKED), and a table locked after the proposal blocks the acceptance with a generic 409 NO_PROPOSAL', async () => {
    const seated = async (email: string, date: string) => {
      const asked = await ask(email, date);
      const before = await staffGet(asked.id);
      const res = await r.admin.send(
        'patch',
        r.path(`/reservations/${asked.id}`),
        { version: before.version, patch: { seat: { type: 'table', id: r.k1.id } } },
        { headers: idempotency() },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return { asked, token: tokenOf(asked.manageUrl) };
    };
    const lockTable = async (id: string) => {
      const current = await staffGet(id);
      const res = await r.admin.send(
        'post',
        r.path(`/assignments/${current.assignment!.id}/lock`),
        { version: current.version },
        { headers: idempotency() },
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    };

    // Locked first: staff unlock before proposing another time, as before any move (block B18).
    const one = await seated('slot-voorstel@test.nl', '2026-09-27');
    await lockTable(one.asked.id);
    const refused = await propose(one.asked.id, {
      date: '2026-09-27',
      time: '20:00',
      version: (await staffGet(one.asked.id)).version,
    });
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(err(refused).code).toBe('ASSIGNMENT_LOCKED');
    expect((await staffGet(one.asked.id)).proposal).toBeNull();

    // Locked after the proposal: the guest no longer sees it, and accepting does not move the locked table.
    const two = await seated('slot-later@test.nl', '2026-09-28');
    const proposed = await propose(two.asked.id, {
      date: '2026-09-28',
      time: '20:00',
      version: (await staffGet(two.asked.id)).version,
    });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(200);
    await lockTable(two.asked.id);
    expect((await view(two.token)).proposal).toBeNull();
    const blocked = await accept(two.token, { date: '2026-09-28', time: '20:00' });
    expect(blocked.status, JSON.stringify(blocked.body)).toBe(409);
    // Codex (ZC item 6): the guest gets a generic conflict, never staff's table lock or how to undo it.
    expect(err(blocked).code).toBe('NO_PROPOSAL');
    expect(JSON.stringify(blocked.body)).not.toMatch(/lock|unlock|ASSIGNMENT/i);
    expect(await staffGet(two.asked.id)).toMatchObject({ bookingStatus: 'request', time: '19:00' });
  });

  it('an edit that lands while the acceptance waits for the row is never overwritten (generic 409 NO_PROPOSAL)', async () => {
    const asked = await ask('gelijktijdig@test.nl', '2026-09-29');
    const token = tokenOf(asked.manageUrl);
    const proposed = await propose(asked.id, {
      date: '2026-09-29',
      time: '20:00',
      version: (await staffGet(asked.id)).version,
    });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(200);

    // Another writer holds the reservation row; the acceptance reads the request, checks the
    // capacity for party 4 and then waits for the row. Meanwhile the party becomes 3.
    const holder = new Client({ connectionString: tdb.migrationUrl });
    await holder.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT id FROM reservation WHERE id = $1 FOR UPDATE', [asked.id]);
      const holderPid = (await holder.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]!.pid;
      const pending = accept(token, { date: '2026-09-29', time: '20:00' }).then((res) => res);
      const deadline = Date.now() + 20_000;
      let waiting: string[] = [];
      while (waiting.length === 0) {
        if (Date.now() > deadline) throw new Error('the acceptance never waited for the reservation row');
        await new Promise((resolve) => setTimeout(resolve, 50));
        const { rows } = await owner.query<{ query: string }>(
          'SELECT query FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))',
          [holderPid],
        );
        waiting = rows.map((row) => row.query);
      }
      // It waits on the locking read of the reservation (a plain read never waits on a row lock; the
      // query text is cut off before its FOR UPDATE), which comes after the capacity check.
      expect(waiting.join('\n')).toMatch(/^select "r"\.\*/);
      await holder.query('UPDATE reservation SET party_size = 3, version = version + 1 WHERE id = $1', [asked.id]);
      await holder.query('COMMIT');
      const res = await pending;
      // The guest gets the one generic conflict (Codex, ZC item 6).
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(err(res).code).toBe('NO_PROPOSAL');
    } finally {
      await holder.end();
    }
    expect(await staffGet(asked.id)).toMatchObject({
      bookingStatus: 'request',
      time: '19:00',
      partySize: 3,
      proposal: { time: '20:00' },
    });
  }, 30_000);

  it('the proposal text keeps its {link}: the guest accepts only on the manage page (422 missing_placeholder)', async () => {
    const save = (body: string) =>
      r.admin.send(
        'put',
        r.path('/notification-templates/time_proposal/nl'),
        { subject: 'Ander tijdstip bij {restaurant}', body, version: 0 },
        { headers: idempotency() },
      );
    const without = await save('Beste {name}, kan het op {date} om {time}? Bel ons even.');
    expect(without.status, JSON.stringify(without.body)).toBe(422);
    expect(err(without).details).toEqual([{ field: 'body', code: 'missing_placeholder' }]);
    const withLink = await save('Beste {name}, kan het op {date} om {time}? Bevestig via {link}');
    expect(withLink.status, JSON.stringify(withLink.body)).toBe(200);
  });

  // Last: it gives the location a reservation type.
  it('the reservation type’s arrival window holds when proposing (422 type-time) and again when accepting (generic 409)', async () => {
    const days = (until: string) => [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, from: null, until }));
    const created = await r.admin.send(
      'post',
      r.path('/reservation-types'),
      { name: 'Vroeg diner', colour: '#a8761f', active: true, availability: { zoneIds: [], days: days('19:30') } },
      { headers: idempotency() },
    );
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const type = ReservationType.parse(created.body);
    const asked = await ask('type-voorstel@test.nl', '2026-09-30');
    const token = tokenOf(asked.manageUrl);
    await owner.query('UPDATE reservation SET reservation_type_id = $2 WHERE id = $1', [asked.id, type.id]);

    const late = await propose(asked.id, {
      date: '2026-09-30',
      time: '20:00',
      version: (await staffGet(asked.id)).version,
    });
    expect(late.status, JSON.stringify(late.body)).toBe(422);
    expect(err(late).details).toEqual([{ field: 'time', code: 'type-time' }]);

    const inside = await propose(asked.id, {
      date: '2026-09-30',
      time: '19:30',
      version: (await staffGet(asked.id)).version,
    });
    expect(inside.status, JSON.stringify(inside.body)).toBe(200);
    // The window narrows before the guest accepts: nothing was held, so the acceptance checks it again.
    const narrowed = await r.admin.send(
      'put',
      r.path(`/reservation-types/${type.id}`),
      {
        name: type.name,
        colour: type.colour,
        active: true,
        version: type.version,
        availability: { zoneIds: [], days: days('19:00') },
      },
      { headers: idempotency() },
    );
    expect(narrowed.status, JSON.stringify(narrowed.body)).toBe(200);
    const accepted = await accept(token, { date: '2026-09-30', time: '19:30' });
    // The guest gets the one generic conflict; staff see the reason when they propose again.
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(409);
    expect(err(accepted).code).toBe('NO_PROPOSAL');
    expect(err(accepted).details ?? []).toEqual([]);
    expect(await staffGet(asked.id)).toMatchObject({ bookingStatus: 'request', time: '19:00' });
  });
});

// Smoke test (ZC item 6): an online request above the online maximum lands in the first open zone without a
// table, even where no table seats the party. A proposal keeps that zone only when the party fits there at
// the proposed time; otherwise it takes a zone where the party fits, by the free-zone search's rule.
describe('a time proposed for a large request in a zone too small for it (ZC item 6)', () => {
  let z: Restaurant;
  let zaalId = '';
  const zoneSlug = 'pub-proposal-zone';
  const askLarge = async (email: string, date: string) => {
    const res = await client().post(`/public/book/${zoneSlug}/reservations`, {
      date,
      time: '19:00',
      partySize: 14,
      language: 'nl',
      guest: { name: 'Groot Gezelschap', email, phone: '+31 6 1234 5678' },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return PublicReservationResult.parse(res.body).reservation;
  };
  const get = async (id: string) => Reservation.parse((await z.admin.send('get', z.path(`/reservations/${id}`))).body);
  const proposeIn = (id: string, body: object) =>
    z.admin.send('post', z.path(`/reservations/${id}/proposal`), body, { headers: idempotency() });
  const table = async (zoneId: string, label: string, seats: number) => {
    const res = await z.admin.send('post', z.path('/tables'), { zoneId, label, seats }, { headers: idempotency() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  };

  beforeAll(async () => {
    z = await restaurant(app, 'proposal-zone');
    await owner.query(
      `INSERT INTO location_reservation_settings (organisation_id, location_id, online_max_party, lead_minutes)
       VALUES ($1, $2, 2, 60)
       ON CONFLICT (location_id) DO UPDATE SET online_max_party = 2, lead_minutes = 60,
         version = location_reservation_settings.version + 1`,
      [z.scope.organisationId, z.scope.locationId],
    );
    // Kamer, the first zone, seats 20 in all but at most 12 at one table.
    await table(z.kamer.id, 'K3', 12);
  }, 60_000);

  it('no zone has a table for the party: 422 zoneId no-zone, and nothing is proposed', async () => {
    const asked = await askLarge('groot-geen-zone@test.nl', '2026-10-01');
    const before = await get(asked.id);
    expect(before).toMatchObject({ bookingStatus: 'request', zoneId: z.kamer.id, seatId: null });
    const res = await proposeIn(asked.id, { date: '2026-10-01', time: '20:00', version: before.version });
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(err(res).details).toEqual([{ field: 'zoneId', code: 'no-zone' }]);
    expect(await get(asked.id)).toMatchObject({ zoneId: z.kamer.id, proposal: null, version: before.version });
  });

  it('another zone has a table for the party: the proposal succeeds and accepting lands the request there', async () => {
    const zaal = await z.admin.send(
      'post',
      z.path('/zones'),
      { name: 'Zaal', sortOrder: 2 },
      { headers: idempotency() },
    );
    expect(zaal.status, JSON.stringify(zaal.body)).toBe(201);
    zaalId = Zone.parse(zaal.body).id;
    await table(zaalId, 'Z1', 16);

    const asked = await askLarge('groot-andere-zone@test.nl', '2026-10-02');
    const token = tokenOf(asked.manageUrl);
    const before = await get(asked.id);
    // The request sits in the first zone, where no table seats 14.
    expect(before).toMatchObject({ bookingStatus: 'request', zoneId: z.kamer.id, seatId: null });

    const res = await proposeIn(asked.id, { date: '2026-10-02', time: '20:00', version: before.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    // Nothing is held: the request stays where it is until the guest accepts.
    expect(Reservation.parse(res.body)).toMatchObject({
      bookingStatus: 'request',
      time: '19:00',
      zoneId: z.kamer.id,
      proposal: { date: '2026-10-02', time: '20:00' },
    });

    const shown = await view(token);
    expect(shown.proposal).toEqual({ date: '2026-10-02', time: '20:00' });
    const ok = await accept(token, shown.proposal!);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await get(asked.id)).toMatchObject({
      bookingStatus: 'confirmed',
      time: '20:00',
      zoneId: zaalId,
      proposal: null,
    });
  });

  // Alex RS: the zone moves at acceptance, so the acceptance looks for a zone again under the capacity lock.
  it('the fitting zone fills up before the guest accepts: a generic 409 NO_PROPOSAL and the request stays open as it was', async () => {
    const asked = await askLarge('groot-vol@test.nl', '2026-10-03');
    const token = tokenOf(asked.manageUrl);
    const proposed = await proposeIn(asked.id, {
      date: '2026-10-03',
      time: '20:00',
      version: (await get(asked.id)).version,
    });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(200);
    const before = await get(asked.id);
    expect(before).toMatchObject({
      bookingStatus: 'request',
      time: '19:00',
      zoneId: z.kamer.id,
      proposal: { date: '2026-10-03', time: '20:00' },
    });

    // A party of 4 in Zaal at 20:00: its 16 seats no longer carry 14 more; no other zone has a table for 14.
    await z.reservations.create(z.scope, booking({ date: '2026-10-03', time: '20:00', partySize: 4, zoneId: zaalId }), {
      actorType: 'staff',
      actorId: z.adminId,
    });

    const shown = (await view(token)).proposal!;
    expect(shown).toEqual({ date: '2026-10-03', time: '20:00' });
    const res = await accept(token, shown);
    // Codex (ZC item 6): the guest gets the one generic conflict, never the engine's zone diagnostics.
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(err(res).code).toBe('NO_PROPOSAL');
    expect(err(res).details ?? []).toEqual([]);
    expect(JSON.stringify(res.body)).not.toMatch(/zone|capacity/i);

    // Nothing of the acceptance stays: still a request at its own time and zone, the proposal still stands for
    // staff to replace, the version unchanged, and no confirmation queued or audited.
    const after = await get(asked.id);
    expect(after).toEqual(before);
    expect((await view(token)).proposal).toEqual({ date: '2026-10-03', time: '20:00' });
    expect(await mails(asked.id, 'request_confirmed')).toBe(0);
    const { rows } = await owner.query(
      "SELECT count(*)::int AS n FROM audit_event WHERE entity_id = $1 AND action = 'reservation.confirm'",
      [asked.id],
    );
    expect(rows[0].n).toBe(0);
  });
});

// Codex (ZC item 6): a zone picked instead of the request's own one must have a table the party may sit at. A
// stored table requirement (block B19), such as a wheelchair-accessible table, is never dropped by the move.
describe('a time proposed for a large request that needs an accessible table (ZC item 6, Codex)', () => {
  // Each test has its own restaurant, zones and tables, so it also runs alone.
  let a: Restaurant;
  let accessSlug = '';
  const get = async (id: string) => Reservation.parse((await a.admin.send('get', a.path(`/reservations/${id}`))).body);
  const proposeIn = (id: string, body: object) =>
    a.admin.send('post', a.path(`/reservations/${id}/proposal`), body, { headers: idempotency() });
  const zone = async (name: string, sortOrder: number) => {
    const res = await a.admin.send('post', a.path('/zones'), { name, sortOrder }, { headers: idempotency() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return Zone.parse(res.body).id;
  };
  const table = async (zoneId: string, label: string, seats: number, attributes: string[] = []) => {
    const res = await a.admin.send(
      'post',
      a.path('/tables'),
      { zoneId, label, seats, attributes },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return (res.body as { id: string }).id;
  };
  const askWheelchair = async (email: string, date: string, partySize: number) => {
    const res = await client().post(`/public/book/${accessSlug}/reservations`, {
      date,
      time: '19:00',
      partySize,
      language: 'nl',
      guest: { name: 'Toegankelijk Gezelschap', email, phone: '+31 6 1234 5678' },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const asked = PublicReservationResult.parse(res.body).reservation;
    await owner.query(`UPDATE reservation SET required_attributes = ARRAY['wheelchair'] WHERE id = $1`, [asked.id]);
    return { asked, token: tokenOf(asked.manageUrl) };
  };
  const fresh = async (name: string) => {
    a = await restaurant(app, name);
    accessSlug = `pub-${name}`;
    await owner.query(
      `INSERT INTO location_reservation_settings (organisation_id, location_id, online_max_party, lead_minutes)
       VALUES ($1, $2, 2, 60)
       ON CONFLICT (location_id) DO UPDATE SET online_max_party = 2, lead_minutes = 60,
         version = location_reservation_settings.version + 1`,
      [a.scope.organisationId, a.scope.locationId],
    );
    // Kamer, the first zone, takes the large request (20 seats) but has no table for 14.
    await table(a.kamer.id, 'K3', 12);
  };

  it('the only zone with a table for the party has no accessible table: 422 no-zone; a zone with one takes it', async () => {
    await fresh('proposal-access');
    // Zaal comes first in zone order and seats 14 at one table, but not at a wheelchair-accessible one.
    const zaal = await zone('Zaal', 2);
    await table(zaal, 'Z1', 16);
    const res = await client().post(`/public/book/${accessSlug}/reservations`, {
      date: '2026-10-05',
      time: '19:00',
      partySize: 14,
      language: 'nl',
      guest: { name: 'Toegankelijk Gezelschap', email: 'rolstoel@test.nl', phone: '+31 6 1234 5678' },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const asked = PublicReservationResult.parse(res.body).reservation;
    const token = tokenOf(asked.manageUrl);
    // Staff noted that the party needs a wheelchair-accessible table (the stored requirement, block B19).
    await owner.query(`UPDATE reservation SET required_attributes = ARRAY['wheelchair'] WHERE id = $1`, [asked.id]);
    const before = await get(asked.id);
    expect(before).toMatchObject({ bookingStatus: 'request', zoneId: a.kamer.id, requiredAttributes: ['wheelchair'] });

    const refused = await proposeIn(asked.id, { date: '2026-10-05', time: '20:00', version: before.version });
    expect(refused.status, JSON.stringify(refused.body)).toBe(422);
    expect(err(refused).details).toEqual([{ field: 'zoneId', code: 'no-zone' }]);
    expect(await get(asked.id)).toMatchObject({ zoneId: a.kamer.id, proposal: null, version: before.version });

    // Terras, later in zone order, has an accessible table for 14: the proposal and the acceptance land there.
    const terras = await zone('Terras', 3);
    await table(terras, 'T1', 16, ['wheelchair']);
    const proposed = await proposeIn(asked.id, { date: '2026-10-05', time: '20:00', version: before.version });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(200);
    const shown = await view(token);
    expect(shown.proposal).toEqual({ date: '2026-10-05', time: '20:00' });
    const ok = await accept(token, shown.proposal!);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await get(asked.id)).toMatchObject({
      bookingStatus: 'confirmed',
      time: '20:00',
      zoneId: terras,
      requiredAttributes: ['wheelchair'],
    });
  });

  // Codex (ZC item 6): the request's own zone is judged by the same rule when it is kept.
  it('the request’s own zone has no accessible table for the party: the proposal moves it to a zone with one', async () => {
    await fresh('proposal-access-own');
    const terras = await zone('Terras', 3);
    await table(terras, 'T1', 16, ['wheelchair']);
    const { asked, token } = await askWheelchair('rolstoel-eigen-zone@test.nl', '2026-10-06', 4);
    const before = await get(asked.id);
    // Kamer seats 4 at one table, but at no wheelchair-accessible table.
    expect(before).toMatchObject({ bookingStatus: 'request', zoneId: a.kamer.id, requiredAttributes: ['wheelchair'] });
    const proposed = await proposeIn(asked.id, { date: '2026-10-06', time: '20:00', version: before.version });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(200);
    const ok = await accept(token, (await view(token)).proposal!);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await get(asked.id)).toMatchObject({ bookingStatus: 'confirmed', time: '20:00', zoneId: terras });
  });

  // Codex (ZC item 6): an accessible table that is taken at the proposed time does not count.
  it('the only accessible table for the party is taken at the proposed time: 422 no-zone, nothing proposed', async () => {
    await fresh('proposal-access-taken');
    const terras = await zone('Terras', 3);
    const t1Id = await table(terras, 'T1', 16, ['wheelchair']);
    await a.reservations.create(a.scope, booking({ date: '2026-10-07', time: '20:00', partySize: 2, seatId: t1Id }), {
      actorType: 'staff',
      actorId: a.adminId,
    });
    const { asked } = await askWheelchair('rolstoel-bezet@test.nl', '2026-10-07', 14);
    const before = await get(asked.id);
    const refused = await proposeIn(asked.id, { date: '2026-10-07', time: '20:00', version: before.version });
    expect(refused.status, JSON.stringify(refused.body)).toBe(422);
    expect(err(refused).details).toEqual([{ field: 'zoneId', code: 'no-zone' }]);
    expect(await get(asked.id)).toMatchObject({ proposal: null, version: before.version });
  });
});

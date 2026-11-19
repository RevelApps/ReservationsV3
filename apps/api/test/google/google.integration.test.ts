import type { INestApplication } from '@nestjs/common';
import {
  ChannelReport,
  GoogleIntegration,
  PublicLocation,
  PublicReservationResult,
  Reservation,
} from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { err, guestClient, publicBooking, staffApi } from '../experiences/experiences-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B33 — Google Reservations, phase 1 (GGL-001; FEAT-009 P1–P4, P11;
// registers DR-96, DR-97; ADR 0011) against a real database:
//   - the page: the link with ?ref=google, the derived status in every
//     phase-1 state (P3), "I added the link", listing data, version checks,
//     the audit (§ 6.7);
//   - the origin: a booking through the link is source google, detail link;
//     only such a booking is evidence — a staff-marked Google booking never;
//   - pause and switch-off refuse Google-tagged bookings server-side and
//     leave the plain link working; re-enable restores (P4; acceptance 20);
//   - the link check (DR-97 a) and *Niet ingesteld*;
//   - Google as a channel in the reports (P11).
//
// The clock stands on Thursday 24 September 2026, 12:00 in Amsterdam.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));

async function audits(organisationId: string, prefix: string) {
  const { rows } = await owner.query<{ action: string }>(
    `SELECT action FROM audit_event WHERE organisation_id = $1 AND action LIKE $2`,
    [organisationId, `${prefix}%`],
  );
  // The fake clock stands still, so the order of writes is not recorded: compare as sorted lists.
  return rows.map((row) => row.action).sort();
}

async function google(r: Restaurant): Promise<GoogleIntegration> {
  const res = await staffApi(r)('get', r.path('/integrations/google'));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return GoogleIntegration.parse(res.body);
}

async function patch(r: Restaurant, body: object): Promise<GoogleIntegration> {
  const res = await staffApi(r)('patch', r.path('/integrations/google'), body);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return GoogleIntegration.parse(res.body);
}

const viaGoogle = (key: string, extra: Record<string, unknown> = {}) =>
  guestClient(app).post(
    `/public/book/pub-${key}/reservations`,
    publicBooking({ date: '2026-09-26', ref: 'google', ...extra }),
  );

async function reservation(r: Restaurant, id: string): Promise<Reservation> {
  const res = await staffApi(r)('get', r.path(`/reservations/${id}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return Reservation.parse(res.body);
}

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  delete process.env.PUBLIC_BOOKING_BASE_URL;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('the Google page and the derived status (P1, P3, P12; acceptance 1, 2, 13, 16)', () => {
  let r: Restaurant;
  beforeAll(async () => {
    r = await restaurant(app, 'ggl-page');
  }, 60_000);

  it('starts as "link available" with the tagged link, version 0 and nothing recorded', async () => {
    const g = await google(r);
    expect(g).toMatchObject({
      locationId: r.scope.locationId,
      state: 'active',
      status: 'link_available',
      link: 'https://reserve.test.invalid/book/pub-ggl-page?ref=google',
      linkAddedAt: null,
      check: { ok: true, problems: [], checkedAt: null },
      evidence: { firstAt: null, lastAt: null, thisMonth: 0 },
      version: 0,
    });
    const { rows } = await owner.query('SELECT 1 FROM google_integration WHERE location_id = $1', [r.scope.locationId]);
    expect(rows).toHaveLength(0);
  });

  it('"I added the link" waits for Google; a stale version changes nothing; undo returns to the start', async () => {
    const added = await patch(r, { version: 0, linkAdded: true });
    expect(added).toMatchObject({ status: 'awaiting_google', version: 1 });
    expect(added.linkAddedAt).toBe('2026-09-24T10:00:00.000Z');

    const stale = await staffApi(r)('patch', r.path('/integrations/google'), { version: 0, state: 'paused' });
    expect(stale.status).toBe(409);
    expect(err(stale).code).toBe('STALE_VERSION');
    expect((await google(r)).state).toBe('active');

    const undone = await patch(r, { version: 1, linkAdded: false });
    expect(undone).toMatchObject({ status: 'link_available', linkAddedAt: null, version: 2 });
    const again = await patch(r, { version: 2, linkAdded: true });
    expect(again.status).toBe('awaiting_google');
    expect(await audits(r.scope.organisationId, 'google.')).toEqual([
      'google.link_added',
      'google.link_added',
      'google.link_removed',
    ]);
  });

  it('stores the listing data; an empty field clears; a wrong Maps link or Place ID is refused', async () => {
    const before = await google(r);
    const saved = await patch(r, {
      version: before.version,
      location: {
        matchName: 'Tatsu',
        matchStreet: 'Oudegracht 1',
        matchPostcode: '3511 AA',
        matchLocality: 'Utrecht',
        matchPhone: '+31 30 123 4567',
        mapsUrl: 'https://maps.app.goo.gl/AbCdEf123',
        placeId: 'ChIJ2V-Mo_l1nkcRfZixfUq4DAE',
      },
    });
    expect(saved.location).toEqual({
      matchName: 'Tatsu',
      matchStreet: 'Oudegracht 1',
      matchPostcode: '3511 AA',
      matchLocality: 'Utrecht',
      matchPhone: '+31 30 123 4567',
      mapsUrl: 'https://maps.app.goo.gl/AbCdEf123',
      placeId: 'ChIJ2V-Mo_l1nkcRfZixfUq4DAE',
    });
    const cleared = await patch(r, { version: saved.version, location: { matchStreet: '' } });
    expect(cleared.location.matchStreet).toBeNull();
    expect(cleared.location.matchName).toBe('Tatsu');

    for (const location of [{ mapsUrl: 'https://example.com/maps' }, { placeId: 'not a place id!' }]) {
      const bad = await staffApi(r)('patch', r.path('/integrations/google'), { version: cleared.version, location });
      expect(bad.status).toBe(422);
      expect(err(bad).code).toBe('VALIDATION_FAILED');
    }
    const empty = await staffApi(r)('patch', r.path('/integrations/google'), { version: cleared.version });
    expect(empty.status).toBe(422);
    // Re-sending the same values changes nothing: no version step, no audit.
    const same = await patch(r, { version: cleared.version, location: { matchName: 'Tatsu' } });
    expect(same.version).toBe(cleared.version);
  });
});

describe('the origin and the evidence (P2, P3; DR-96; acceptance 4, 6, 16)', () => {
  let r: Restaurant;
  beforeAll(async () => {
    r = await restaurant(app, 'ggl-origin');
  }, 60_000);

  it('a staff-marked Google booking is "channel unknown" and never evidence; staff cannot claim the link', async () => {
    const send = staffApi(r);
    const base = { date: '2026-09-26', time: '19:00', partySize: 2, seat: { type: 'zone', id: r.kamer.id } };
    for (const [channel, detail] of [
      ['online', 'link'],
      ['counter', 'link'],
      ['online', 'google'],
      ['online', 'business_link'],
    ] as const) {
      const refused = await send('post', r.path('/reservations'), {
        ...base,
        channel,
        source: 'google',
        sourceDetail: detail,
      });
      expect(refused.status, `${channel}/${detail}`).toBe(422);
      expect(err(refused).details).toEqual([{ field: 'sourceDetail', code: 'reserved' }]);
    }
    const marked = await send('post', r.path('/reservations'), { ...base, channel: 'counter', source: 'google' });
    expect(marked.status, JSON.stringify(marked.body)).toBe(201);
    const id = (marked.body as { reservation: { id: string } }).reservation.id;
    const edited = await send('patch', r.path(`/reservations/${id}`), {
      version: (await reservation(r, id)).version,
      patch: { sourceDetail: 'link' },
    });
    expect(edited.status).toBe(422);
    expect(err(edited).details).toEqual([{ field: 'patch.sourceDetail', code: 'reserved' }]);
    expect((await google(r)).status).toBe('link_available');
  });

  it('a booking through the link is source google, detail link, and proves the connection', async () => {
    const res = await viaGoogle('ggl-origin');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const booked = await reservation(r, PublicReservationResult.parse(res.body).reservation.id);
    expect(booked).toMatchObject({ source: 'google', sourceDetail: 'link', channel: 'online' });
    const g = await google(r);
    expect(g.status).toBe('connected');
    expect(g.evidence.thisMonth).toBe(1);
    expect(g.evidence.firstAt).not.toBeNull();
    // A plain booking stays a widget booking with no detail.
    const plain = await guestClient(app).post(
      '/public/book/pub-ggl-origin/reservations',
      publicBooking({ date: '2026-09-26' }),
    );
    expect(plain.status, JSON.stringify(plain.body)).toBe(201);
    expect(await reservation(r, PublicReservationResult.parse(plain.body).reservation.id)).toMatchObject({
      source: 'widget',
      sourceDetail: null,
    });
  });

  it('a block-B37 row with detail "google" is read as the link (DR-96)', async () => {
    const other = await restaurant(app, 'ggl-legacy');
    const res = await viaGoogle('ggl-legacy');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    await owner.query(`UPDATE reservation SET source_detail = 'google' WHERE id = $1`, [
      PublicReservationResult.parse(res.body).reservation.id,
    ]);
    expect((await google(other)).status).toBe('connected');
  });
});

describe('pause, switch off and re-enable (P4; acceptance 12, 20)', () => {
  let r: Restaurant;
  beforeAll(async () => {
    r = await restaurant(app, 'ggl-pause');
  }, 60_000);

  it('refuses Google-tagged bookings server-side, keeps the plain link, and re-enabling restores', async () => {
    const neighbour = await restaurant(app, 'ggl-neighbour');
    const location = async (key: string) =>
      PublicLocation.parse((await guestClient(app).get(`/public/book/pub-${key}`)).body);
    expect((await location('ggl-pause')).google).toBe('open');

    const paused = await patch(r, { version: 0, state: 'paused' });
    expect(paused.status).toBe('deactivated');
    expect((await location('ggl-pause')).google).toBe('paused');
    const refused = await viaGoogle('ggl-pause');
    expect(refused.status).toBe(409);
    expect(err(refused).code).toBe('GOOGLE_PAUSED');
    const { rows } = await owner.query(`SELECT 1 FROM reservation WHERE location_id = $1`, [r.scope.locationId]);
    expect(rows).toHaveLength(0);
    const plain = await guestClient(app).post(
      '/public/book/pub-ggl-pause/reservations',
      publicBooking({ date: '2026-09-26' }),
    );
    expect(plain.status, JSON.stringify(plain.body)).toBe(201);
    // Another restaurant is not affected (acceptance 12).
    expect((await location('ggl-neighbour')).google).toBe('open');
    expect((await viaGoogle('ggl-neighbour')).status).toBe(201);
    expect((await google(neighbour)).status).toBe('connected');

    const off = await patch(r, { version: paused.version, state: 'off' });
    expect(off.status).toBe('deactivated');
    expect((await viaGoogle('ggl-pause')).status).toBe(409);

    const on = await patch(r, { version: off.version, state: 'active' });
    expect(on.status).toBe('link_available');
    expect((await location('ggl-pause')).google).toBe('open');
    expect((await viaGoogle('ggl-pause')).status).toBe(201);
    expect((await google(r)).status).toBe('connected');
    expect(await audits(r.scope.organisationId, 'google.')).toEqual(['google.off', 'google.on', 'google.paused']);
  });
});

describe('the link check and "not set up" (DR-97 a; § 7)', () => {
  let r: Restaurant;
  beforeAll(async () => {
    r = await restaurant(app, 'ggl-check');
  }, 60_000);

  it('records the check; no online table means "not set up"; restoring it makes the link available again', async () => {
    const ok = await staffApi(r)('post', r.path('/integrations/google/reachability'), {});
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const checked = GoogleIntegration.parse(ok.body);
    expect(checked.check).toEqual({ ok: true, problems: [], checkedAt: '2026-09-24T10:00:00.000Z' });
    expect(checked.version).toBe(1);

    await owner.query(`UPDATE zone SET online_bookable = false WHERE location_id = $1`, [r.scope.locationId]);
    const g = await google(r);
    expect(g.status).toBe('not_set_up');
    expect(g.check.problems).toEqual(['no_online_table']);
    const failed = GoogleIntegration.parse(
      (await staffApi(r)('post', r.path('/integrations/google/reachability'), {})).body,
    );
    expect(failed.check.ok).toBe(false);
    const { rows } = await owner.query<{ ok: boolean }>(
      `SELECT last_check_ok AS ok FROM google_integration WHERE location_id = $1`,
      [r.scope.locationId],
    );
    expect(rows[0]?.ok).toBe(false);

    await owner.query(`UPDATE zone SET online_bookable = true WHERE location_id = $1`, [r.scope.locationId]);
    await owner.query(`UPDATE service SET active = false WHERE location_id = $1`, [r.scope.locationId]);
    expect((await google(r)).check.problems).toEqual(['no_service']);
    await owner.query(`UPDATE service SET active = true WHERE location_id = $1`, [r.scope.locationId]);
    expect((await google(r)).status).toBe('link_available');
    expect(await audits(r.scope.organisationId, 'google.')).toEqual(['google.link_checked', 'google.link_checked']);
  });
});

describe('Google as a channel in the reports (P11; acceptance 11)', () => {
  let r: Restaurant;
  beforeAll(async () => {
    r = await restaurant(app, 'ggl-report');
  }, 60_000);

  it('counts per origin, weekday and arrival hour; cancellations apart; no revenue', async () => {
    const first = await viaGoogle('ggl-report', { time: '18:00', partySize: 2 });
    const second = await viaGoogle('ggl-report', { date: '2026-09-28', time: '19:30', partySize: 4 });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    const cancelledId = PublicReservationResult.parse(second.body).reservation.id;
    const cancelled = await staffApi(r)('post', r.path(`/reservations/${cancelledId}/cancel`), {
      version: (await reservation(r, cancelledId)).version,
    });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    const send = staffApi(r);
    const marked = await send('post', r.path('/reservations'), {
      date: '2026-09-26',
      time: '20:00',
      partySize: 3,
      seat: { type: 'zone', id: r.kamer.id },
      channel: 'counter',
      source: 'google',
    });
    expect(marked.status, JSON.stringify(marked.body)).toBe(201);
    const plain = await guestClient(app).post(
      '/public/book/pub-ggl-report/reservations',
      publicBooking({ date: '2026-09-26' }),
    );
    expect(plain.status).toBe(201);

    const res = await send('get', r.path('/reports/channels?source=google&from=2026-09-01&to=2026-09-30'));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const report = ChannelReport.parse(res.body);
    expect(report.origins).toEqual([
      { origin: 'link', reservations: 1, guests: 2, cancellations: 1, noShows: 0 },
      { origin: 'unknown', reservations: 1, guests: 3, cancellations: 0, noShows: 0 },
    ]);
    // Saturday 26 September: 2 + 3 guests; the cancelled Monday booking counts no guests.
    expect(report.weekdays).toEqual([0, 0, 0, 0, 0, 5, 0]);
    expect(report.hours[18]).toBe(2);
    expect(report.hours[20]).toBe(3);
    expect(report.hours.reduce((a, b) => a + b, 0)).toBe(5);
    expect(report.allReservations).toBe(3);
    expect(report.revenue).toBeNull();

    for (const query of [
      'source=widget&from=2026-09-01&to=2026-09-30',
      'source=google&from=2026-09-30&to=2026-09-01',
      'source=google&from=2025-01-01&to=2026-09-30',
    ]) {
      const bad = await send('get', r.path(`/reports/channels?${query}`));
      expect(bad.status, query).toBe(422);
    }
  });
});

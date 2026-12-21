import type { INestApplication } from '@nestjs/common';
import {
  BookingExperience,
  BookingExperienceList,
  ExperienceOffers,
  ExperienceReport,
  ManageView,
  PublicHold,
  PublicLocation,
  PublicReservationResult,
  Reservation,
  ReservationResult,
} from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { eventually, startTestWorker } from '../support/test-worker';
import {
  err,
  experienceBody,
  guestClient,
  publicBooking,
  publishedExperience,
  setMasterSwitch,
  staffApi,
} from './experiences-setup';

// Block B32 — Booking Experiences and rewards (EXP-001; FEAT-007; ADR 0008;
// register DR-95) against a real database:
//   - settings: created paused, validated, published only when complete,
//     version-checked, audited, deleted only while unused;
//   - the booking page: the flag and the offers follow the master switch and
//     publication; no offer for a party out of range or a large-party request;
//     an offered time passes the normal availability check;
//   - booking an offer: the agreement is frozen and the reward shown to the
//     guest without the internal name or cost; the experience's table
//     duration; a refused offer books nothing (409 EXPERIENCE_UNAVAILABLE);
//   - the cap counts live reservations only: a cancellation frees the place,
//     restoring re-checks it;
//   - rewards: issued once, corrected by reversal, never deleted; a move asks
//     keep or drop;
//   - the signals and the report.
//
// The clock stands on Thursday 24 September 2026, 12:00 in Amsterdam.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let worker: Awaited<ReturnType<typeof startTestWorker>>;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));

async function audit(organisationId: string, action: string, entityId: string) {
  const { rows } = await owner.query<{ before: Record<string, unknown> | null; after: Record<string, unknown> | null }>(
    `SELECT before_json AS before, after_json AS after FROM audit_event
      WHERE organisation_id = $1 AND action = $2 AND entity_id = $3 ORDER BY occurred_at`,
    [organisationId, action, entityId],
  );
  return rows;
}

const offersPath = (key: string, date: string, time: string, pax: number) =>
  `/public/book/pub-${key}/experiences?date=${date}&time=${time}&pax=${pax}`;

async function offers(key: string, date: string, time: string, pax = 2) {
  const res = await guestClient(app).get(offersPath(key, date, time, pax));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ExperienceOffers.parse(res.body).offers;
}

async function reload(r: Restaurant, id: string): Promise<Reservation> {
  const res = await staffApi(r)('get', r.path(`/reservations/${id}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return Reservation.parse(res.body);
}

async function bookOffer(key: string, experienceId: string, extra: Record<string, unknown> = {}) {
  return guestClient(app).post(
    `/public/book/pub-${key}/reservations`,
    publicBooking({ experience: { id: experienceId, originalTime: '19:30' }, ...extra }),
  );
}

async function booked(key: string, experienceId: string, extra: Record<string, unknown> = {}) {
  const res = await bookOffer(key, experienceId, extra);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return PublicReservationResult.parse(res.body).reservation;
}

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  process.env.PUBLIC_BOOKING_BASE_URL = 'https://reserve.test.invalid/';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  worker = await startTestWorker(tdb.appUrl, { now: () => clock.now() });
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  delete process.env.PUBLIC_BOOKING_BASE_URL;
  await worker?.stop();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('settings (S5, P1, P15, P16; acceptance 1, 12)', () => {
  let r: Restaurant;
  beforeAll(async () => {
    r = await restaurant(app, 'exp-set');
  }, 60_000);

  it('a new experience starts paused, is published only when complete, and every change is audited', async () => {
    const send = staffApi(r);
    const incomplete = await send(
      'post',
      r.path('/booking-experiences'),
      experienceBody({ fixedTimes: [], shiftEarlier: [], shiftLater: [] }),
    );
    expect(incomplete.status, JSON.stringify(incomplete.body)).toBe(201);
    const draft = BookingExperience.parse(incomplete.body);
    expect(draft).toMatchObject({ status: 'paused', version: 1, usage: { today: 0, total: 0, ever: 0 } });
    expect(draft.smart).toEqual({ available: true, limitation: null });

    const refused = await send('post', r.path(`/booking-experiences/${draft.id}/activate`), { version: 1 });
    expect(refused.status).toBe(422);
    expect(err(refused).code).toBe('EXPERIENCE_INCOMPLETE');
    expect(err(refused).details).toEqual([{ field: 'fixedTimes', code: 'required' }]);

    const saved = await send('put', r.path(`/booking-experiences/${draft.id}`), {
      ...experienceBody({ shiftEarlier: [60] }),
      version: 1,
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const stale = await send('put', r.path(`/booking-experiences/${draft.id}`), { ...experienceBody(), version: 1 });
    expect(stale.status).toBe(409);
    expect(err(stale).code).toBe('STALE_VERSION');

    const active = await send('post', r.path(`/booking-experiences/${draft.id}/activate`), { version: 2 });
    expect(active.status, JSON.stringify(active.body)).toBe(200);
    expect(BookingExperience.parse(active.body)).toMatchObject({ status: 'active', version: 3, shiftEarlier: [60] });

    // An active experience must stay complete.
    const emptied = await send('put', r.path(`/booking-experiences/${draft.id}`), {
      ...experienceBody({ fixedTimes: [], shiftEarlier: [], shiftLater: [] }),
      version: 3,
    });
    expect(emptied.status).toBe(422);
    expect(err(emptied).code).toBe('EXPERIENCE_INCOMPLETE');

    const list = BookingExperienceList.parse((await send('get', r.path('/booking-experiences'))).body);
    expect(list).toMatchObject({ enabled: true, today: '2026-09-24' });
    expect(list.items.map((x) => x.id)).toEqual([draft.id]);

    expect(await audit(r.scope.organisationId, 'bookingexperience.create', draft.id)).toHaveLength(1);
    expect(await audit(r.scope.organisationId, 'bookingexperience.update', draft.id)).toHaveLength(1);
    const [activated] = await audit(r.scope.organisationId, 'bookingexperience.activate', draft.id);
    expect(activated?.before?.status).toBe('paused');
    expect(activated?.after?.status).toBe('active');
  });

  it('refuses inconsistent values instead of correcting them (P16)', async () => {
    const send = staffApi(r);
    const res = await send('post', r.path('/booking-experiences'), experienceBody({ minParty: 6, maxParty: 2 }));
    expect(res.status).toBe(422);
    expect(err(res).details?.map((d) => d.field)).toContain('maxParty');
    const outside = await send('post', r.path('/booking-experiences'), experienceBody({ fixedTimes: ['19:00'] }));
    expect(outside.status).toBe(422);
  });

  it('an unused experience can be deleted; one a reservation carried only paused (acceptance 12)', async () => {
    const send = staffApi(r);
    const unused = BookingExperience.parse(
      (await send('post', r.path('/booking-experiences'), experienceBody({ name: 'Test' }))).body,
    );
    expect((await send('delete', r.path(`/booking-experiences/${unused.id}`))).status).toBe(204);
    expect((await send('get', r.path(`/booking-experiences/${unused.id}`))).status).toBe(404);
    expect(await audit(r.scope.organisationId, 'bookingexperience.delete', unused.id)).toHaveLength(1);

    const used = await publishedExperience(r, {
      name: 'In gebruik',
      windowEnd: '19:00',
      fixedTimes: [],
      shiftEarlier: [60],
    });
    await booked('exp-set', used.id, { time: '18:30', experience: { id: used.id, originalTime: '19:30' } });
    const refused = await send('delete', r.path(`/booking-experiences/${used.id}`));
    expect(refused.status).toBe(409);
    expect(err(refused).code).toBe('EXPERIENCE_IN_USE');
    const paused = await send('post', r.path(`/booking-experiences/${used.id}/pause`), { version: used.version });
    expect(paused.status).toBe(200);
    expect(BookingExperience.parse(paused.body)).toMatchObject({ status: 'paused', usage: { ever: 1 } });
  });
});

describe('the booking page (P3, P18; acceptance 2, 3, 10, 11)', () => {
  let r: Restaurant;
  let x: BookingExperience;
  beforeAll(async () => {
    r = await restaurant(app, 'exp-page');
  }, 60_000);

  it('without a published experience the page is unchanged: no flag, no offers', async () => {
    const page = PublicLocation.parse((await guestClient(app).get('/public/book/pub-exp-page')).body);
    expect(page.bookingExperiences).toBe(false);
    expect(await offers('exp-page', '2026-10-02', '19:30')).toEqual([]);
  });

  it('a published experience is offered for a chosen time it can move', async () => {
    x = await publishedExperience(r);
    const page = PublicLocation.parse((await guestClient(app).get('/public/book/pub-exp-page')).body);
    expect(page.bookingExperiences).toBe(true);
    const found = await offers('exp-page', '2026-10-02', '19:30');
    expect(found).toEqual([
      {
        experienceId: x.id,
        alternativeTime: '17:30',
        occurrence: null,
        durationMinutes: 90,
        title: 'Kom iets eerder',
        text: 'Kies {alternative} in plaats van {chosen} en krijg {reward}.',
        reward: { label: 'een gratis welkomstdrankje', basis: 'per_person', quantity: 1 },
        conditions: 'Bij aankomst vóór 18:00.',
        translations: {},
      },
    ]);
    // The internal name, description and cost never reach the guest (P14).
    const raw = JSON.stringify((await guestClient(app).get(offersPath('exp-page', '2026-10-02', '19:30', 2))).body);
    for (const secret of ['Vroege vogels', 'Vult de eerste ronde', '4.50']) expect(raw).not.toContain(secret);
  });

  it('nothing for the alternative itself, a party out of range or a large-party request', async () => {
    expect(await offers('exp-page', '2026-10-02', '17:30')).toEqual([]);
    expect(await offers('exp-page', '2026-10-02', '19:30', 1)).toEqual([]);
    await owner.query('UPDATE location_reservation_settings SET online_max_party = 4 WHERE location_id = $1', [
      r.scope.locationId,
    ]);
    // Six is inside the experience's range but a request online (O5).
    expect(await offers('exp-page', '2026-10-02', '19:30', 6)).toEqual([]);
    await owner.query('UPDATE location_reservation_settings SET online_max_party = NULL WHERE location_id = $1', [
      r.scope.locationId,
    ]);
  });

  it('an alternative without a free table is not offered (one availability check; acceptance 10)', async () => {
    const send = staffApi(r);
    // Fill every table at 17:30 on the 9th for two hours.
    for (const table of [r.k1, r.k2, r.s1, r.s2]) {
      const res = await send('post', r.path('/reservations'), {
        date: '2026-10-09',
        time: '17:30',
        partySize: 2,
        channel: 'counter',
        durationMinutes: 120,
        seat: { type: 'table', id: table.id },
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    expect(await offers('exp-page', '2026-10-09', '19:30')).toEqual([]);
    expect(await offers('exp-page', '2026-10-02', '19:30')).toHaveLength(1);
  });

  it('the master switch takes every offer away at once, and back (P18; DR-95 d)', async () => {
    await setMasterSwitch(r, false);
    const page = PublicLocation.parse((await guestClient(app).get('/public/book/pub-exp-page')).body);
    expect(page.bookingExperiences).toBe(false);
    expect(await offers('exp-page', '2026-10-02', '19:30')).toEqual([]);
    const refused = await bookOffer('exp-page', x.id);
    expect(refused.status).toBe(409);
    expect(err(refused)).toMatchObject({
      code: 'EXPERIENCE_UNAVAILABLE',
      details: [{ field: 'experience', code: 'inactive' }],
    });
    await setMasterSwitch(r, true);
    expect(await offers('exp-page', '2026-10-02', '19:30')).toHaveLength(1);
  });

  it('shown and selected count once per widget session and offer (P13; DR-19)', async () => {
    const event = (kind: 'shown' | 'selected', sessionId: string) =>
      guestClient(app).post('/public/book/pub-exp-page/experience-events', {
        sessionId,
        experienceId: x.id,
        date: '2026-10-02',
        chosenTime: '19:30',
        alternativeTime: '17:30',
        partySize: 2,
        kind,
      });
    const session = '0192f0a0-0000-7000-8000-00000000aa01';
    expect((await event('shown', session)).status).toBe(202);
    expect((await event('shown', session)).status).toBe(202);
    expect((await event('selected', session)).status).toBe(202);
    expect((await event('shown', '0192f0a0-0000-7000-8000-00000000aa02')).status).toBe(202);
    const { rows } = await owner.query<{ kind: string; n: number }>(
      `SELECT kind, count(*)::int AS n FROM booking_experience_event WHERE experience_id = $1 GROUP BY kind ORDER BY kind`,
      [x.id],
    );
    expect(rows).toEqual([
      { kind: 'selected', n: 1 },
      { kind: 'shown', n: 2 },
    ]);
    const unknown = await guestClient(app).post('/public/book/pub-exp-page/experience-events', {
      sessionId: session,
      experienceId: '0192f0a0-0000-7000-8000-00000000ffff',
      date: '2026-10-02',
      chosenTime: '19:30',
      alternativeTime: '17:30',
      partySize: 2,
      kind: 'shown',
    });
    expect(unknown.status).toBe(422);
  });
});

describe('booking an offer (P2, P4, P5, P8, P14; acceptance 4, 6, 7)', () => {
  let r: Restaurant;
  let x: BookingExperience;
  beforeAll(async () => {
    r = await restaurant(app, 'exp-book');
    x = await publishedExperience(r);
  }, 60_000);

  it('freezes the agreement; the guest sees the reward, never the internal name or the cost', async () => {
    const res = await bookOffer('exp-book', x.id, { partySize: 3 });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const result = PublicReservationResult.parse(res.body).reservation;
    expect(result.durationMinutes).toBe(90);
    expect(result.experience).toEqual({
      title: 'Kom iets eerder',
      rewardLabel: 'een gratis welkomstdrankje',
      rewardBasis: 'per_person',
      rewardQuantity: 1,
      total: 3,
      conditions: 'Bij aankomst vóór 18:00.',
      originalTime: '19:30',
      active: true,
    });
    for (const secret of ['Vroege vogels', '4.50']) expect(JSON.stringify(res.body)).not.toContain(secret);

    const token = result.manageUrl.slice(result.manageUrl.lastIndexOf('/') + 1);
    const manage = ManageView.parse((await guestClient(app).get(`/manage/${token}`)).body);
    expect(manage.reservation.experience).toEqual(result.experience);

    const stored = await reload(r, result.id);
    expect(stored).toMatchObject({ hasExperience: true, experienceIssued: false, durationMinutes: 90 });
    expect(stored.experience).toMatchObject({
      experienceId: x.id,
      experienceName: 'Vroege vogels',
      bookedDate: '2026-10-02',
      bookedTime: '17:30',
      originalTime: '19:30',
      rewardUnitCost: '4.50',
      status: 'active',
      total: 3,
      used: 0,
      open: 3,
      redemptions: [],
    });
    expect(await audit(r.scope.organisationId, 'reservation.experience_attached', result.id)).toHaveLength(1);

    // Editing the experience later never changes what was promised (P2).
    const send = staffApi(r);
    const edited = await send('put', r.path(`/booking-experiences/${x.id}`), {
      ...experienceBody({ rewardLabel: 'een bitterbal', rewardUnitCost: '1.00' }),
      version: x.version,
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    x = BookingExperience.parse(edited.body);
    expect((await reload(r, result.id)).experience).toMatchObject({
      rewardLabel: 'een gratis welkomstdrankje',
      rewardUnitCost: '4.50',
    });
  });

  it('FEAT-019: a guest booking in German gets the texts the restaurant wrote in German, frozen in the agreement', async () => {
    const send = staffApi(r);
    const res = await send('put', r.path(`/booking-experiences/${x.id}`), {
      ...experienceBody({ rewardLabel: 'een bitterbal', rewardUnitCost: '1.00' }),
      translations: { de: { guestTitle: 'Etwas früher kommen', rewardLabel: 'ein Bitterbal', guestConditions: ' ' } },
      version: x.version,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    x = BookingExperience.parse(res.body);
    expect(x.translations).toEqual({ de: { guestTitle: 'Etwas früher kommen', rewardLabel: 'ein Bitterbal' } });
    const offered = await offers('exp-book', '2026-10-02', '19:30');
    expect(offered[0]!.translations).toEqual(x.translations);
    const german = await booked('exp-book', x.id, { language: 'de', partySize: 2 });
    expect(german.experience).toMatchObject({
      title: 'Etwas früher kommen',
      rewardLabel: 'ein Bitterbal',
      // No German conditions: the restaurant's own text.
      conditions: 'Bij aankomst vóór 18:00.',
    });
    const dutch = await booked('exp-book', x.id, { partySize: 2 });
    expect(dutch.experience).toMatchObject({ title: 'Kom iets eerder', rewardLabel: 'een bitterbal' });
  });

  it('the confirmation e-mail names the agreed reward for the party, never the internal name or cost', async () => {
    const to = 'exp-mail@example.test';
    const res = await bookOffer('exp-book', x.id, {
      date: '2026-10-04',
      partySize: 4,
      guest: { name: 'Mila Mail', email: to, phone: '+31 6 1234 5678' },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const [mail] = await eventually(() => {
      const sent = worker.transport.to(to);
      expect(sent).toHaveLength(1);
      return sent;
    });
    // Booked after the edit above, so this agreement froze the new label.
    expect(mail!.text).toContain('Booking Experience: 4× bitterbal — Bij aankomst vóór 18:00.');
    for (const secret of ['Vroege vogels', 'Vult de eerste ronde', '1.00']) {
      expect(mail!.subject + mail!.text + mail!.html).not.toContain(secret);
    }
  });

  it('a hold for an offer lasts the experience duration, and the booking consumes it', async () => {
    const guest = guestClient(app);
    const held = await guest.post('/public/book/pub-exp-book/holds', {
      date: '2026-10-03',
      time: '17:30',
      partySize: 2,
      experienceId: x.id,
    });
    expect(held.status, JSON.stringify(held.body)).toBe(201);
    const hold = PublicHold.parse(held.body);
    expect(hold.durationMinutes).toBe(90);
    const res = await guest.post(
      '/public/book/pub-exp-book/reservations',
      publicBooking({ date: '2026-10-03', holdId: hold.id, experience: { id: x.id, originalTime: '19:30' } }),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(PublicReservationResult.parse(res.body).reservation.experience?.active).toBe(true);
  });

  it('a refused offer books nothing (P5)', async () => {
    const { rows: before } = await owner.query('SELECT count(*)::int AS n FROM reservation WHERE location_id = $1', [
      r.scope.locationId,
    ]);
    // 18:00 is not an alternative of 19:30 for this experience.
    const mismatch = await bookOffer('exp-book', x.id, { time: '18:00' });
    expect(mismatch.status).toBe(409);
    expect(err(mismatch)).toMatchObject({
      code: 'EXPERIENCE_UNAVAILABLE',
      details: [{ field: 'experience', code: 'time_mismatch' }],
    });
    const outOfRange = await bookOffer('exp-book', x.id, { partySize: 1 });
    expect(err(outOfRange).details).toEqual([{ field: 'experience', code: 'not_valid' }]);
    const unknown = await bookOffer('exp-book', '0192f0a0-0000-7000-8000-00000000ffff');
    expect(unknown.status).toBe(422);
    expect(err(unknown).details).toEqual([{ field: 'experience.id', code: 'unknown' }]);
    const { rows: after } = await owner.query('SELECT count(*)::int AS n FROM reservation WHERE location_id = $1', [
      r.scope.locationId,
    ]);
    expect(after).toEqual(before);
  });

  it('a paused experience is refused, even while the page still shows it (O8)', async () => {
    const paused = await staffApi(r)('post', r.path(`/booking-experiences/${x.id}/pause`), { version: x.version });
    x = BookingExperience.parse(paused.body);
    const res = await bookOffer('exp-book', x.id, { date: '2026-10-05' });
    expect(res.status).toBe(409);
    expect(err(res).details).toEqual([{ field: 'experience', code: 'inactive' }]);
    const active = await staffApi(r)('post', r.path(`/booking-experiences/${x.id}/activate`), { version: x.version });
    x = BookingExperience.parse(active.body);
  });
});

describe('the cap counts live reservations (P6, O10; acceptance 8, 9)', () => {
  let r: Restaurant;
  let x: BookingExperience;
  beforeAll(async () => {
    r = await restaurant(app, 'exp-cap');
    x = await publishedExperience(r, { dailyCap: 1, totalCap: 2 });
  }, 60_000);

  it('the last place goes once; a cancellation frees it; restoring re-checks it', async () => {
    const first = await booked('exp-cap', x.id);
    expect(await offers('exp-cap', '2026-10-02', '19:30')).toEqual([]);
    const full = await bookOffer('exp-cap', x.id);
    expect(full.status).toBe(409);
    expect(err(full).details).toEqual([{ field: 'experience', code: 'cap_reached' }]);

    const send = staffApi(r);
    const cancelled = await send('post', r.path(`/reservations/${first.id}/cancel`), {});
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(await offers('exp-cap', '2026-10-02', '19:30')).toHaveLength(1);
    // A party of three takes a four-top, so the cancelled one's table stays free:
    // capacity accepts the restore and the cap decides (ADR 0008 lock order).
    await booked('exp-cap', x.id, { partySize: 3 });

    // The cancelled one comes back only if the cap allows it.
    const restore = await send('post', r.path(`/reservations/${first.id}/restore`), {});
    expect(restore.status).toBe(409);
    expect(err(restore)).toMatchObject({
      code: 'EXPERIENCE_UNAVAILABLE',
      details: [{ field: 'experience', code: 'cap_reached' }],
    });
    expect((await reload(r, first.id)).bookingStatus).toBe('cancelled');
  });

  it('the campaign cap counts every date', async () => {
    await booked('exp-cap', x.id, { date: '2026-10-03' });
    const over = await bookOffer('exp-cap', x.id, { date: '2026-10-04' });
    expect(over.status).toBe(409);
    expect(err(over).details).toEqual([{ field: 'experience', code: 'cap_reached' }]);
  });
});

describe('rewards (P7; DR-95 b; acceptance 5, 13, 14)', () => {
  let r: Restaurant;
  let x: BookingExperience;
  beforeAll(async () => {
    r = await restaurant(app, 'exp-reward');
    x = await publishedExperience(r);
  }, 60_000);

  it('issued once for what is open; a correction reverses, never deletes', async () => {
    const send = staffApi(r);
    const made = await booked('exp-reward', x.id, { partySize: 4 });
    let current = await reload(r, made.id);

    const stale = await send('post', r.path(`/reservations/${made.id}/redemptions`), { version: current.version + 5 });
    expect(stale.status).toBe(409);
    expect(err(stale).code).toBe('STALE_VERSION');

    const issued = await send('post', r.path(`/reservations/${made.id}/redemptions`), { version: current.version });
    expect(issued.status, JSON.stringify(issued.body)).toBe(201);
    current = Reservation.parse(issued.body);
    expect(current).toMatchObject({ experienceIssued: true, experience: { total: 4, used: 4, open: 0 } });
    const redemption = current.experience!.redemptions[0]!;
    expect(redemption).toMatchObject({ quantity: 4, source: 'back_office', status: 'applied', appliedBy: r.adminId });

    const again = await send('post', r.path(`/reservations/${made.id}/redemptions`), { version: current.version });
    expect(again.status).toBe(409);
    expect(err(again).code).toBe('EXPERIENCE_ALREADY_ISSUED');

    const reversed = await send('post', r.path(`/reservations/${made.id}/redemptions/${redemption.id}/reverse`), {
      version: current.version,
      reason: 'Verkeerde reservering',
    });
    expect(reversed.status, JSON.stringify(reversed.body)).toBe(200);
    current = Reservation.parse(reversed.body);
    expect(current).toMatchObject({ experienceIssued: false, experience: { used: 0, open: 4 } });
    expect(current.experience!.redemptions).toEqual([
      expect.objectContaining({ id: redemption.id, status: 'reversed', reversalReason: 'Verkeerde reservering' }),
    ]);
    // Reversing again changes nothing.
    const twice = await send('post', r.path(`/reservations/${made.id}/redemptions/${redemption.id}/reverse`), {
      version: current.version,
      reason: 'Nogmaals',
    });
    expect(twice.status).toBe(200);
    expect(Reservation.parse(twice.body).version).toBe(current.version);

    const [issuedAudit] = await audit(r.scope.organisationId, 'reservation.experience_reward_issued', made.id);
    expect(issuedAudit?.after).toMatchObject({ used: 4, total: 4, quantity: 4 });
    const [corrected] = await audit(r.scope.organisationId, 'reservation.experience_reward_corrected', made.id);
    expect(corrected?.before).toMatchObject({ status: 'applied', quantity: 4 });
    expect(JSON.stringify(corrected)).not.toContain('Verkeerde reservering');
  });

  it('nothing is issued on a reservation without an experience (404) or a cancelled one (409)', async () => {
    const send = staffApi(r);
    const plain = await send('post', r.path('/reservations'), {
      date: '2026-10-06',
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat: { type: 'zone', id: r.kamer.id },
    });
    const reservation = ReservationResult.parse(plain.body).reservation;
    expect(reservation.experience).toBeNull();
    const none = await send('post', r.path(`/reservations/${reservation.id}/redemptions`), {
      version: reservation.version,
    });
    expect(none.status).toBe(404);

    const made = await booked('exp-reward', x.id, { date: '2026-10-06' });
    await send('post', r.path(`/reservations/${made.id}/cancel`), {});
    const current = await reload(r, made.id);
    const refused = await send('post', r.path(`/reservations/${made.id}/redemptions`), { version: current.version });
    expect(refused.status).toBe(409);
    expect(err(refused).code).toBe('RESERVATION_NOT_LIVE');
  });

  it('moving the date or time asks to keep or drop the reward (O2; acceptance 5)', async () => {
    const send = staffApi(r);
    const made = await booked('exp-reward', x.id, { date: '2026-10-07' });
    let current = await reload(r, made.id);
    const move = (patch: Record<string, unknown>) =>
      send('patch', r.path(`/reservations/${made.id}`), { version: current.version, patch });

    const missing = await move({ time: '18:00' });
    expect(missing.status).toBe(422);
    expect(err(missing).details).toEqual([{ field: 'experienceDecision', code: 'required' }]);
    const notApplicable = await move({ partySize: 3, experienceDecision: 'keep' });
    expect(notApplicable.status).toBe(422);
    expect(err(notApplicable).details).toEqual([{ field: 'experienceDecision', code: 'not_applicable' }]);

    const kept = await move({ time: '18:00', experienceDecision: 'keep' });
    expect(kept.status, JSON.stringify(kept.body)).toBe(200);
    current = ReservationResult.parse(kept.body).reservation;
    expect(current.experience).toMatchObject({ status: 'active', bookedTime: '17:30' });
    expect(await audit(r.scope.organisationId, 'reservation.experience_kept', made.id)).toHaveLength(1);

    // Once something was issued it cannot simply be dropped.
    const issued = await send('post', r.path(`/reservations/${made.id}/redemptions`), { version: current.version });
    current = Reservation.parse(issued.body);
    const redeemed = await move({ time: '18:30', experienceDecision: 'drop' });
    expect(redeemed.status).toBe(409);
    expect(err(redeemed).code).toBe('EXPERIENCE_REDEEMED');
    const reversed = await send(
      'post',
      r.path(`/reservations/${made.id}/redemptions/${current.experience!.redemptions[0]!.id}/reverse`),
      { version: current.version, reason: 'Toch niet' },
    );
    current = Reservation.parse(reversed.body);

    const dropped = await move({ time: '18:30', experienceDecision: 'drop' });
    expect(dropped.status, JSON.stringify(dropped.body)).toBe(200);
    current = ReservationResult.parse(dropped.body).reservation;
    // The agreement stays on record; the gift icon goes (hasExperience = a live agreement).
    expect(current).toMatchObject({ hasExperience: false, experience: { status: 'dropped', open: 0 } });
    expect(await audit(r.scope.organisationId, 'reservation.experience_dropped', made.id)).toHaveLength(1);
    // A dropped reward is not issued and needs no decision any more.
    const after = await send('post', r.path(`/reservations/${made.id}/redemptions`), { version: current.version });
    expect(err(after).code).toBe('EXPERIENCE_DROPPED');
    current = await reload(r, made.id);
    expect((await move({ time: '19:00' })).status).toBe(200);
  });
});

describe('the report (P12; acceptance 15)', () => {
  let r: Restaurant;
  let x: BookingExperience;
  beforeAll(async () => {
    r = await restaurant(app, 'exp-report');
    x = await publishedExperience(r, { rewardUnitCost: '3.25' });
  }, 60_000);

  it('figures equal the stored data: shown, selected, booked, booked at another time, issued and cost', async () => {
    const send = staffApi(r);
    const signal = (kind: 'shown' | 'selected', sessionId: string) =>
      guestClient(app).post('/public/book/pub-exp-report/experience-events', {
        sessionId,
        experienceId: x.id,
        date: '2026-09-25',
        chosenTime: '19:30',
        alternativeTime: '17:30',
        partySize: 2,
        kind,
      });
    await signal('shown', '0192f0a0-0000-7000-8000-00000000bb01');
    await signal('shown', '0192f0a0-0000-7000-8000-00000000bb02');
    await signal('selected', '0192f0a0-0000-7000-8000-00000000bb01');
    const one = await booked('exp-report', x.id, { date: '2026-09-25', partySize: 2 });
    await booked('exp-report', x.id, { date: '2026-09-25', partySize: 3, time: '17:30' });
    const cancelled = await booked('exp-report', x.id, { date: '2026-09-25', partySize: 2 });
    await send('post', r.path(`/reservations/${cancelled.id}/cancel`), {});
    const current = await reload(r, one.id);
    await send('post', r.path(`/reservations/${one.id}/redemptions`), { version: current.version });

    const res = await send('get', r.path('/reports/booking-experiences?from=2026-09-20&to=2026-09-30'));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const report = ExperienceReport.parse(res.body);
    expect(report.items).toEqual([
      {
        experienceId: x.id,
        name: 'Vroege vogels',
        status: 'active',
        shown: 2,
        selected: 1,
        booked: 2,
        bookedOtherTime: 2,
        issued: 2,
        estimatedCost: '6.50',
      },
    ]);
    // Evenings run up to today only: the 25th appears once the clock passes it.
    expect(report.evenings.some((e) => e.date === '2026-09-25')).toBe(false);
    clock.advance(2 * 24 * 60 * 60_000);
    try {
      const later = ExperienceReport.parse(
        (await send('get', r.path('/reports/booking-experiences?from=2026-09-25&to=2026-09-25'))).body,
      );
      expect(later.evenings).toEqual([
        { date: '2026-09-25', windowStart: '17:00', windowEnd: '18:00', firstRound: 2, withExperience: 2, turns: 1 },
      ]);
    } finally {
      clock.advance(-2 * 24 * 60 * 60_000);
    }

    const tooLong = await send('get', r.path('/reports/booking-experiences?from=2026-01-01&to=2026-09-30'));
    expect(tooLong.status).toBe(422);
  });
});

describe('an alternative that is only a request (DR-191 (B), review round 3)', () => {
  it('an experience without a fixed duration never offers a time that only a request zone can take', async () => {
    const r = await restaurant(app, 'exp-req');
    await publishedExperience(r, { durationMinutes: null });
    // Serre is a request zone (the private room); Kamer books at once.
    await owner.query(`UPDATE zone SET booking_mode = 'request' WHERE id = $1`, [r.serre.id]);
    expect(await offers('exp-req', '2026-10-02', '19:30')).toHaveLength(1);
    // Kamer full at 17:30: that time is only a request (Serre), which holds no table — no offer.
    const send = staffApi(r);
    for (const table of [r.k1, r.k2]) {
      const res = await send('post', r.path('/reservations'), {
        date: '2026-10-02',
        time: '17:30',
        partySize: 2,
        channel: 'counter',
        durationMinutes: 120,
        seat: { type: 'table', id: table.id },
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    const slot = (
      await guestClient(app).get('/public/book/pub-exp-req/availability?date=2026-10-02&pax=2')
    ).body.slots.find((s: { time: string }) => s.time === '17:30');
    expect(slot?.route).toBe('request');
    expect(await offers('exp-req', '2026-10-02', '19:30')).toEqual([]);
  });
});

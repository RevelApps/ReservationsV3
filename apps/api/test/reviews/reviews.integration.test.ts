import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, ManageReview, ReservationResult, Review, ReviewList } from '@guestit/contracts';
import { sha256 } from '@guestit/backend';
import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { createStaff } from '../support/auth-client';
import { grant, idempotency, signIn } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// FEAT-024 P10 — guest reviews (prototype v48 `SCR.reviews`; register
// DR-161 af) against the real api and database:
//   - the guest's review page behind the reservation's manage token opens
//     once the visit is over, takes one review and then shows it;
//   - staff list the reviews with the average, distribution and topics, and
//     reply with the version (guest.read / guest.modify), audited without text;
//   - anonymising the guest clears text and reply, the score stays;
//   - floor staff without guest.modify cannot reply; another organisation sees nothing.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let other: Restaurant;
const clock = new FakeClock(new Date('2026-09-24T12:00:00.000Z'));
let ips = 0;

const guest = (method: 'get' | 'post', path: string, body?: object) => {
  const server = request(app.getHttpServer());
  const req = server[method](path).set('X-Forwarded-For', `198.51.100.${(ips += 1) % 250}`);
  return method === 'post' ? req.set(idempotency()).send(body) : req;
};
const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;

async function visitWithToken(name: string): Promise<{ id: string; token: string; guestId: string | null }> {
  const res = await r.admin.send(
    'post',
    r.path('/reservations'),
    {
      date: '2026-09-24',
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat: { type: 'zone', id: r.kamer.id },
      guest: { name, email: `${name.toLowerCase().replace(/\W/g, '')}-${randomBytes(3).toString('hex')}@e2e.invalid` },
    },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const reservation = ReservationResult.parse(res.body).reservation;
  const token = randomBytes(16).toString('base64url');
  await owner.query(
    `INSERT INTO reservation_manage_token (token_hash, organisation_id, location_id, reservation_id, expires_at, created_at)
     VALUES ($1, $2, $3, $4, now() + interval '30 days', now())`,
    [sha256(token), r.scope.organisationId, r.scope.locationId, reservation.id],
  );
  return { id: reservation.id, token, guestId: reservation.guestId ?? null };
}
const visit = async (id: string, visitStatus: string) => {
  const res = await r.admin.send('post', r.path(`/reservations/${id}/visit`), { visitStatus }, { headers: idempotency() });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
};

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'rv-a');
  other = await restaurant(app, 'rv-b');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('guest reviews (FEAT-024 P10, DR-161 af)', () => {
  let first: { id: string; token: string; guestId: string | null };

  it('opens the review page only after the visit, takes one review and then shows it', async () => {
    first = await visitWithToken('Anna Review');
    const before = ManageReview.parse((await guest('get', `/manage/${first.token}/review`)).body);
    expect(before).toMatchObject({ allowed: false, review: null, visitDate: '2026-09-24' });
    const early = await guest('post', `/manage/${first.token}/review`, { score: 5, liked: [], disliked: [], body: null });
    expect(early.status).toBe(422);
    expect(err(early).code).toBe('REVIEW_NOT_ALLOWED');

    clock.advance(5 * 60 * 60 * 1000);
    await visit(first.id, 'seated');
    await visit(first.id, 'done');
    expect(ManageReview.parse((await guest('get', `/manage/${first.token}/review`)).body).allowed).toBe(true);

    // A topic cannot be good and bad at once.
    const both = await guest('post', `/manage/${first.token}/review`, {
      score: 4,
      liked: ['food'],
      disliked: ['food'],
      body: null,
    });
    expect(both.status).toBe(422);

    const sent = await guest('post', `/manage/${first.token}/review`, {
      score: 4,
      liked: ['food', 'atmosphere'],
      disliked: ['waiting'],
      body: 'Heerlijk gegeten, wel even gewacht bij binnenkomst.',
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    expect(ManageReview.parse(sent.body)).toMatchObject({
      allowed: false,
      review: { score: 4, liked: ['food', 'atmosphere'], disliked: ['waiting'], reply: null },
    });
    const again = await guest('post', `/manage/${first.token}/review`, { score: 1, liked: [], disliked: [], body: null });
    expect(again.status).toBe(409);
    expect(err(again).code).toBe('REVIEW_EXISTS');
    const { rows } = await owner.query(`SELECT actor_type, after_json FROM audit_event WHERE action = 'review.create'`);
    expect(rows).toEqual([{ actor_type: 'guest', after_json: { reservationId: first.id, score: 4 } }]);
  });

  it('lists the reviews with the figures; staff reply with the version, the audit keeps no text', async () => {
    const second = await visitWithToken('Bram Review');
    await visit(second.id, 'seated');
    await visit(second.id, 'done');
    expect(
      (await guest('post', `/manage/${second.token}/review`, { score: 2, liked: [], disliked: ['service'], body: null }))
        .status,
    ).toBe(201);

    const list = ReviewList.parse((await r.admin.send('get', r.path('/reviews'))).body);
    expect(list.summary).toMatchObject({ count: 2, average: 3, distribution: [0, 1, 0, 1, 0] });
    expect(list.summary.topics).toEqual([
      { topic: 'service', liked: 0, disliked: 1 },
      { topic: 'food', liked: 1, disliked: 0 },
      { topic: 'waiting', liked: 0, disliked: 1 },
      { topic: 'atmosphere', liked: 1, disliked: 0 },
    ]);
    const anna = list.items.find((v) => v.reservationId === first.id)!;
    expect(anna).toMatchObject({ guestName: 'Anna Review', score: 4, visitDate: '2026-09-24', redacted: false });

    const replied = await r.admin.send(
      'put',
      r.path(`/reviews/${anna.id}/reply`),
      { reply: 'Dank je wel! We kijken naar de wachttijd.', version: anna.version },
      { headers: idempotency() },
    );
    expect(replied.status, JSON.stringify(replied.body)).toBe(200);
    const after = Review.parse(replied.body);
    expect(after).toMatchObject({ reply: 'Dank je wel! We kijken naar de wachttijd.', version: anna.version + 1 });
    expect(after.repliedAt).not.toBeNull();
    const stale = await r.admin.send(
      'put',
      r.path(`/reviews/${anna.id}/reply`),
      { reply: 'Oud', version: anna.version },
      { headers: idempotency() },
    );
    expect(stale.status).toBe(409);
    // The guest sees the reply on the page.
    expect(ManageReview.parse((await guest('get', `/manage/${first.token}/review`)).body).review!.reply).toBe(
      'Dank je wel! We kijken naar de wachttijd.',
    );
    const { rows } = await owner.query(`SELECT before_json, after_json FROM audit_event WHERE action = 'review.reply'`);
    expect(rows).toEqual([{ before_json: { replied: false }, after_json: { replied: true } }]);
  });

  it('anonymising the guest clears text and reply; the score stays and a reply is refused', async () => {
    const { rows } = await owner.query(`SELECT guest_id FROM reservation WHERE id = $1`, [first.id]);
    const guestId = rows[0].guest_id as string;
    expect(guestId).toBeTruthy();
    const { rows: g } = await owner.query(`SELECT version FROM guest WHERE id = $1`, [guestId]);
    const res = await r.admin.send(
      'post',
      `/orgs/${r.scope.organisationId}/guests/${guestId}/anonymise`,
      { reason: 'Verzoek van de gast', version: g[0].version as number },
      { headers: idempotency() },
    );
    expect([200, 204], JSON.stringify(res.body)).toContain(res.status);
    const anna = ReviewList.parse((await r.admin.send('get', r.path('/reviews'))).body).items.find(
      (v) => v.reservationId === first.id,
    )!;
    expect(anna).toMatchObject({ score: 4, body: null, reply: null, redacted: true, guestName: null });
    const refused = await r.admin.send(
      'put',
      r.path(`/reviews/${anna.id}/reply`),
      { reply: 'x', version: anna.version },
      { headers: idempotency() },
    );
    expect(refused.status).toBe(422);
    expect(err(refused).code).toBe('REVIEW_REDACTED');
  });

  it('floor staff read but cannot reply; another organisation sees nothing', async () => {
    const user = await createStaff(app);
    await grant(app, user.id, r.scope, 'floor_staff');
    const floor = await signIn(app, user.email);
    const listed = await floor.send('get', r.path('/reviews'));
    const one = ReviewList.parse((await r.admin.send('get', r.path('/reviews'))).body).items.find((v) => !v.redacted)!;
    const reply = await floor.send(
      'put',
      r.path(`/reviews/${one.id}/reply`),
      { reply: 'x', version: one.version },
      { headers: idempotency() },
    );
    expect(reply.status).toBe(403);
    expect([200, 403]).toContain(listed.status);
    const outside = `/orgs/${other.scope.organisationId}/locations/${r.scope.locationId}`;
    expect((await other.admin.send('get', `${outside}/reviews`)).status).toBe(404);
    expect(ReviewList.parse((await other.admin.send('get', other.path('/reviews'))).body).items).toEqual([]);
    expect(
      (
        await other.admin.send(
          'put',
          other.path(`/reviews/${one.id}/reply`),
          { reply: 'x', version: one.version },
          { headers: idempotency() },
        )
      ).status,
    ).toBe(404);
  });
});

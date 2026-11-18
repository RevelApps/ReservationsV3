import { Plan, Reservation, ReservationResult } from '@guestit/contracts';
import { expect } from 'vitest';
import { idempotency } from '../support/authz';
import type { Restaurant } from '../capacity/capacity-setup';

/**
 * Shared steps of the block B19 suites, on the restaurant of
 * capacity-setup.ts (Kamer K1, K2 with 4 seats; Serre S1, S2 with 2; dinner
 * 17:00–22:00 every day).
 */

const GUEST = { actorType: 'guest' as const, actorId: null };
type Client = Restaurant['admin'];

export const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
export const dinner = (r: Restaurant, date: string) => r.dinnerIds[weekday(date)]!;
export const tableSeat = (table: { id: string }) => ({ type: 'table', id: table.id });

export async function book(r: Restaurant, body: Record<string, unknown>, as: Client = r.admin): Promise<Reservation> {
  const res = await as.send(
    'post',
    r.path('/reservations'),
    { partySize: 2, channel: 'counter', ...body },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
}

export async function reload(r: Restaurant, id: string): Promise<Reservation> {
  return Reservation.parse((await r.admin.send('get', r.path(`/reservations/${id}`))).body);
}

/**
 * An online party of two whose table the server chose while both two-tops
 * were taken — a four-top, provisional — after which the two-tops came free:
 * exactly what a plan should improve.
 */
export async function wasteful(r: Restaurant, date: string, time: string): Promise<Reservation> {
  const blockers = [
    await book(r, { date, time, seat: tableSeat(r.s1) }),
    await book(r, { date, time, seat: tableSeat(r.s2) }),
  ];
  const created = await r.reservations.create(
    r.scope,
    {
      date,
      time,
      partySize: 2,
      channel: 'online',
      source: 'widget',
      autoSeat: true,
      contact: { name: 'Online Gast', email: `opt-${date}-${time.replace(':', '')}@example.nl` },
      note: null,
    },
    GUEST,
  );
  for (const blocker of blockers) {
    const res = await r.admin.send(
      'post',
      r.path(`/reservations/${blocker.id}/cancel`),
      { version: blocker.version },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }
  const web = await reload(r, created.id);
  expect(web.assignment).toMatchObject({ state: 'provisional', origin: 'engine' });
  expect([r.k1.id, r.k2.id]).toContain(web.seatId);
  return web;
}

export async function planFor(r: Restaurant, date: string, as: Client = r.admin): Promise<Plan> {
  const res = await as.send(
    'post',
    r.path('/assignments/plan'),
    { date, serviceId: dinner(r, date) },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return Plan.parse(res.body);
}

export const applyBody = (plan: Plan, moves = plan.moves) => ({
  planId: plan.planId,
  optimizerVersion: plan.optimizerVersion,
  date: plan.date,
  serviceId: plan.serviceId,
  moves: moves.map((move) => ({
    reservationId: move.reservationId,
    reservationVersion: move.reservationVersion,
    assignmentId: move.assignmentId,
    toSeatId: move.to.id,
  })),
});

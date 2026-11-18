import { type Reservation, ReservationResult } from '@guestit/contracts';
import { expect } from 'vitest';
import type { Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';

/** Helpers of the invoice-details and paperclip tests (block B31; FEAT-006, FEAT-004). */

export const PANNINGEN = {
  name: 'Panningenevents',
  address: 'Kerkstraat 1\n5981 AA Panningen',
  email: 'facturen@panningen.example',
  attn: 'Mevrouw de Boer',
  vatNumber: 'NL123456789B01',
  kvkNumber: '12345678',
  description: 'Kerstborrel Haton',
};

let days = 0;

/** A new date in November 2026 for each reservation, so capacity never interferes. */
export function nextDate(): string {
  days += 1;
  return `2026-11-${String(((days - 1) % 28) + 1).padStart(2, '0')}`;
}

/** Books a reservation through the API with the given extra fields. */
export async function book(
  r: Restaurant,
  extra: Record<string, unknown> = {},
  date = nextDate(),
): Promise<Reservation> {
  const res = await r.admin.send(
    'post',
    r.path('/reservations'),
    { date, time: '19:00', partySize: 2, channel: 'counter', seat: { type: 'zone', id: r.kamer.id }, ...extra },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation;
}

/** One PATCH with the version last read. */
export function patch(r: Restaurant, reservation: Reservation, body: Record<string, unknown>) {
  return r.admin.send(
    'patch',
    r.path(`/reservations/${reservation.id}`),
    { version: reservation.version, patch: body },
    { headers: idempotency() },
  );
}

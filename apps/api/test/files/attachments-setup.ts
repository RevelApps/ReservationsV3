import { type Attachment, AttachmentUploadResult, ReservationResult } from '@guestit/contracts';
import type request from 'supertest';
import { expect } from 'vitest';
import type { Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';

/** Helpers of the attachment tests (block B30). */
type Browser = Restaurant['admin'];

let days = 0;

/** A new reservation at the restaurant, each on its own date in October 2026. */
export async function newReservation(r: Restaurant): Promise<string> {
  days += 1;
  const res = await r.admin.send(
    'post',
    r.path('/reservations'),
    {
      date: `2026-10-${String(((days - 1) % 28) + 1).padStart(2, '0')}`,
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat: { type: 'zone', id: r.kamer.id },
    },
    { headers: idempotency() },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ReservationResult.parse(res.body).reservation.id;
}

export function sendFile(
  who: Browser,
  path: string,
  bytes: Buffer,
  options: { type?: string; key?: Record<string, string> } = {},
): Promise<request.Response> {
  return who.send('post', path, bytes, {
    headers: { ...(options.key ?? idempotency()), 'Content-Type': options.type ?? 'application/octet-stream' },
  });
}

export async function attach(r: Restaurant, reservationId: string, bytes: Buffer): Promise<Attachment> {
  const res = await sendFile(r.admin, r.path(`/reservations/${reservationId}/attachments`), bytes);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return AttachmentUploadResult.parse(res.body).attachment;
}

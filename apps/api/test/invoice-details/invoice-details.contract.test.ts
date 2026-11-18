import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { ErrorEnvelope, Guest, ReservationList, ReservationResult } from '@guestit/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { book, PANNINGEN, patch } from './invoice-details-setup';

// Block B31 — the invoice-details payloads and the paperclip facts match the
// generated OpenAPI document (FEAT-006 § 10 "Contract: payload shapes, list
// flag, guest copy"): every status a route answers is declared, and every
// body parses with its contract schema.

type Operation = { responses: Record<string, unknown> };
const doc = JSON.parse(readFileSync(require.resolve('@guestit/contracts/openapi.json'), 'utf8')) as {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown>; required?: string[] }> };
};

let tdb: TestDatabase;
let app: INestApplication;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-10-20T10:00:00Z'));

function check(res: request.Response, method: string, path: string, schema: z.ZodType): void {
  const declared = doc.paths[path]?.[method]?.responses ?? {};
  expect(Object.keys(declared), `${method.toUpperCase()} ${path} declares ${res.status}`).toContain(String(res.status));
  const parsed = res.status >= 300 ? ErrorEnvelope.safeParse(res.body) : schema.safeParse(res.body);
  expect(parsed.success, JSON.stringify(res.body)).toBe(true);
}

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'inv-contract');
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('invoice details match the contract', () => {
  it('the document declares the fields, the filter and the guest route', () => {
    const reservation = doc.components.schemas.Reservation!;
    expect(reservation.required).toEqual(
      expect.arrayContaining(['invoiceDetails', 'hasInvoiceDetails', 'attachmentCount']),
    );
    expect(Object.keys(doc.components.schemas.InvoiceDetails!.properties!)).toEqual([
      'name',
      'address',
      'email',
      'attn',
      'vatNumber',
      'kvkNumber',
      'description',
    ]);
    expect(doc.paths['/orgs/{orgId}/guests/{guestId}/invoice-details']?.put).toBeDefined();
    expect(JSON.stringify(doc.paths['/orgs/{orgId}/locations/{locationId}/reservations']?.get)).toContain('"invoice"');
  });

  it('create, change, list, refusal and the guest copy answer as declared', async () => {
    const base = '/orgs/{orgId}/locations/{locationId}/reservations';
    const created = await r.admin.send(
      'post',
      r.path('/reservations'),
      {
        date: '2026-11-02',
        time: '19:00',
        partySize: 2,
        channel: 'counter',
        seat: { type: 'zone', id: r.kamer.id },
        invoiceDetails: PANNINGEN,
        guest: { name: 'Contract', email: 'contract@example.test' },
      },
      { headers: idempotency() },
    );
    check(created, 'post', base, ReservationResult);
    const reservation = ReservationResult.parse(created.body).reservation;

    check(
      await patch(r, reservation, { invoiceDetails: { name: 'Anders' } }),
      'patch',
      `${base}/{reservationId}`,
      ReservationResult,
    );
    check(
      await patch(r, reservation, { invoiceDetails: { email: 'x' } }),
      'patch',
      `${base}/{reservationId}`,
      ReservationResult,
    );
    check(
      await r.admin.send('get', r.path('/reservations?businessDate=2026-11-02&invoice=true')),
      'get',
      base,
      ReservationList,
    );

    const guestPath = `/orgs/${r.scope.organisationId}/guests/${reservation.guestId}/invoice-details`;
    const saved = await r.admin.send(
      'put',
      guestPath,
      { version: 1, invoiceDetails: PANNINGEN },
      { headers: idempotency() },
    );
    check(saved, 'put', '/orgs/{orgId}/guests/{guestId}/invoice-details', Guest);
    const stale = await r.admin.send(
      'put',
      guestPath,
      { version: 1, invoiceDetails: null },
      { headers: idempotency() },
    );
    check(stale, 'put', '/orgs/{orgId}/guests/{guestId}/invoice-details', Guest);
    expect(stale.status).toBe(409);
    await book(r);
  });
});

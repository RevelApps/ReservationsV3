import type { INestApplication } from '@nestjs/common';
import type { Reservation } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { book, PANNINGEN } from './invoice-details-setup';

// Block B31 — invoice details under the three locks (FEAT-006 acceptance 9;
// ADR 0002): another organisation's reservation, its invoice details and a
// guest's saved copy are 404 through its own URL and through the caller's own
// URL with a foreign id; the search never crosses organisations; and
// row-level security hides the rows from the application login.

let tdb: TestDatabase;
let app: INestApplication;
let a: Restaurant;
let b: Restaurant;
let aReservation: Reservation;
const clock = new FakeClock(new Date('2026-10-20T10:00:00Z'));

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  a = await restaurant(app, 'inv-iso-a');
  b = await restaurant(app, 'inv-iso-b');
  aReservation = await book(a, { invoiceDetails: PANNINGEN, guest: { name: 'A Gast', email: 'a@example.test' } });
  await book(b, { invoiceDetails: { name: 'B Firma', description: 'Kerstborrel Haton' } }, aReservation.date);
}, 180_000);

afterAll(async () => {
  await app?.close();
  await tdb?.stop();
});

describe('invoice details isolation', () => {
  it("another organisation's reservation is 404 for reading and changing its invoice details", async () => {
    const read = await b.admin.send('get', a.path(`/reservations/${aReservation.id}`));
    expect(read.status).toBe(404);
    const changed = await b.admin.send(
      'patch',
      a.path(`/reservations/${aReservation.id}`),
      { version: aReservation.version, patch: { invoiceDetails: null } },
      { headers: idempotency() },
    );
    expect(changed.status).toBe(404);
  });

  it("A's ids through B's own location are 404 too, and A's details stay untouched", async () => {
    expect((await b.admin.send('get', b.path(`/reservations/${aReservation.id}`))).status).toBe(404);
    const changed = await b.admin.send(
      'patch',
      b.path(`/reservations/${aReservation.id}`),
      { version: aReservation.version, patch: { invoiceDetails: { name: 'Overgenomen' } } },
      { headers: idempotency() },
    );
    expect(changed.status).toBe(404);
    const own = await a.admin.send('get', a.path(`/reservations/${aReservation.id}`));
    expect(own.body.invoiceDetails).toEqual(PANNINGEN);
  });

  it("another organisation's guest copy is 404, through either organisation's URL", async () => {
    const body = { version: 1, invoiceDetails: { name: 'Overgenomen' } };
    for (const orgId of [a.scope.organisationId, b.scope.organisationId]) {
      const res = await b.admin.send('put', `/orgs/${orgId}/guests/${aReservation.guestId}/invoice-details`, body, {
        headers: idempotency(),
      });
      expect(res.status).toBe(404);
    }
  });

  it('searching the invoice description never finds another organisation’s reservation', async () => {
    const res = await b.admin.send('get', b.path(`/reservations?businessDate=${aReservation.date}&q=Panningen`));
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([]);
    const own = await b.admin.send('get', b.path(`/reservations?businessDate=${aReservation.date}&invoice=true`));
    expect((own.body.items as Reservation[]).map((x) => x.invoiceDetails?.name)).toEqual(['B Firma']);
  });

  it('row-level security: the application login sees only the rows of its own tenant context', async () => {
    const client = new Client({ connectionString: tdb.appUrl });
    await client.connect();
    try {
      await client.query('BEGIN');
      expect((await client.query('SELECT name FROM reservation_invoice_details')).rows).toEqual([]);
      await client.query(`SELECT set_config('app.organisation_id', $1, true)`, [b.scope.organisationId]);
      expect((await client.query('SELECT name FROM reservation_invoice_details')).rows).toEqual([{ name: 'B Firma' }]);
      await expect(
        client.query(
          `INSERT INTO reservation_invoice_details (reservation_id, organisation_id, location_id, name, updated_at)
           VALUES ($1, $2, $3, 'Ingebroken', now())`,
          [aReservation.id, a.scope.organisationId, a.scope.locationId],
        ),
      ).rejects.toThrow(/row-level security/);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  });
});

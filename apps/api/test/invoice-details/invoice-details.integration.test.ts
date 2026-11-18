import type { INestApplication } from '@nestjs/common';
import {
  AttachmentUploadResult,
  ErrorEnvelope,
  Guest,
  MergeResult,
  type Reservation,
  ReservationList,
  ReservationResult,
} from '@guestit/contracts';
import { memoryObjectStore } from '@guestit/backend';
import { Client } from 'pg';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { png } from '../../src/modules/files/test-files';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { book, nextDate, PANNINGEN, patch } from './invoice-details-setup';

// Block B31 — invoice details on a reservation and the paperclip's facts
// (FEAT-006, FEAT-004; decision B13; register DR-93) against a real database:
//   - FEAT-006 acceptance 1, 3, 4, 7: the seven optional fields are saved at
//     booking time or later and changed; the description is free text; a set
//     without any value stores nothing; clearing all seven removes the row;
//   - acceptance 2: reservations without invoice details keep working, and a
//     change of other fields leaves the details alone;
//   - acceptance 5 (DR-93): *Save to guest profile* and the copy on the
//     guest; merging carries it to the survivor;
//   - acceptance 6: searching "Haton" finds the reservation; the filter works;
//   - acceptance 10: changes are audited with field names, never values;
//   - FEAT-004 § 6: every reservation carries hasInvoiceDetails and the
//     count of attachments that are neither deleted nor purged.
// Permissions, HQ visibility and leakage: invoice-details.security.test.ts;
// isolation: invoice-details.tenant-isolation.test.ts; e-mails: the
// notifications integration test; anonymisation: the guests integration test.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-10-20T10:00:00.000Z'));

const err = (res: request.Response) => ErrorEnvelope.parse(res.body).error;

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({
    url: tdb.appUrl,
    memberships: false,
    clock,
    attachments: { store: memoryObjectStore(), linkSecret: 'invoice-test-link-secret-of-32-chars!' },
  });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  r = await restaurant(app, 'invoice');
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

async function read(id: string): Promise<Reservation> {
  const res = await r.admin.send('get', r.path(`/reservations/${id}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ReservationResult.shape.reservation.parse(res.body);
}

async function audits(id: string): Promise<{ action: string; before: unknown; after: unknown }[]> {
  const { rows } = await owner.query<{ action: string; before_json: unknown; after_json: unknown }>(
    `SELECT action, before_json, after_json FROM audit_event WHERE entity_id = $1 ORDER BY occurred_at, id`,
    [id],
  );
  return rows.map((row) => ({ action: row.action, before: row.before_json, after: row.after_json }));
}

async function list(query: string): Promise<Reservation[]> {
  const res = await r.admin.send('get', r.path(`/reservations?${query}`));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ReservationList.parse(res.body).items;
}

describe('saving and changing invoice details (FEAT-006 acceptance 1, 3, 4, 7)', () => {
  it('all seven fields are saved with a new booking, read back, and audited by field name only', async () => {
    const created = await book(r, { invoiceDetails: PANNINGEN });
    expect(created.invoiceDetails).toEqual(PANNINGEN);
    expect(created.hasInvoiceDetails).toBe(true);
    expect((await read(created.id)).invoiceDetails).toEqual(PANNINGEN);

    const trail = await audits(created.id);
    expect(trail.map((a) => a.action)).toEqual(['reservation.create', 'reservation.invoice_details_changed']);
    expect(trail[1]).toMatchObject({
      before: { fields: [] },
      after: { fields: ['name', 'address', 'email', 'attn', 'vatNumber', 'kvkNumber', 'description'] },
    });
    const json = JSON.stringify(trail);
    for (const value of Object.values(PANNINGEN)) expect(json).not.toContain(value.split('\n')[0]);
  });

  it('every field is optional: none, some or all; whitespace counts as empty and stores nothing', async () => {
    const none = await book(r);
    expect(none).toMatchObject({ invoiceDetails: null, hasInvoiceDetails: false });
    const blank = await book(r, { invoiceDetails: { name: '   ', description: '' } });
    expect(blank).toMatchObject({ invoiceDetails: null, hasInvoiceDetails: false });
    expect((await audits(blank.id)).map((a) => a.action)).toEqual(['reservation.create']);
    const some = await book(r, { invoiceDetails: { description: '  Kerstborrel Haton  ' } });
    expect(some.invoiceDetails).toEqual({
      name: null,
      address: null,
      email: null,
      attn: null,
      vatNumber: null,
      kvkNumber: null,
      description: 'Kerstborrel Haton',
    });
    const { rows } = await owner.query(
      'SELECT count(*)::int AS n FROM reservation_invoice_details WHERE reservation_id = ANY($1)',
      [[none.id, blank.id]],
    );
    expect(rows[0]).toEqual({ n: 0 });
  });

  it('details added later, changed and cleared field by field share the reservation version; clearing all removes them', async () => {
    let current = await book(r);
    let res = await patch(r, current, { invoiceDetails: { name: 'Panningenevents', description: 'Kerstborrel' } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    current = ReservationResult.parse(res.body).reservation;
    expect(current.version).toBe(2);
    expect(current.invoiceDetails).toMatchObject({ name: 'Panningenevents', description: 'Kerstborrel' });

    res = await patch(r, current, { invoiceDetails: { name: 'Panningenevents', description: 'Kerstborrel Haton' } });
    current = ReservationResult.parse(res.body).reservation;
    expect(current.invoiceDetails?.description).toBe('Kerstborrel Haton');

    res = await patch(r, current, { invoiceDetails: { name: 'Panningenevents', description: null } });
    current = ReservationResult.parse(res.body).reservation;
    expect(current.invoiceDetails).toMatchObject({ name: 'Panningenevents', description: null });

    res = await patch(r, current, { invoiceDetails: { name: '' } });
    current = ReservationResult.parse(res.body).reservation;
    expect(current).toMatchObject({ invoiceDetails: null, hasInvoiceDetails: false, version: 5 });
    const { rows } = await owner.query('SELECT 1 FROM reservation_invoice_details WHERE reservation_id = $1', [
      current.id,
    ]);
    expect(rows).toHaveLength(0);

    const trail = (await audits(current.id)).filter((a) => a.action === 'reservation.invoice_details_changed');
    expect(trail.map((a) => [a.before, a.after])).toEqual([
      [{ fields: [] }, { fields: ['name', 'description'] }],
      [{ fields: ['description'] }, { fields: ['description'] }],
      [{ fields: ['description'] }, { fields: [] }],
      [{ fields: ['name'] }, { fields: [] }],
    ]);
    // Only invoice changes: no empty reservation.update entries beside them.
    expect((await audits(current.id)).map((a) => a.action)).not.toContain('reservation.update');
  });

  it('a stale version is refused and nothing changes', async () => {
    const created = await book(r, { invoiceDetails: { name: 'Eerst' } });
    const first = await patch(r, created, { invoiceDetails: { name: 'Tweede' } });
    expect(first.status).toBe(200);
    const stale = await patch(r, created, { invoiceDetails: { name: 'Derde' } });
    expect(stale.status).toBe(409);
    expect(err(stale).code).toBe('STALE_VERSION');
    expect((await read(created.id)).invoiceDetails?.name).toBe('Tweede');
  });

  it('the description takes any text; VAT and KvK are stored as entered; a malformed e-mail is refused', async () => {
    const free = 'Diner 12/12 — "afdeling Noord" & partners\nregel twee; 100% zakelijk';
    const created = await book(r, {
      invoiceDetails: { description: free, vatNumber: 'BE0123.456.789', kvkNumber: 'abc' },
    });
    expect(created.invoiceDetails).toMatchObject({ description: free, vatNumber: 'BE0123.456.789', kvkNumber: 'abc' });
    const bad = await r.admin.send(
      'post',
      r.path('/reservations'),
      {
        date: nextDate(),
        time: '19:00',
        partySize: 2,
        channel: 'counter',
        seat: { type: 'zone', id: r.kamer.id },
        invoiceDetails: { email: 'geen-adres' },
      },
      { headers: idempotency() },
    );
    expect(bad.status).toBe(422);
    const tooLong = await patch(r, created, { invoiceDetails: { description: 'x'.repeat(1001) } });
    expect(tooLong.status).toBe(422);
    const unknown = await patch(r, created, { invoiceDetails: { iban: 'NL00BANK0123456789' } });
    expect(unknown.status).toBe(422);
  });
});

describe('existing reservations (FEAT-006 acceptance 2; § 7)', () => {
  it('other changes keep the details; a cancelled booking keeps them; changing the guest overwrites nothing', async () => {
    const created = await book(r, {
      invoiceDetails: PANNINGEN,
      guest: { name: 'Eerste Gast', email: 'eerste@example.test' },
    });
    let res = await patch(r, created, { partySize: 3, note: 'Allergie noten', guest: { name: 'Andere Gast' } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const changed = ReservationResult.parse(res.body).reservation;
    expect(changed.invoiceDetails).toEqual(PANNINGEN);
    expect((await audits(created.id)).filter((a) => a.action === 'reservation.invoice_details_changed')).toHaveLength(
      1,
    );

    res = await r.admin.send(
      'post',
      r.path(`/reservations/${created.id}/cancel`),
      { version: changed.version },
      {
        headers: idempotency(),
      },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await read(created.id)).invoiceDetails).toEqual(PANNINGEN);
  });
});

describe('finding them again (FEAT-006 acceptance 6)', () => {
  it('searching "Haton" finds the reservation by its description, and the invoice name works too', async () => {
    const date = nextDate();
    const haton = await book(r, { invoiceDetails: PANNINGEN, guest: { name: 'Marieke' } }, date);
    await book(r, { guest: { name: 'Iemand Anders' } }, date);
    expect((await list(`businessDate=${date}&q=Haton`)).map((x) => x.id)).toEqual([haton.id]);
    expect((await list(`businessDate=${date}&q=panningen`)).map((x) => x.id)).toEqual([haton.id]);
    // A LIKE wildcard in the search is text, not a pattern.
    expect(await list(`businessDate=${date}&q=%25%25`)).toEqual([]);
  });

  it('the filter keeps only reservations with, or only without, invoice details', async () => {
    const date = nextDate();
    const withDetails = await book(r, { invoiceDetails: { name: 'Firma' } }, date);
    const without = await book(r, {}, date);
    expect((await list(`businessDate=${date}&invoice=true`)).map((x) => x.id)).toEqual([withDetails.id]);
    expect((await list(`businessDate=${date}&invoice=false`)).map((x) => x.id)).toEqual([without.id]);
    const bad = await r.admin.send('get', r.path(`/reservations?businessDate=${date}&invoice=yes`));
    expect(bad.status).toBe(422);
  });
});

describe('the paperclip facts on every reservation (FEAT-004 § 6)', () => {
  it('hasInvoiceDetails and the attachment count are in the list without a request per row; deleted files do not count', async () => {
    const date = nextDate();
    const created = await book(r, {}, date);
    const upload = async (n: number) => {
      const res = await r.admin.send('post', r.path(`/reservations/${created.id}/attachments`), png(n), {
        headers: { ...idempotency(), 'Content-Type': 'image/png' },
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return AttachmentUploadResult.parse(res.body).attachment;
    };
    await upload(41);
    const second = await upload(42);
    expect((await list(`businessDate=${date}`))[0]).toMatchObject({ attachmentCount: 2, hasInvoiceDetails: false });
    const removed = await r.admin.send('delete', r.path(`/attachments/${second.id}`), undefined, {
      headers: idempotency(),
    });
    expect(removed.status).toBe(204);
    expect((await read(created.id)).attachmentCount).toBe(1);
  });
});

describe('Save to guest profile (FEAT-006 P4, acceptance 5; DR-93)', () => {
  const guestPath = (id: string) => `/orgs/${r.scope.organisationId}/guests/${id}`;

  async function guest(id: string): Promise<Guest> {
    const res = await r.admin.send('get', guestPath(id));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return Guest.parse(res.body);
  }

  function save(id: string, version: number, invoiceDetails: unknown) {
    return r.admin.send(
      'put',
      guestPath(`${id}/invoice-details`),
      { version, invoiceDetails },
      {
        headers: idempotency(),
      },
    );
  }

  it('the seven fields are saved on the linked guest and offered on that guest’s next reservation', async () => {
    const first = await book(r, {
      invoiceDetails: PANNINGEN,
      guest: { name: 'Marieke', email: 'marieke@example.test' },
    });
    const guestId = first.guestId!;
    expect((await guest(guestId)).invoiceDetails).toBeNull();
    const saved = await save(guestId, (await guest(guestId)).version, PANNINGEN);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(Guest.parse(saved.body).invoiceDetails).toEqual(PANNINGEN);

    // The next booking of the same e-mail links to the same profile, which offers the saved details.
    const next = await book(r, { guest: { name: 'M. Jansen', email: 'marieke@example.test' } });
    expect(next.guestId).toBe(guestId);
    expect(next.invoiceDetails).toBeNull(); // nothing is filled in automatically
    expect((await guest(next.guestId!)).invoiceDetails).toEqual(PANNINGEN);

    const { rows } = await owner.query<{ action: string; after_json: unknown }>(
      `SELECT action, after_json FROM audit_event WHERE entity_id = $1 AND action = 'guest.invoice_details_changed'`,
      [guestId],
    );
    expect(rows).toEqual([
      {
        action: 'guest.invoice_details_changed',
        after_json: {
          fields: ['name', 'address', 'email', 'attn', 'vatNumber', 'kvkNumber', 'description'],
          saved: true,
        },
      },
    ]);
  });

  it('a stale version is refused; null removes the saved details; the same set again changes nothing', async () => {
    const created = await book(r, { guest: { name: 'Bram', email: 'bram@example.test' } });
    const id = created.guestId!;
    const version = (await guest(id)).version;
    expect((await save(id, version, { name: 'Bram BV' })).status).toBe(200);
    const stale = await save(id, version, { name: 'Ander BV' });
    expect(stale.status).toBe(409);
    expect(err(stale).code).toBe('STALE_VERSION');
    const same = await save(id, version + 1, { name: 'Bram BV' });
    expect(Guest.parse(same.body).version).toBe(version + 1);
    const removed = await save(id, version + 1, null);
    expect(Guest.parse(removed.body)).toMatchObject({ invoiceDetails: null, version: version + 2 });
  });

  it('a merge keeps the survivor’s saved details and fills empty ones from the other profile; undo restores them', async () => {
    const keep = (await book(r, { guest: { name: 'Overblijver', email: 'overblijver@example.test' } })).guestId!;
    const merged = (await book(r, { guest: { name: 'Samengevoegd', email: 'samen@example.test' } })).guestId!;
    expect((await save(merged, (await guest(merged)).version, { name: 'Samen BV' })).status).toBe(200);
    const res = await r.admin.send(
      'post',
      guestPath(`${keep}/merge`),
      {
        sourceGuestId: merged,
        version: (await guest(keep)).version,
        sourceVersion: (await guest(merged)).version,
        reason: 'Dezelfde persoon, twee adressen',
      },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const result = MergeResult.parse(res.body);
    expect(result.guest.invoiceDetails?.name).toBe('Samen BV');
    const undo = await r.admin.send(
      'post',
      `/orgs/${r.scope.organisationId}/guest-merges/${result.mergeId}/undo`,
      { reason: 'Toch twee personen' },
      { headers: idempotency() },
    );
    expect(undo.status, JSON.stringify(undo.body)).toBe(200);
    expect((await guest(keep)).invoiceDetails).toBeNull();
    expect((await guest(merged)).invoiceDetails?.name).toBe('Samen BV');
  });

  it('an unknown guest is 404 and a malformed body 422', async () => {
    expect((await save('00000000-0000-4000-8000-000000000000', 1, null)).status).toBe(404);
    const created = await book(r, { guest: { name: 'Fout', email: 'fout@example.test' } });
    expect((await save(created.guestId!, 1, { email: 'geen-adres' })).status).toBe(422);
  });
});

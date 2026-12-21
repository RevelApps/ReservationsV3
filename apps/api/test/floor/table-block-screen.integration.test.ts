import type { INestApplication } from '@nestjs/common';
import { ReservationResult, TableBlock } from '@guestit/contracts';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// DR-191 (T): table blocks as the staff screen uses them, against the real api
// and database. The restaurant (capacity-setup.ts): dinner 17:00–22:00,
// Kamer K1, K2 (4 seats), Serre S1, S2 (2) and S1+S2 (4).

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
const clock = new FakeClock(new Date('2026-09-20T10:00:00.000Z'));
const WED = '2026-09-23';
const SLUG = 'pub-blocks-t';
let ips = 0;

const block = (tableId: string, body: Partial<Record<string, unknown>> = {}) =>
  r.admin.send(
    'post',
    r.path('/table-blocks'),
    {
      tableId,
      from: { date: WED, time: '17:00' },
      until: { date: '2026-09-24', time: '04:00' },
      reason: 'maintenance',
      ...body,
    },
    { headers: idempotency() },
  );

const staffBook = (seat: object, override?: object) =>
  r.admin.send(
    'post',
    r.path('/reservations'),
    {
      date: WED,
      time: '19:00',
      partySize: 2,
      channel: 'counter',
      seat,
      guest: { name: 'Gast Balie' },
      language: 'nl',
      ...(override ? { override } : {}),
    },
    { headers: idempotency() },
  );

async function audits(entityId: string): Promise<string[]> {
  const { rows } = await owner.query<{ action: string }>(
    'SELECT action FROM audit_event WHERE entity_id = $1 ORDER BY occurred_at',
    [entityId],
  );
  return rows.map((row) => row.action);
}

beforeAll(async () => {
  process.env.TRUST_PROXY = 'loopback';
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'blocks-t');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  delete process.env.TRUST_PROXY;
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('DR-191 (T): table blocks', () => {
  it('create, edit and lift each leave an audit row', async () => {
    const created = await block(r.k2.id, { reason: 'damaged', note: 'poot los' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const b = TableBlock.parse(created.body);
    const edited = await r.admin.send(
      'put',
      r.path(`/table-blocks/${b.id}`),
      {
        tableId: r.k2.id,
        from: { date: WED, time: '18:00' },
        until: { date: WED, time: '23:00' },
        reason: 'damaged',
        note: null,
        version: b.version,
      },
      { headers: idempotency() },
    );
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    const lifted = await r.admin.send('delete', r.path(`/table-blocks/${b.id}`), undefined, {
      headers: idempotency(),
    });
    expect(lifted.status).toBe(204);
    expect((await audits(b.id)).sort()).toEqual(['floor.block_created', 'floor.block_deleted', 'floor.block_updated']);
  });

  it('a blocked table is not free online', async () => {
    // Every table but S1 is blocked, so a party of two finds nothing online.
    for (const id of [r.k1.id, r.k2.id, r.s1.id]) expect((await block(id)).status).toBe(201);
    const res = await request(app.getHttpServer())
      .get(`/public/book/${SLUG}/availability?date=${WED}&pax=2`)
      .set('X-Forwarded-For', `198.51.100.${(ips += 1)}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body.slots as { time: string }[]).map((slot) => slot.time)).toContain('19:00');
    expect((await block(r.s2.id)).status).toBe(201);
    const none = await request(app.getHttpServer())
      .get(`/public/book/${SLUG}/availability?date=${WED}&pax=2`)
      .set('X-Forwarded-For', `198.51.100.${(ips += 1)}`);
    // The night service of the day before (after midnight) is not blocked; dinner is.
    const dinner = (none.body.slots as { time: string }[]).filter((slot) => slot.time >= '17:00');
    expect(dinner).toEqual([]);
  });

  it('staff can seat a guest at a blocked table only with the override and a reason; it is audited', async () => {
    const refused = await staffBook({ type: 'table', id: r.k1.id });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body.error.details)).toContain('blocked');
    const ok = await staffBook(
      { type: 'table', id: r.k1.id },
      { codes: ['blocked'], reason: 'Vaste gast, tafel is weer heel' },
    );
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const result = ReservationResult.parse(ok.body);
    expect(result.overridden).toContain('blocked');
    expect(result.reservation.seatId).toBe(r.k1.id);
    const { rows } = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM audit_event WHERE entity_id = $1 AND action LIKE '%override%'`,
      [result.reservation.id],
    );
    expect(rows[0]!.n).toBeGreaterThanOrEqual(1);
  });
});

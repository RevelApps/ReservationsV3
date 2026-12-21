import type { INestApplication } from '@nestjs/common';
import { createDatabase, type Database, NotificationSender } from '@guestit/backend';
import { ReservationResult } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { FakeMailTransport, PUBLIC_BASE_URL } from '../support/test-worker';

// The cancel/send deadlock (full-final on next4, 2026-12-21). A reservation writer (the staff cancel) locks
// the reservation and then drops its queued messages; the sender locked the message first and then, minting
// the manage link, inserted a token whose foreign key needs the reservation (FOR KEY SHARE). Opposite lock
// order: a deadlock, and the cancel answered 500. Invented data.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let cancel: Client;
let worker: Database;
const clock = new FakeClock(new Date('2026-09-24T10:00:00.000Z'));

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  cancel = new Client({ connectionString: tdb.migrationUrl });
  await cancel.connect();
  worker = createDatabase(tdb.appUrl, { maxConnections: 2 });
}, 180_000);

afterAll(async () => {
  await worker?.destroy();
  await cancel?.end();
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

/** Waits until some backend is blocked by `pid` (the test's own lock, not just any lock). */
async function blockedBy(pid: number): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const { rows } = await owner.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`,
      [pid],
    );
    if (rows[0]!.n > 0) return;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error('nothing waited for the cancel');
}

describe('a staff cancel and the send of its confirmation (lock order: reservation, then message)', () => {
  it('the send waits for the cancel and then finds the message dropped; neither deadlocks', async () => {
    const r = await restaurant(app, 'lock-order');
    const booked = await r.admin.send(
      'post',
      r.path('/reservations'),
      {
        date: '2026-09-29',
        time: '19:00',
        partySize: 2,
        channel: 'counter',
        seat: { type: 'zone', id: r.kamer.id },
        guest: { name: 'Slot Volgorde', email: 'slot.volgorde@example.test' },
      },
      { headers: idempotency() },
    );
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const id = ReservationResult.parse(booked.body).reservation.id;
    const { rows } = await owner.query<{ id: string }>(
      `SELECT id FROM notification WHERE reservation_id = $1 AND template = 'confirmation' AND status = 'queued'`,
      [id],
    );
    expect(rows).toHaveLength(1);
    const confirmation = rows[0]!.id;

    // The cancel's transaction, step 1: the reservation row (as `loadReservation(..., { forUpdate: true })`).
    await cancel.query('BEGIN');
    const { rows: me } = await cancel.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    await cancel.query('SELECT id FROM reservation WHERE id = $1 FOR UPDATE', [id]);

    // The delivery worker sends the confirmation meanwhile.
    const sender = new NotificationSender(worker, new FakeMailTransport(), {
      publicBaseUrl: PUBLIC_BASE_URL,
      now: () => clock.now(),
    });
    const sending = sender
      .deliver(
        { organisationId: r.scope.organisationId, locationId: r.scope.locationId } as Parameters<
          NotificationSender['deliver']
        >[0],
        confirmation,
        1,
      )
      .then(
        (outcome) => ({ outcome }),
        (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }),
      );
    await blockedBy(me[0]!.pid);

    // Step 2: the cancel drops the queued messages (NotificationPlanner.drop), then commits.
    let dropped: string;
    try {
      await cancel.query(
        `UPDATE notification SET status = 'skipped', skip_reason = 'cancelled'
          WHERE reservation_id = $1 AND status = 'queued'`,
        [id],
      );
      await cancel.query('COMMIT');
      dropped = 'ok';
    } catch (error) {
      await cancel.query('ROLLBACK');
      dropped = error instanceof Error ? error.message : String(error);
    }

    const sent = await sending;
    expect({ dropped, sent }).toEqual({ dropped: 'ok', sent: { outcome: 'already_done' } });
    const { rows: after } = await owner.query<{ status: string; skip_reason: string | null }>(
      'SELECT status, skip_reason FROM notification WHERE id = $1',
      [confirmation],
    );
    expect(after[0]).toEqual({ status: 'skipped', skip_reason: 'cancelled' });
    // No manage link was minted for a message that never went out.
    const { rows: tokens } = await owner.query('SELECT 1 FROM reservation_manage_token WHERE reservation_id = $1', [
      id,
    ]);
    expect(tokens).toHaveLength(0);
  }, 30_000);
});

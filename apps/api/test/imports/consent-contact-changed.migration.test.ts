import type { INestApplication } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant, type Restaurant } from '../capacity/capacity-setup';
import { FakeClock, startTestApp } from '../support/test-app';
import { dbmate, startTestDatabase, withServerLock, type TestDatabase } from '../support/test-database';

// DR-194 (j), Codex round 2 on import-complete, point 2: migration
// 20270108100000_consent_contact_changed, MIGRATION-STANDARD.md:
//   - its check holds: the source `contact_changed`, nothing else new;
//   - its down step runs with data in place: the withdrawal stays a
//     withdrawal, labelled `staff` (the old check is back); up applies again.
// Codex review of 0fb2c210, point 1: the contact of each event (email_key,
// phone_key) is filled on insert from the profile, unless the writer set it;
// the down step drops both columns; up backfills them from the profile.
// Codex review of 221fb1e3, point 1: an upgrade from main (its newest
// migration 20270101140000) with consent events in place backfills the keys
// as sha256 hashes of the normalised contact.

const OWN = '20270108100000';
const MIGRATIONS = readdirSync(resolve(__dirname, '../../../../db/migrations')).filter((f) => f.endsWith('.sql'));
const NEWER = MIGRATIONS.filter((f) => f.slice(0, 14) > OWN).length;
/** origin/main's newest migration when this branch was cut; everything after it is the branch's. */
const MAIN = '20270101140000';
const AFTER_MAIN = MIGRATIONS.filter((f) => f.slice(0, 14) > MAIN).length;
const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
let r: Restaurant;
let guest: string;
const clock = new FakeClock(new Date('2026-12-20T10:00:00Z'));

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  r = await restaurant(app, 'contact-changed-migration');
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO guest (organisation_id, name, email) VALUES ($1, 'Lot Test', 'lot@example.test') RETURNING id`,
    [r.scope.organisationId],
  );
  guest = rows[0]!.id;
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

const sourceCheck = async () =>
  (
    await owner.query<{ d: string }>(
      `SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'consent_event_source_check'`,
    )
  ).rows[0]!.d;
const events = async () =>
  (
    await owner.query<{ granted: boolean; source: string }>(
      `SELECT granted, source FROM consent_event WHERE guest_id = $1 ORDER BY occurred_at`,
      [guest],
    )
  ).rows;

const keys = async () =>
  (
    await owner.query<{ email_key: string | null; phone_key: string | null }>(
      `SELECT email_key, phone_key FROM consent_event WHERE guest_id = $1 ORDER BY occurred_at`,
      [guest],
    )
  ).rows;
/** The database's key of a contact (sha256 of the normalised value; Codex review of 221fb1e3, point 3). */
const emailKey = async (email: string) =>
  (await owner.query<{ k: string }>(`SELECT consent_email_key($1) AS k`, [email])).rows[0]!.k;
const phoneKey = async (phone: string) =>
  (await owner.query<{ k: string }>(`SELECT consent_phone_key($1) AS k`, [phone])).rows[0]!.k;
const keyColumns = async () =>
  (
    await owner.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_name = 'consent_event' AND column_name IN ('email_key', 'phone_key')`,
    )
  ).rows;

describe('DR-194 (j) migration: the source contact_changed', () => {
  it('its check holds', async () => {
    expect(await sourceCheck()).toContain('contact_changed');
    await expect(
      owner.query(
        `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
         VALUES ($1, $2, 'marketing', false, 'changed', now(), (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
        [r.scope.organisationId, guest],
      ),
    ).rejects.toThrow(/consent_event_source_check/);
  });

  it('steps down with data in place, then applies again', async () => {
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
       VALUES ($1, $2, 'marketing', true, 'staff', '2026-12-01T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2)),
              ($1, $2, 'marketing', false, 'contact_changed', '2026-12-02T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
      [r.scope.organisationId, guest],
    );
    // Both events are keyed by the profile's contact, as the writer recorded it.
    expect(await keys()).toEqual([
      { email_key: await emailKey('lot@example.test'), phone_key: null },
      { email_key: await emailKey('lot@example.test'), phone_key: null },
    ]);
    await withServerLock(async () => {
      for (let step = 0; step < NEWER; step++) dbmate(tdb.migrationUrl, 'rollback');
      dbmate(tdb.migrationUrl, 'rollback');
      expect(await keyColumns()).toEqual([]);
      expect(await sourceCheck()).not.toContain('contact_changed');
      expect(await sourceCheck()).toContain('import_rollback');
      // The withdrawal stays a withdrawal.
      expect(await events()).toEqual([
        { granted: true, source: 'staff' },
        { granted: false, source: 'staff' },
      ]);
      // The profile's contact changed meanwhile: up backfills the profile's contact of now.
      await owner.query(`UPDATE guest SET email = 'Lot.Nieuw@example.test', phone = '+31612345002' WHERE id = $1`, [
        guest,
      ]);
      dbmate(tdb.migrationUrl, 'up');
    });
    expect(await sourceCheck()).toContain('contact_changed');
    expect(await keys()).toEqual([
      { email_key: await emailKey('lot.nieuw@example.test'), phone_key: await phoneKey('+31612345002') },
      { email_key: await emailKey('lot.nieuw@example.test'), phone_key: await phoneKey('+31612345002') },
    ]);
    // A writer that records the contact itself (contact_changed: the old one) keeps it.
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
       VALUES ($1, $2, 'marketing', false, 'contact_changed', '2026-12-03T10:00:00Z', consent_email_key('lot@example.test'), NULL)`,
      [r.scope.organisationId, guest],
    );
    expect((await keys())[2]).toEqual({ email_key: await emailKey('lot@example.test'), phone_key: null });
  }, 120_000);

  it('upgrades from main with consent events in place: the keys are the hashes of the normalised contact', async () => {
    let upgraded = '';
    await withServerLock(async () => {
      for (let step = 0; step < AFTER_MAIN; step++) dbmate(tdb.migrationUrl, 'rollback');
      // The schema of main: no keys, no import job on an event.
      expect(await keyColumns()).toEqual([]);
      const { rows } = await owner.query<{ id: string }>(
        `INSERT INTO guest (organisation_id, name, email, phone)
         VALUES ($1, 'Uma Upgrade', 'Uma.Upgrade@Example.TEST', '+31612345003') RETURNING id`,
        [r.scope.organisationId],
      );
      upgraded = rows[0]!.id;
      await owner.query(
        `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at)
         VALUES ($1, $2, 'marketing', true, 'booking', '2026-10-01T10:00:00Z'),
                ($1, $2, 'marketing_sms', false, 'unsubscribe', '2026-11-01T10:00:00Z')`,
        [r.scope.organisationId, upgraded],
      );
      dbmate(tdb.migrationUrl, 'up');
    });
    const { rows } = await owner.query<{ email_key: string | null; phone_key: string | null }>(
      `SELECT email_key, phone_key FROM consent_event WHERE guest_id = $1 ORDER BY occurred_at`,
      [upgraded],
    );
    const expected = { email_key: sha256('uma.upgrade@example.test'), phone_key: sha256('+31612345003') };
    expect(rows).toEqual([expected, expected]);
    expect(await sourceCheck()).toContain('contact_changed');
  }, 180_000);
});

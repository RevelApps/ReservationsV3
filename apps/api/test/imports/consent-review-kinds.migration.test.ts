import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbmate, startTestDatabase, withServerLock, type TestDatabase } from '../support/test-database';

// Codex review of e960dd01, point 6 (DR-194): migration
// 20270107100000_consent_review_kinds must not erase consent evidence on its
// way down. With review consent events in place the down step fails and
// changes nothing; without them it restores the old check; up applies again.

const VERSION = '20270107100000';
const MIGRATIONS = readdirSync(resolve(__dirname, '../../../../db/migrations')).filter((f) => f.endsWith('.sql'));
const NEWER = MIGRATIONS.filter((f) => f.slice(0, 14) > VERSION).length;

let tdb: TestDatabase;
let owner: Client;

beforeAll(async () => {
  tdb = await startTestDatabase();
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await tdb?.stop();
});

const kindCheck = async () =>
  (
    await owner.query<{ d: string }>(
      `SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'consent_event_kind_check'`,
    )
  ).rows[0]!.d;

describe('the down step of the review consent kinds', () => {
  it('refuses while review consent events exist; keeps them; then steps down and up again', async () => {
    const { rows } = await owner.query<{ id: string }>(
      `WITH o AS (INSERT INTO organisation (name, slug, country, onboarding_channel) VALUES ('Testzaak', 'codex-6-migration', 'NL', 'admin') RETURNING id)
       INSERT INTO guest (organisation_id, name, email) SELECT id, 'Gast Test', 'gast@example.test' FROM o RETURNING organisation_id AS id`,
    );
    const org = rows[0]!.id;
    const guest = (await owner.query<{ id: string }>('SELECT id FROM guest WHERE organisation_id = $1', [org])).rows[0]!
      .id;
    await owner.query(
      `INSERT INTO consent_event (organisation_id, guest_id, kind, granted, source, occurred_at, email_key, phone_key)
       VALUES ($1, $2, 'review_email', true, 'import', '2026-01-01T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2)),
              ($1, $2, 'review_email', false, 'staff', '2026-06-01T10:00:00Z', (SELECT consent_email_key(email_key) FROM guest WHERE id = $2), (SELECT consent_phone_key(phone) FROM guest WHERE id = $2))`,
      [org, guest],
    );
    await withServerLock(async () => {
      for (let i = 0; i < NEWER; i += 1) dbmate(tdb.migrationUrl, 'rollback');
      expect(() => dbmate(tdb.migrationUrl, 'rollback')).toThrow(/review consent events/);
      // Nothing changed: the events and the kinds are still there.
      expect(
        (await owner.query(`SELECT count(*)::int AS n FROM consent_event WHERE kind = 'review_email'`)).rows[0].n,
      ).toBe(2);
      expect(await kindCheck()).toContain('review_email');
      await owner.query(`DELETE FROM consent_event WHERE kind IN ('review_email', 'review_sms')`);
      dbmate(tdb.migrationUrl, 'rollback');
      expect(await kindCheck()).not.toContain('review_email');
      dbmate(tdb.migrationUrl, 'up');
      expect(await kindCheck()).toContain('review_email');
    });
  });
});

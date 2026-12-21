import type { INestApplication } from '@nestjs/common';
import { Guest } from '@guestit/contracts';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restaurant } from '../capacity/capacity-setup';
import { idempotency } from '../support/authz';
import { FakeClock, startTestApp } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';

// Codex review of e960dd01, point 3 (DR-194): anonymising a guest erases the
// allergies of its whole merge family, and the detail of an anonymised profile
// never shows allergies. Invented data.

let tdb: TestDatabase;
let app: INestApplication;
let owner: Client;
const clock = new FakeClock(new Date('2026-12-20T10:00:00.000Z'));

beforeAll(async () => {
  tdb = await startTestDatabase();
  app = await startTestApp({ url: tdb.appUrl, memberships: false, clock });
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
  await owner?.end();
  await app?.close();
  await tdb?.stop();
});

describe('allergies and anonymisation of a merge family', () => {
  it("merge A into B, anonymise B: A's allergies are gone and B's detail shows none", async () => {
    const r = await restaurant(app, 'codex-3-family');
    const org = r.scope.organisationId;
    const insert = async (name: string, email: string) =>
      (
        await owner.query<{ id: string }>(
          `INSERT INTO guest (organisation_id, name, email) VALUES ($1, $2, $3) RETURNING id`,
          [org, name, email],
        )
      ).rows[0]!.id;
    const b = await insert('Bea Test', 'bea@example.test');
    const a = await insert('Bea T.', 'bea.t@example.test');
    for (const [id, allergen] of [
      [a, 'peanuts'],
      [b, 'milk'],
    ] as const) {
      await owner.query(
        `INSERT INTO guest_allergy (guest_id, organisation_id, allergens, source, confirmed_at, confirmed_by)
         VALUES ($1, $2, ARRAY[$3], 'staff', NULL, NULL)`,
        [id, org, allergen],
      );
    }
    await owner.query('UPDATE guest SET merged_into_id = $1 WHERE id = $2', [b, a]);
    const before = Guest.parse((await r.admin.send('get', `/orgs/${org}/guests/${b}`)).body);
    expect(before.allergies?.flatMap((x) => x.allergens).sort()).toEqual(['milk', 'peanuts']);

    const res = await r.admin.send(
      'post',
      `/orgs/${org}/guests/${b}/anonymise`,
      { version: before.version, reason: 'Verzoek van de gast' },
      { headers: idempotency() },
    );
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    const left = await owner.query('SELECT guest_id FROM guest_allergy WHERE organisation_id = $1', [org]);
    expect(left.rows).toEqual([]);
    const after = Guest.parse((await r.admin.send('get', `/orgs/${org}/guests/${b}`)).body);
    expect(after.allergies ?? []).toEqual([]);
  });

  it('the detail of an anonymised profile never shows allergies', async () => {
    const r = await restaurant(app, 'codex-3-anonymised');
    const org = r.scope.organisationId;
    const live = (
      await owner.query<{ id: string }>(
        `INSERT INTO guest (organisation_id, name, email) VALUES ($1, 'Cor Test', 'cor@example.test') RETURNING id`,
        [org],
      )
    ).rows[0]!.id;
    const gone = (
      await owner.query<{ id: string }>(
        `INSERT INTO guest (organisation_id, name, email, merged_into_id) VALUES ($1, 'Cor T.', 'cor.t@example.test', $2) RETURNING id`,
        [org, live],
      )
    ).rows[0]!.id;
    await owner.query(
      `INSERT INTO guest_allergy (guest_id, organisation_id, allergens, source) VALUES ($1, $2, '{eggs}', 'staff')`,
      [gone, org],
    );
    // An anonymised profile (for instance one anonymised before this rule) keeps no visible allergies.
    await owner.query(
      `UPDATE guest SET anonymised_at = now(), name = NULL, email = NULL, phone = NULL, notes = NULL, tags = '{}' WHERE id = $1`,
      [live],
    );
    const detail = await r.admin.send('get', `/orgs/${org}/guests/${live}`);
    expect(detail.status, JSON.stringify(detail.body)).toBe(200);
    expect(JSON.stringify(detail.body)).not.toContain('eggs');
  });
});

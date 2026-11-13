import { afterAll, describe, expect, it } from 'vitest';
import { appClient, asMigrator, startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B03, acceptance 2: two test runs at the same time do not affect each
// other — each gets its own database and its own application login.

const started: TestDatabase[] = [];

afterAll(async () => {
  await Promise.all(started.map((db) => db.stop()));
});

describe('parallel test runs (block B03)', () => {
  it('start side by side with separate databases whose data never mixes', async () => {
    const [one, two] = await Promise.all([startTestDatabase(), startTestDatabase()]);
    started.push(one, two);
    expect(one.name).not.toBe(two.name);
    expect(one.appRole).not.toBe(two.appRole);

    // The same table name in both, written concurrently with different data.
    await Promise.all(
      [one, two].map((db, i) =>
        asMigrator(db, ['CREATE TABLE run_probe (run int NOT NULL)', `INSERT INTO run_probe VALUES (${i + 1})`]),
      ),
    );

    for (const [i, db] of [one, two].entries()) {
      const client = await appClient(db);
      try {
        const { rows } = await client.query('SELECT run FROM run_probe');
        expect(rows).toEqual([{ run: i + 1 }]);
      } finally {
        await client.end();
      }
    }
  }, 240_000);
});

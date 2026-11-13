import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '../../src/common/api-error';
import { createDatabase, type Database } from '../../src/database/database';
import { withTenantContext } from '../../src/database/tenant-context';
import {
  type DuplicateSignalSource,
  NameAndTownSource,
  PendingExternalRecordSource,
  PendingOwnerEmailSource,
  PossibleDuplicateOrganisationError,
} from '../../src/modules/onboarding/duplicate-detection';
import { OnboardingService } from '../../src/modules/onboarding/onboarding.service';
import { onboardingWithoutNest } from '../../src/modules/onboarding/onboarding.factory';
import { LocationRepository } from '../../src/modules/tenancy/location.repository';
import { DEMO_TENANTS, seedDemoTenants } from '../../src/seed/demo-tenants';
import { onboardingCommand } from '../support/test-app';
import { startTestDatabase, type TestDatabase } from '../support/test-database';
import { startTestJobs } from '../support/test-jobs';
import { AuditWriter } from '../../src/modules/audit/audit-writer';
import { SystemClock } from '../../src/common/clock';

// Block B04: the one onboarding service — one transaction, duplicate
// detection across tenants, nothing left behind on failure, and no double
// creation under concurrency (real parallel connections).

let tdb: TestDatabase;
let db: Database;
let locations: LocationRepository;
let onboarding: OnboardingService;
let jobs: Awaited<ReturnType<typeof startTestJobs>>;

const sources = (): DuplicateSignalSource[] => [
  new NameAndTownSource(),
  new PendingOwnerEmailSource(),
  new PendingExternalRecordSource(),
];

beforeAll(async () => {
  tdb = await startTestDatabase();
  db = createDatabase(tdb.appUrl, { maxConnections: 10 });
  jobs = await startTestJobs(tdb.appUrl);
  locations = new LocationRepository(db, new AuditWriter(), new SystemClock());
  onboarding = onboardingWithoutNest(db, { sources: sources(), jobs: jobs.jobs });
}, 180_000);

afterAll(async () => {
  await jobs?.stop();
  await db?.destroy();
  await tdb?.stop();
});

/** Counts as the migration role, which sees every tenant. */
async function totals(): Promise<{ organisations: number; locations: number }> {
  const { Client } = await import('pg');
  const client = new Client({ connectionString: tdb.migrationUrl });
  await client.connect();
  try {
    const { rows } = await client.query<{ o: number; l: number }>(
      'SELECT (SELECT count(*)::int FROM organisation) AS o, (SELECT count(*)::int FROM location) AS l',
    );
    return { organisations: rows[0]!.o, locations: rows[0]!.l };
  } finally {
    await client.end();
  }
}

describe('onboarding service (block B04)', () => {
  it('creates the organisation and its first location together, recording the channel', async () => {
    const created = await onboarding.createOrganisation({ ...onboardingCommand('one'), channel: 'self_registration' });
    const row = await withTenantContext(db, { organisationId: created.organisationId }, async (trx) => {
      const org = await trx.selectFrom('organisation').selectAll().executeTakeFirstOrThrow();
      const loc = await trx.selectFrom('location').selectAll().executeTakeFirstOrThrow();
      return { org, loc };
    });
    expect(row.org).toMatchObject({
      id: created.organisationId,
      slug: 'org-one',
      onboarding_channel: 'self_registration',
    });
    expect(row.loc).toMatchObject({
      id: created.locationId,
      organisation_id: created.organisationId,
      town: 'Town one',
    });
  });

  it('refuses a second organisation with the same name and town, in any spelling, across tenants', async () => {
    const first = await onboarding.createOrganisation(
      onboardingCommand('two', { name: 'De Gouden Leeuw', town: 'Delft' }),
    );
    const before = await totals();
    for (const [name, town] of [
      ['De Gouden Leeuw', 'Delft'],
      ['de gouden  leeuw', 'DELFT'],
      ['  De Gouden Leeuw  '.trim(), ' delft '.trim()],
    ] as const) {
      const attempt = onboarding.createOrganisation(
        onboardingCommand(`dup-${Math.random().toString(36).slice(2, 8)}`, { name, town }),
      );
      await expect(attempt).rejects.toBeInstanceOf(PossibleDuplicateOrganisationError);
      await expect(attempt).rejects.toMatchObject({
        code: 'ORGANISATION_POSSIBLE_DUPLICATE',
        matches: [{ organisationId: first.organisationId, signal: 'name_and_town' }],
      });
    }
    expect(await totals()).toEqual(before);
  });

  it('allows the same name in another town, and another name in the same town', async () => {
    await onboarding.createOrganisation(onboardingCommand('three', { name: 'Het Anker', town: 'Zwolle' }));
    await expect(
      onboarding.createOrganisation(onboardingCommand('four', { name: 'Het Anker', town: 'Kampen' })),
    ).resolves.toBeDefined();
    await expect(
      onboarding.createOrganisation(onboardingCommand('five', { name: 'De Kroon', town: 'Zwolle' })),
    ).resolves.toBeDefined();
  });

  it('ignores archived organisations when looking for duplicates', async () => {
    const archived = await onboarding.createOrganisation(onboardingCommand('six', { name: 'Oud Huis', town: 'Hoorn' }));
    await withTenantContext(db, { organisationId: archived.organisationId }, (trx) =>
      trx.updateTable('organisation').set({ archived_at: new Date() }).execute(),
    );
    await expect(
      onboarding.createOrganisation(onboardingCommand('seven', { name: 'Oud Huis', town: 'Hoorn' })),
    ).resolves.toBeDefined();
  });

  it('consults every duplicate source, so later blocks only plug in a lookup', async () => {
    const existing = await onboarding.createOrganisation(onboardingCommand('eight'));
    const byEmail: DuplicateSignalSource = {
      signal: 'owner_email',
      find: (_trx, command) =>
        Promise.resolve(command.ownerEmail === 'taken@test.invalid' ? [existing.organisationId] : []),
    };
    const service = onboardingWithoutNest(db, { sources: [new NameAndTownSource(), byEmail], jobs: jobs.jobs });
    await expect(
      service.createOrganisation(onboardingCommand('nine', { ownerEmail: 'taken@test.invalid' })),
    ).rejects.toMatchObject({ matches: [{ organisationId: existing.organisationId, signal: 'owner_email' }] });
    await expect(service.createOrganisation(onboardingCommand('ten'))).resolves.toBeDefined();
  });

  it('leaves nothing behind when the first location fails', async () => {
    const before = await totals();
    // The organisation insert succeeds, then the location hits a taken public slug.
    const command = onboardingCommand('eleven');
    await expect(
      onboarding.createOrganisation({ ...command, firstLocation: { ...command.firstLocation, publicSlug: 'pub-one' } }),
    ).rejects.toMatchObject({ code: 'PUBLIC_SLUG_TAKEN', status: 409 });
    expect(await totals()).toEqual(before);
  });

  it('answers a taken organisation slug with a stable conflict', async () => {
    const command = onboardingCommand('twelve');
    const attempt = onboarding.createOrganisation({
      ...command,
      organisation: { ...command.organisation, slug: 'org-one' },
    });
    await expect(attempt).rejects.toBeInstanceOf(ApiError);
    await expect(attempt).rejects.toMatchObject({ code: 'ORGANISATION_SLUG_TAKEN' });
  });

  it('validates the command before touching the database', async () => {
    const before = await totals();
    const bad = onboardingCommand('thirteen');
    await expect(
      onboarding.createOrganisation({ ...bad, firstLocation: { ...bad.firstLocation, timezone: 'Mars/Base' } }),
    ).rejects.toThrow();
    await expect(onboarding.createOrganisation({ ...bad, ownerEmail: 'not-an-email' })).rejects.toThrow();
    await expect(
      onboarding.createOrganisation({ ...bad, organisationId: '0192f0a0-0000-7000-8000-00000000000a' } as never),
    ).rejects.toThrow();
    expect(await totals()).toEqual(before);
  });

  it('creates exactly one organisation when the same restaurant is onboarded concurrently', async () => {
    const before = await totals();
    // Six services on six separate connections, so the attempts really overlap in the database.
    const pools = Array.from({ length: 6 }, () => createDatabase(tdb.appUrl, { maxConnections: 1 }));
    const attempts = await Promise.allSettled(
      pools.map((pool, i) =>
        onboardingWithoutNest(pool, { sources: sources(), jobs: jobs.jobs }).createOrganisation(
          // Different slugs, same name and town: only duplicate detection can stop the second one.
          onboardingCommand(`race-${i}`, { name: 'Café Gelijktijdig', town: 'Breda' }),
        ),
      ),
    );
    await Promise.all(pools.map((pool) => pool.destroy()));
    const created = attempts.filter((a) => a.status === 'fulfilled');
    const refused = attempts.filter((a) => a.status === 'rejected');
    expect(created).toHaveLength(1);
    expect(refused).toHaveLength(5);
    for (const r of refused)
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(PossibleDuplicateOrganisationError);
    expect(await totals()).toEqual({ organisations: before.organisations + 1, locations: before.locations + 1 });
  });
});

describe('demo seed (block B04)', () => {
  it('creates the demo tenants through onboarding, and a second run changes nothing', async () => {
    const first = await seedDemoTenants(onboarding, locations);
    expect(first.map((o) => o.result)).toEqual(DEMO_TENANTS.map(() => 'created'));
    const before = await totals();
    const second = await seedDemoTenants(onboarding, locations);
    expect(second.map((o) => o.result)).toEqual(DEMO_TENANTS.map(() => 'already present'));
    expect(await totals()).toEqual(before);
    const groep = first.find((o) => o.name === 'Demo Groep Noord');
    const locs = await locations.list({ organisationId: groep!.organisationId! });
    expect(locs.map((l) => l.slug).sort()).toEqual(['amersfoort', 'utrecht']);
  });
});

describe('advisory lock', () => {
  it('is transaction-scoped: nothing stays locked after onboarding', async () => {
    await onboarding.createOrganisation(onboardingCommand('fourteen'));
    const { rows } = await sql<{ n: number }>`
      SELECT count(*)::int AS n FROM pg_locks
      WHERE locktype = 'advisory' AND objid = 4202604
        -- pg_locks is server-wide; other test databases onboard in parallel.
        AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`.execute(db);
    expect(rows[0]?.n).toBe(0);
  });
});

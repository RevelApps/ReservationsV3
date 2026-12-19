import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../../src/database/database';
import { LocationRepository } from '../../src/modules/tenancy/location.repository';
import { onboardingWithoutNest } from '../../src/modules/onboarding/onboarding.factory';
import { onboardingCommand } from '../support/test-app';
import { startTestJobs } from '../support/test-jobs';
import { AuditWriter, SYSTEM_ACTOR } from '../../src/modules/audit/audit-writer';
import { SystemClock } from '../../src/common/clock';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B04 at the database level, connected as the application login:
// acceptance 1 (no scope → no rows), 3 (scope columns NOT NULL), 5 (public
// slug unique across the platform), and the integrity rules of the tenancy
// tables (archive-only, IANA time zone, UUID v7, updated_at).

let tdb: TestDatabase;
let db: Database;
let app: Client;
let orgA: { organisationId: string; locationId: string };
let orgB: { organisationId: string; locationId: string };

beforeAll(async () => {
  tdb = await startTestDatabase();
  db = createDatabase(tdb.appUrl, { maxConnections: 2 });
  const jobs = await startTestJobs(tdb.appUrl);
  const onboarding = onboardingWithoutNest(db, { jobs: jobs.jobs });
  orgA = await onboarding.createOrganisation(onboardingCommand('a'));
  orgB = await onboarding.createOrganisation(onboardingCommand('b'));
  await jobs.stop();
  app = await appClient(tdb);
}, 180_000);

afterAll(async () => {
  await app?.end();
  await db?.destroy();
  await tdb?.stop();
});

/** Runs statements in one transaction with the given scope, as withTenantContext does. */
async function scoped<T = Record<string, unknown>>(
  scope: { organisationId: string; locationId?: string },
  statement: string,
  params: unknown[] = [],
): Promise<T[]> {
  await app.query('BEGIN');
  try {
    await app.query("SELECT set_config('app.organisation_id', $1, true)", [scope.organisationId]);
    await app.query("SELECT set_config('app.location_id', $1, true)", [scope.locationId ?? '']);
    const { rows } = await app.query(statement, params);
    await app.query('COMMIT');
    return rows as T[];
  } catch (error) {
    await app.query('ROLLBACK');
    throw error;
  }
}

/**
 * Global identity tables (block B05; scripts/check_tenancy.py UNSCOPED_TABLES):
 * a user may belong to several organisations and signs in before any tenant is
 * chosen, so these carry no tenant scope. The list is exact — a new unscoped
 * table fails here until it is reviewed and added. public_request (block B15)
 * is the public routes' rate-limiter evidence, recorded before a slug or token
 * is known to name a tenant (IPs only, like auth_attempt). registration
 * (block B28a; ADR 0017) is a sign-up before any tenant exists: the
 * organisation is created only when its link is verified. email_code_challenge
 * (FEAT-012, DR-119) is browser-bound email proof before a tenant is chosen.
 * platform_setting (FEAT-027 part 7) holds Guestit-wide switches — the AI
 * import kill switch — with no tenant or guest data.
 */
const GLOBAL_TABLES = [
  'auth_attempt',
  'email_code_challenge',
  'email_outbox',
  'one_time_token',
  'password_credential',
  'permission',
  'pin_failure',
  'platform_audit_event',
  'platform_membership',
  'platform_setting',
  'public_request',
  'registration',
  'role',
  'role_permission',
  'session',
  'staff_pin',
  'user_',
];

async function sqlState(work: Promise<unknown>): Promise<string | undefined> {
  try {
    await work;
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

describe('row-level security on the tenancy tables (acceptance 1)', () => {
  it('returns zero rows without a scope', async () => {
    expect((await app.query('SELECT * FROM organisation')).rows).toEqual([]);
    expect((await app.query('SELECT * FROM location')).rows).toEqual([]);
    expect((await app.query('SELECT count(*)::int AS n FROM location')).rows).toEqual([{ n: 0 }]);
  });

  it('shows only the scoped organisation, even without a WHERE clause', async () => {
    const orgs = await scoped<{ id: string }>({ organisationId: orgA.organisationId }, 'SELECT id FROM organisation');
    expect(orgs.map((r) => r.id)).toEqual([orgA.organisationId]);
    const locs = await scoped<{ id: string }>({ organisationId: orgA.organisationId }, 'SELECT id FROM location');
    expect(locs.map((r) => r.id)).toEqual([orgA.locationId]);
  });

  it('narrows to one location when the scope names one', async () => {
    const other = await scoped<{ id: string }>(
      { organisationId: orgA.organisationId },
      `INSERT INTO location (organisation_id, name, slug, public_slug, timezone, town, country)
       VALUES ($1, 'Second', 'second', 'pub-a-second', 'Europe/Amsterdam', 'Leiden', 'NL') RETURNING id`,
      [orgA.organisationId],
    );
    const narrowed = await scoped<{ id: string }>(
      { organisationId: orgA.organisationId, locationId: orgA.locationId },
      'SELECT id FROM location',
    );
    expect(narrowed.map((r) => r.id)).toEqual([orgA.locationId]);
    expect(other).toHaveLength(1);
  });

  it('refuses to write a row for another organisation', async () => {
    const insert = scoped(
      { organisationId: orgA.organisationId },
      `INSERT INTO location (organisation_id, name, slug, public_slug, timezone, town, country)
       VALUES ($1, 'Smuggled', 'smuggled', 'pub-smuggled', 'Europe/Amsterdam', 'Delft', 'NL')`,
      [orgB.organisationId],
    );
    expect(await sqlState(insert)).toBe('42501');
  });

  it('cannot move a location to another organisation', async () => {
    const move = scoped(
      { organisationId: orgA.organisationId },
      'UPDATE location SET organisation_id = $1 WHERE id = $2',
      [orgB.organisationId, orgA.locationId],
    );
    expect(await sqlState(move)).toBe('42501');
  });

  it("does not change another organisation's rows (they are invisible)", async () => {
    const rows = await scoped(
      { organisationId: orgA.organisationId },
      "UPDATE location SET name = 'Hijacked' WHERE id = $1 RETURNING id",
      [orgB.locationId],
    );
    expect(rows).toEqual([]);
    const b = await scoped<{ name: string }>({ organisationId: orgB.organisationId }, 'SELECT name FROM location');
    expect(b.map((r) => r.name)).not.toContain('Hijacked');
  });

  it('cannot create an organisation outside its own context', async () => {
    const insert = scoped(
      { organisationId: orgA.organisationId },
      "INSERT INTO organisation (name, slug, country, onboarding_channel) VALUES ('Rogue', 'rogue', 'NL', 'admin')",
    );
    expect(await sqlState(insert)).toBe('42501');
  });
});

describe('integrity rules', () => {
  it('lets the application archive but never delete organisations and locations', async () => {
    expect(await sqlState(scoped({ organisationId: orgA.organisationId }, 'DELETE FROM location'))).toBe('42501');
    expect(await sqlState(scoped({ organisationId: orgA.organisationId }, 'DELETE FROM organisation'))).toBe('42501');
  });

  it('accepts IANA zones and refuses anything else', async () => {
    const setZone = (zone: string) =>
      scoped({ organisationId: orgA.organisationId }, 'UPDATE location SET timezone = $1 WHERE id = $2', [
        zone,
        orgA.locationId,
      ]);
    for (const zone of ['Europe/Amsterdam', 'America/Argentina/Buenos_Aires', 'UTC']) {
      expect(await sqlState(setZone(zone)), zone).toBeUndefined();
    }
    for (const zone of ['Mars/Olympus', 'CET', 'EST5EDT', '+01:00', '', 'europe/amsterdam ']) {
      expect(await sqlState(setZone(zone)), zone).toBe('23514');
    }
  });

  it('enforces slug, country and name formats in the database', async () => {
    for (const [column, value] of [
      ['slug', 'Has Spaces'],
      ['public_slug', 'UPPER'],
      ['public_slug', 'a'],
      ['country', 'nl'],
      ['name', ' padded '],
      ['town', ''],
    ]) {
      const update = scoped(
        { organisationId: orgA.organisationId },
        `UPDATE location SET ${column} = $1 WHERE id = $2`,
        [value, orgA.locationId],
      );
      expect(await sqlState(update), `${column}=${value}`).toBe('23514');
    }
  });

  it('issues time-ordered UUID v7 ids', async () => {
    const { rows } = await app.query<{ id: string }>('SELECT app_uuid_v7()::text AS id FROM generate_series(1, 50)');
    for (const { id } of rows)
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(rows.map((r) => r.id)).size).toBe(50);
    const ms = (id: string) => parseInt(id.replace(/-/g, '').slice(0, 12), 16);
    const now = Date.now();
    expect(Math.abs(ms(rows[0]!.id) - now)).toBeLessThan(60_000);
    expect(orgA.organisationId < orgB.organisationId).toBe(true);
  });

  it('stamps updated_at and keeps created_at on update', async () => {
    const [before] = await scoped<{ created_at: Date; updated_at: Date }>(
      { organisationId: orgA.organisationId },
      'SELECT created_at, updated_at FROM organisation',
    );
    await new Promise((r) => setTimeout(r, 20));
    const [after] = await scoped<{ created_at: Date; updated_at: Date }>(
      { organisationId: orgA.organisationId },
      "UPDATE organisation SET name = 'Restaurant a renamed' RETURNING created_at, updated_at",
    );
    expect(after!.created_at.getTime()).toBe(before!.created_at.getTime());
    expect(after!.updated_at.getTime()).toBeGreaterThan(before!.updated_at.getTime());
  });
});

describe('public slug (acceptance 5)', () => {
  it('is unique across the platform, not only within an organisation', async () => {
    const reuse = scoped(
      { organisationId: orgB.organisationId },
      `INSERT INTO location (organisation_id, name, slug, public_slug, timezone, town, country)
       VALUES ($1, 'Copy', 'copy', 'pub-a', 'Europe/Amsterdam', 'Gouda', 'NL')`,
      [orgB.organisationId],
    );
    await expect(reuse).rejects.toMatchObject({ code: '23505', constraint: 'location_public_slug_key' });
  });

  it('allows the same internal slug in two organisations', async () => {
    // Both onboarding commands used slug "main" for the first location.
    const a = await scoped<{ slug: string }>(
      { organisationId: orgA.organisationId },
      'SELECT slug FROM location WHERE id = $1',
      [orgA.locationId],
    );
    const b = await scoped<{ slug: string }>(
      { organisationId: orgB.organisationId },
      'SELECT slug FROM location WHERE id = $1',
      [orgB.locationId],
    );
    expect(a[0]?.slug).toBe('main');
    expect(b[0]?.slug).toBe('main');
  });
});

describe('scope columns (acceptance 3)', () => {
  it('every table except the tenant root and the global identity tables has a scope column NOT NULL', async () => {
    const { rows } = await app.query<{ table_name: string; scoped: boolean }>(`
      SELECT t.table_name,
             EXISTS (SELECT 1 FROM information_schema.columns c
                     WHERE c.table_schema = 'public' AND c.table_name = t.table_name
                       AND c.column_name IN ('organisation_id', 'location_id')
                       AND c.is_nullable = 'NO' AND c.data_type = 'uuid') AS scoped
      FROM information_schema.tables t
      WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND t.table_name <> 'schema_migrations'
      ORDER BY t.table_name`);
    // information_schema only lists tables the role may access: query the catalog as well.
    // Partitions (audit_event_yYYYYmMM, block B07) are covered by their parent's
    // scope and policy, and the application role cannot open them directly
    // (audit tests, block B07).
    const all = await app.query<{ relname: string }>(`
      SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> 'schema_migrations'
        AND NOT c.relispartition ORDER BY 1`);
    expect(rows.map((r) => r.table_name)).toEqual(all.rows.map((r) => r.relname));
    const unscoped = rows.filter((r) => !r.scoped).map((r) => r.table_name);
    expect(unscoped).toEqual(['organisation', ...GLOBAL_TABLES].sort());
  });

  it('every tenant table has row-level security enabled with a tenant_isolation policy', async () => {
    const { rows } = await app.query<{ relname: string; relrowsecurity: boolean; policy: string | null }>(`
      SELECT c.relname, c.relrowsecurity,
             (SELECT p.polname FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = c.relname || '_tenant_isolation') AS policy
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND c.relname <> 'schema_migrations'
        AND NOT c.relispartition ORDER BY 1`);
    for (const row of rows.filter((r) => !GLOBAL_TABLES.includes(r.relname))) {
      expect(row.relrowsecurity, row.relname).toBe(true);
      expect(row.policy, row.relname).toBe(`${row.relname}_tenant_isolation`);
    }
  });
});

describe('cross-tenant duplicate lookup', () => {
  it('finds an organisation the caller cannot see, and returns its id only', async () => {
    const { rows, fields } = await app.query(
      "SELECT * FROM app_find_duplicate_organisations('  RESTAURANT   b ', 'town B')",
    );
    expect(rows).toEqual([{ organisation_id: orgB.organisationId }]);
    expect(fields.map((f) => f.name)).toEqual(['organisation_id']);
  });

  it('is pinned against search_path tricks', async () => {
    const { rows } = await app.query<{ proconfig: string[] }>(
      "SELECT proconfig FROM pg_proc WHERE proname = 'app_find_duplicate_organisations'",
    );
    expect(rows[0]?.proconfig).toEqual(['search_path=pg_catalog, pg_temp']);
  });
});

describe('each lock holds on its own (ADR 0002)', () => {
  it('the repository filter keeps tenants apart even where row-level security does not apply', async () => {
    // The migration role owns the tables, so row-level security does not apply
    // to it: only the repository's own scope condition separates the tenants.
    const owner = createDatabase(tdb.migrationUrl, { maxConnections: 1 });
    try {
      const repository = new LocationRepository(owner, new AuditWriter(), new SystemClock());
      const listed = await repository.list({ organisationId: orgA.organisationId });
      expect(listed.length).toBeGreaterThan(0);
      expect(listed.every((l) => l.organisationId === orgA.organisationId)).toBe(true);
      expect(await repository.find({ organisationId: orgA.organisationId }, orgB.locationId)).toBeUndefined();
      const outcome = await repository.update(
        { organisationId: orgA.organisationId },
        orgB.locationId,
        onboardingCommand('lock2').firstLocation,
        1,
        SYSTEM_ACTOR,
      );
      expect(outcome).toEqual({ kind: 'not_found' });
    } finally {
      await owner.destroy();
    }
  });
});

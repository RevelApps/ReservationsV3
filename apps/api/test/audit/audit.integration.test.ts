import type { INestApplication } from '@nestjs/common';
import { DEFAULT_RETENTION, retentionReport } from '@guestit/backend';
import { createLogger } from '@guestit/observability/node';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SystemClock } from '../../src/common/clock';
import { createDatabase, type Database } from '../../src/database/database';
import { AuditWriter, SYSTEM_ACTOR, type TenantAuditEvent } from '../../src/modules/audit/audit-writer';
import { onboardingWithoutNest } from '../../src/modules/onboarding/onboarding.factory';
import { LocationRepository } from '../../src/modules/tenancy/location.repository';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';
import { startTestJobs } from '../support/test-jobs';
import type { Transaction } from 'kysely';
import type { DB } from '../../src/database/db.generated';

// Block B07 at the database level: audit rows are immutable for the
// application role, also through a partition; a failed audit write undoes
// the change it describes; partitions are created ahead; the retention
// framework reports and deletes nothing.

let tdb: TestDatabase;
let nest: INestApplication;
let app: Client;
let owner: Client;
let db: Database;
let org: { organisationId: string; locationId: string };

beforeAll(async () => {
  tdb = await startTestDatabase();
  nest = await startTestApp({ url: tdb.appUrl, memberships: false });
  org = await services(nest).onboarding.createOrganisation(onboardingCommand('audit-a'));
  app = await appClient(tdb);
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
  db = createDatabase(tdb.appUrl, { maxConnections: 2 });
}, 180_000);

afterAll(async () => {
  await db?.destroy();
  await app?.end();
  await owner?.end();
  await nest?.close();
  await tdb?.stop();
});

async function sqlState(work: Promise<unknown>): Promise<string | undefined> {
  try {
    await work;
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

async function scoped(organisationId: string, statement: string, params: unknown[] = []) {
  await app.query('BEGIN');
  try {
    await app.query("SELECT set_config('app.organisation_id', $1, true)", [organisationId]);
    const result = await app.query(statement, params);
    await app.query('COMMIT');
    return result.rows;
  } catch (error) {
    await app.query('ROLLBACK');
    throw error;
  }
}

const partitions = async () =>
  (
    await owner.query<{ name: string }>(
      `SELECT c.relname AS name FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
       WHERE i.inhparent = 'audit_event'::regclass ORDER BY 1`,
    )
  ).rows.map((row) => row.name);

describe('audit rows are immutable for the application role (acceptance 1)', () => {
  it('no UPDATE, DELETE or TRUNCATE on audit_event, even inside its own tenant', async () => {
    expect((await scoped(org.organisationId, 'SELECT id FROM audit_event')).length).toBeGreaterThan(0);
    for (const statement of [
      "UPDATE audit_event SET reason = 'changed'",
      'DELETE FROM audit_event',
      'TRUNCATE audit_event',
    ]) {
      expect(await sqlState(scoped(org.organisationId, statement)), statement).toBe('42501');
    }
  });

  it('every partition is closed to the application role, so row-level security cannot be bypassed', async () => {
    const names = await partitions();
    expect(names.length).toBeGreaterThan(12);
    for (const name of names) {
      const { rows } = await owner.query<{ any: boolean }>(
        `SELECT has_table_privilege('guestit_app', $1, 'SELECT') OR has_table_privilege('guestit_app', $1, 'INSERT')
             OR has_table_privilege('guestit_app', $1, 'UPDATE') OR has_table_privilege('guestit_app', $1, 'DELETE') AS any`,
        [name],
      );
      expect(rows[0]!.any, name).toBe(false);
    }
    const month = names.find((name) => name === 'audit_event_y2026m11')!;
    expect(await sqlState(app.query(`SELECT * FROM ${month}`))).toBe('42501');
    expect(await sqlState(app.query(`DELETE FROM ${month}`))).toBe('42501');
  });
});

describe('a failed audit write rolls back the change (acceptance 2)', () => {
  /** Writes an event the database refuses (the action fails its CHECK). */
  class RefusedAuditWriter extends AuditWriter {
    override tenant(trx: Transaction<DB>, event: TenantAuditEvent, at: Date): Promise<void> {
      return super.tenant(trx, { ...event, action: 'Not An Action' }, at);
    }
  }

  it('creating or changing a location leaves nothing behind', async () => {
    const repository = new LocationRepository(db, new RefusedAuditWriter(), new SystemClock());
    const fields = { ...onboardingCommand('audit-fail').firstLocation, slug: 'never', publicSlug: 'audit-never' };
    await expect(repository.create({ organisationId: org.organisationId }, fields, SYSTEM_ACTOR)).rejects.toThrow();
    const { rows } = await owner.query("SELECT 1 FROM location WHERE public_slug = 'audit-never'");
    expect(rows).toEqual([]);

    const before = await owner.query<{ name: string; version: number }>(
      'SELECT name, version FROM location WHERE id = $1',
      [org.locationId],
    );
    const update = { ...onboardingCommand('audit-a').firstLocation, name: 'Renamed' };
    await expect(
      repository.update(
        { organisationId: org.organisationId },
        org.locationId,
        update,
        before.rows[0]!.version,
        SYSTEM_ACTOR,
      ),
    ).rejects.toThrow();
    const after = await owner.query('SELECT name, version FROM location WHERE id = $1', [org.locationId]);
    expect(after.rows).toEqual(before.rows);
  });

  it('onboarding leaves no organisation, location, invitation or email behind', async () => {
    const jobs = await startTestJobs(tdb.appUrl);
    try {
      const failing = onboardingWithoutNest(db, { jobs: jobs.jobs });
      (failing as unknown as { audit: AuditWriter }).audit = new RefusedAuditWriter();
      await expect(
        failing.createOrganisation(onboardingCommand('audit-gone', { ownerEmail: 'gone@test.invalid' })),
      ).rejects.toThrow();
      const counts = await owner.query(
        `SELECT (SELECT count(*) FROM organisation WHERE slug = 'org-audit-gone')::int AS organisations,
                (SELECT count(*) FROM user_ WHERE email = 'gone@test.invalid')::int AS users,
                (SELECT count(*) FROM pgboss.job WHERE name = 'email.deliver'
                   AND data->'payload'->>'outboxId' NOT IN (SELECT id::text FROM email_outbox))::int AS orphan_jobs`,
      );
      expect(counts.rows).toEqual([{ organisations: 0, users: 0, orphan_jobs: 0 }]);
    } finally {
      await jobs.stop();
    }
  });
});

describe('what is audited (AUDIT-001; register DR-35)', () => {
  it('onboarding records organisation.created; location changes record before and after with the actor', async () => {
    const events = await scoped(
      org.organisationId,
      'SELECT action, actor_type, entity_type, after_json FROM audit_event ORDER BY occurred_at, id',
    );
    expect(events).toContainEqual(
      expect.objectContaining({
        action: 'organisation.created',
        actor_type: 'system',
        entity_type: 'organisation',
        after_json: expect.objectContaining({ channel: 'admin', firstLocationId: org.locationId }),
      }),
    );
    const actor = '0192f0a0-0000-7000-8000-00000000a0d1';
    const repository = new LocationRepository(db, new AuditWriter(), new SystemClock());
    const fields = { ...onboardingCommand('audit-new').firstLocation, slug: 'second', publicSlug: 'audit-second' };
    const created = await repository.create({ organisationId: org.organisationId }, fields, {
      actorType: 'staff',
      actorId: actor,
    });
    const outcome = await repository.update(
      { organisationId: org.organisationId },
      created.id,
      { ...fields, name: 'Tweede zaak' },
      created.version,
      { actorType: 'staff', actorId: actor },
    );
    expect(outcome.kind).toBe('updated');
    const rows = await scoped(
      org.organisationId,
      `SELECT action, actor_id, location_id, before_json->>'name' AS before, after_json->>'name' AS after
       FROM audit_event WHERE entity_id = $1 ORDER BY occurred_at, action`,
      [created.id],
    );
    expect(rows).toEqual([
      { action: 'location.created', actor_id: actor, location_id: created.id, before: null, after: fields.name },
      {
        action: 'location.updated',
        actor_id: actor,
        location_id: created.id,
        before: fields.name,
        after: 'Tweede zaak',
      },
    ]);
  });
});

describe('monthly partitions', () => {
  it('cover 2026 onwards and twelve months ahead; the function adds months ahead, idempotently and within bounds', async () => {
    const names = await partitions();
    expect(names[0]).toBe('audit_event_y2026m01');
    const ahead = new Date();
    ahead.setUTCDate(1);
    ahead.setUTCMonth(ahead.getUTCMonth() + 12);
    const expected = `audit_event_y${ahead.getUTCFullYear()}m${String(ahead.getUTCMonth() + 1).padStart(2, '0')}`;
    expect(names).toContain(expected);

    const first = await app.query<{ n: number }>('SELECT app_ensure_audit_partitions(14) AS n');
    expect(first.rows[0]!.n).toBe(2);
    const again = await app.query<{ n: number }>('SELECT app_ensure_audit_partitions(14) AS n');
    expect(again.rows[0]!.n).toBe(0);
    expect(await sqlState(app.query('SELECT app_ensure_audit_partitions(25)'))).toBe('22023');
    expect(await sqlState(app.query('SELECT app_ensure_audit_partitions(-1)'))).toBe('22023');
    // The application role still has no DDL of its own.
    expect(
      await sqlState(
        app.query(
          "CREATE TABLE audit_event_evil PARTITION OF audit_event FOR VALUES FROM ('2030-01-01') TO ('2030-02-01')",
        ),
      ),
    ).toBe('42501');
  });

  it('an event outside every partition is refused, so the change it belongs to fails rather than going unaudited', async () => {
    const state = await sqlState(
      scoped(
        org.organisationId,
        `INSERT INTO audit_event (organisation_id, actor_type, occurred_at, action) VALUES ($1, 'system', '2020-01-01', 'test.event')`,
        [org.organisationId],
      ),
    );
    expect(state).toBe('23514');
  });
});

describe('retention framework (decision B9; registers DR-09, DR-48)', () => {
  it('reports the rows older than the cutoff and deletes nothing', async () => {
    const count = async () =>
      (
        await owner.query<{ n: number }>(
          'SELECT (SELECT count(*) FROM audit_event) + (SELECT count(*) FROM platform_audit_event) AS n',
        )
      ).rows[0]!.n;
    const before = await count();
    const lines: string[] = [];
    const logger = createLogger({
      service: 'worker',
      level: 'info',
      destination: { write: (line: string) => (lines.push(line), true) } as never,
    });
    // Ten years from now, everything existing is due.
    const future = new Date(Date.now() + 10 * 366 * 86_400_000);
    const report = await retentionReport(db, DEFAULT_RETENTION, future, logger);
    expect(report.map((line) => [line.table, line.deletion])).toEqual([
      ['audit_event', 'off'],
      ['platform_audit_event', 'off'],
    ]);
    expect(report[0]!.rowsDue).toBeGreaterThan(0);
    expect(await count()).toBe(before);
    expect(lines.join('')).toContain('"deletion":"off"');
    const now = await retentionReport(db, DEFAULT_RETENTION, new Date(), logger);
    expect(now.every((line) => line.rowsDue === 0)).toBe(true);
  });

  it('app_retention_due knows only its own tables', async () => {
    expect(await sqlState(app.query("SELECT * FROM app_retention_due('user_', now())"))).toBe('22023');
  });
});

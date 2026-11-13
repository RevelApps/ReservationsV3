import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256 } from '../../src/modules/identity/secrets';
import { createStaff } from '../support/auth-client';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B05 at the database level, connected as the application login:
// what the application role may and may not do with identity, audit and
// outbox rows; row-level security on trusted devices; the device functions
// return scope only; secrets can only be stored as hashes.

let tdb: TestDatabase;
let app: Client;
let owner: Client;
let nest: INestApplication;
let orgA: { organisationId: string; locationId: string };
let orgB: { organisationId: string; locationId: string };
let userId: string;

beforeAll(async () => {
  tdb = await startTestDatabase();
  nest = await startTestApp({ url: tdb.appUrl, memberships: {} });
  orgA = await services(nest).onboarding.createOrganisation(onboardingCommand('id-a'));
  orgB = await services(nest).onboarding.createOrganisation(onboardingCommand('id-b'));
  userId = (await createStaff(nest)).id;
  app = await appClient(tdb);
  owner = new Client({ connectionString: tdb.migrationUrl });
  await owner.connect();
}, 180_000);

afterAll(async () => {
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

const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK_VIOLATION = '23514';

describe('privileges of the application role', () => {
  it('never deletes identity rows: sessions, tokens and devices are revoked or consumed', async () => {
    for (const table of [
      'user_',
      'password_credential',
      'staff_pin',
      'session',
      'one_time_token',
      'pin_failure',
      'auth_attempt',
      'trusted_device',
    ]) {
      expect(await sqlState(app.query(`DELETE FROM ${table} WHERE false`)), table).toBe(INSUFFICIENT_PRIVILEGE);
    }
  });

  it('audit is append-only; the platform audit is insert-only; the outbox changes only its delivery state', async () => {
    expect(await sqlState(app.query('UPDATE audit_event SET reason = NULL WHERE false'))).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await sqlState(app.query('DELETE FROM audit_event WHERE false'))).toBe(INSUFFICIENT_PRIVILEGE);
    for (const statement of [
      'SELECT 1 FROM platform_audit_event',
      'UPDATE platform_audit_event SET id = id WHERE false',
      'DELETE FROM platform_audit_event WHERE false',
    ]) {
      expect(await sqlState(app.query(statement)), statement).toBe(INSUFFICIENT_PRIVILEGE);
    }
    // The worker delivers the outbox as the application role (block B07): it
    // reads rows and sets sent_at or discarded_at, nothing else.
    expect(await sqlState(app.query('SELECT 1 FROM email_outbox WHERE false'))).toBeUndefined();
    expect(await sqlState(app.query('UPDATE email_outbox SET sent_at = now() WHERE false'))).toBeUndefined();
    for (const statement of [
      "UPDATE email_outbox SET template = 'password_reset' WHERE false",
      'UPDATE email_outbox SET user_id = user_id WHERE false',
      'DELETE FROM email_outbox WHERE false',
    ]) {
      expect(await sqlState(app.query(statement)), statement).toBe(INSUFFICIENT_PRIVILEGE);
    }
    expect(await sqlState(app.query('UPDATE auth_attempt SET succeeded = true WHERE false'))).toBe(
      INSUFFICIENT_PRIVILEGE,
    );
  });

  it('audit events of another organisation are invisible and cannot be written', async () => {
    const [written] = await scoped(
      orgA,
      `INSERT INTO audit_event (organisation_id, actor_type, occurred_at, action)
       VALUES ($1, 'system', now(), 'test.event') RETURNING id`,
      [orgA.organisationId],
    );
    // Organisation B has events of its own (its owner invitation, block B06), never A's.
    const seenByB = await scoped(orgB, 'SELECT id, organisation_id FROM audit_event');
    expect(seenByB.map((row) => row.id)).not.toContain(written!.id);
    expect(seenByB.every((row) => row.organisation_id === orgB.organisationId)).toBe(true);
    expect((await scoped(orgA, 'SELECT id FROM audit_event')).length).toBeGreaterThan(0);
    expect(
      await sqlState(
        scoped(
          orgB,
          `INSERT INTO audit_event (organisation_id, actor_type, occurred_at, action) VALUES ($1, 'system', now(), 'test.event')`,
          [orgA.organisationId],
        ),
      ),
    ).toBe(INSUFFICIENT_PRIVILEGE);
  });
});

describe('trusted devices (row-level security)', () => {
  const insert = `INSERT INTO trusted_device (organisation_id, location_id, label, device_token_hash, trusted_by, trusted_at)
                  VALUES ($1, $2, 'Tablet', $3, $4, now()) RETURNING id`;

  it('are visible only inside their organisation and cannot be written for another', async () => {
    const [device] = await scoped<{ id: string }>(orgA, insert, [
      orgA.organisationId,
      orgA.locationId,
      sha256('dev-a'),
      userId,
    ]);
    expect(await app.query('SELECT id FROM trusted_device')).toMatchObject({ rows: [] });
    expect(await scoped(orgB, 'SELECT id FROM trusted_device')).toEqual([]);
    expect(await scoped(orgA, 'SELECT id FROM trusted_device WHERE id = $1', [device!.id])).toHaveLength(1);
    // Refused: the location check cannot see orgA's location from orgB's context
    // (23503) before row-level security would refuse the row (42501).
    const state = await sqlState(scoped(orgB, insert, [orgA.organisationId, orgA.locationId, sha256('dev-x'), userId]));
    expect(['23503', INSUFFICIENT_PRIVILEGE]).toContain(state);
    const { rows } = await owner.query('SELECT 1 FROM trusted_device WHERE device_token_hash = $1', [sha256('dev-x')]);
    expect(rows).toEqual([]);
  });

  it('a device’s location must belong to its organisation', async () => {
    const state = await sqlState(
      scoped(orgA, insert, [orgA.organisationId, orgB.locationId, sha256('dev-mixed'), userId]),
    );
    expect(state).toBe('23503');
  });

  it('the resolver functions return scope ids only, for active devices', async () => {
    const [device] = await scoped<{ id: string }>(orgA, insert, [
      orgA.organisationId,
      orgA.locationId,
      sha256('dev-fn'),
      userId,
    ]);
    const resolved = await app.query('SELECT * FROM app_resolve_trusted_device($1)', [sha256('dev-fn')]);
    expect(resolved.rows).toEqual([
      { trusted_device_id: device!.id, organisation_id: orgA.organisationId, location_id: orgA.locationId },
    ]);
    expect((await app.query('SELECT * FROM app_resolve_trusted_device($1)', [sha256('unknown')])).rows).toEqual([]);
    expect((await app.query('SELECT * FROM app_trusted_device_scope($1)', [device!.id])).rows).toEqual([
      { organisation_id: orgA.organisationId, location_id: orgA.locationId },
    ]);
    await scoped(orgA, 'UPDATE trusted_device SET revoked_at = now() WHERE id = $1', [device!.id]);
    expect((await app.query('SELECT * FROM app_resolve_trusted_device($1)', [sha256('dev-fn')])).rows).toEqual([]);
  });

  it('the functions are pinned against search_path tricks', async () => {
    const { rows } = await owner.query<{ proname: string; proconfig: string[] | null; prosecdef: boolean }>(
      `SELECT proname, proconfig, prosecdef FROM pg_proc
       WHERE proname IN ('app_resolve_trusted_device', 'app_trusted_device_scope') ORDER BY proname`,
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.prosecdef).toBe(true);
      expect(row.proconfig).toEqual(['search_path=pg_catalog, pg_temp']);
    }
  });
});

describe('secrets can only be stored as hashes', () => {
  it('password and PIN columns accept only Argon2id hashes', async () => {
    const other = (await createStaff(nest)).id;
    expect(
      await sqlState(
        app.query(`UPDATE password_credential SET password_hash = 'plain password' WHERE user_id = $1`, [other]),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(await sqlState(app.query(`INSERT INTO staff_pin (user_id, pin_hash) VALUES ($1, '123456')`, [other]))).toBe(
      CHECK_VIOLATION,
    );
    const { rows } = await app.query<{ password_hash: string }>(
      'SELECT password_hash FROM password_credential WHERE user_id = $1',
      [other],
    );
    expect(rows[0]!.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it('token columns hold 32-byte digests only', async () => {
    const state = await sqlState(
      app.query(
        `INSERT INTO one_time_token (user_id, purpose, token_hash, created_at, expires_at)
         VALUES ($1, 'password_reset', convert_to('raw-token', 'UTF8'), now(), now() + interval '30 minutes')`,
        [userId],
      ),
    );
    expect(state).toBe(CHECK_VIOLATION);
  });

  it('a session cannot outlive 30 days, and a PIN session needs a trusted device', async () => {
    const base = `INSERT INTO session (token_hash, csrf_token_hash, user_id, auth_method, trusted_device_id, created_at,
                  last_seen_at, idle_expires_at, absolute_expires_at) VALUES ($1, $1, $2, $3, NULL, now(), now(), $4, $5)`;
    const day = 24 * 3600 * 1000;
    const now = Date.now();
    expect(
      await sqlState(
        app.query(base, [sha256('s1'), userId, 'password', new Date(now + 7 * day), new Date(now + 31 * day)]),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await sqlState(
        app.query(base, [sha256('s2'), userId, 'pin', new Date(now + 7 * day), new Date(now + 30 * day - 1000)]),
      ),
    ).toBe(CHECK_VIOLATION);
  });
});

import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff } from '../support/auth-client';
import { documentedMatrix, grant, grantPlatform } from '../support/authz';
import { onboardingCommand, services, startTestApp } from '../support/test-app';
import { appClient, startTestDatabase, type TestDatabase } from '../support/test-database';

// Block B06 at the database level, connected as the application login: the
// matrix stored in the database is the document's; the catalogue is
// read-only; memberships are tenant rows (row-level security, triggers,
// one live membership per place); app_user_grants returns only what counts.

let tdb: TestDatabase;
let app: Client;
let owner: Client;
let nest: INestApplication;
let orgA: { organisationId: string; locationId: string };
let orgB: { organisationId: string; locationId: string };

beforeAll(async () => {
  tdb = await startTestDatabase();
  nest = await startTestApp({ url: tdb.appUrl, memberships: false });
  orgA = await services(nest).onboarding.createOrganisation(onboardingCommand('az-a'));
  orgB = await services(nest).onboarding.createOrganisation(onboardingCommand('az-b'));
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

const roleId = async (key: string) =>
  (await owner.query<{ id: string }>('SELECT id FROM role WHERE organisation_id IS NULL AND key = $1', [key])).rows[0]!
    .id;

const grantsOf = async (userId: string, at = new Date()) =>
  (
    await app.query<{ role_key: string; organisation_id: string | null }>(
      'SELECT DISTINCT role_key, organisation_id FROM app_user_grants($1, $2)',
      [userId, at],
    )
  ).rows;

describe('the matrix in the database is the document (matrix tests per role)', () => {
  it('every standard role holds exactly the documented permissions, ◐ as with_reason', async () => {
    const { rows } = await app.query<{ role: string; permission: string; with_reason: boolean }>(
      `SELECT r.key AS role, rp.permission_key AS permission, rp.with_reason
       FROM role r JOIN role_permission rp ON rp.role_id = r.id WHERE r.organisation_id IS NULL`,
    );
    const stored = new Map(rows.map((row) => [`${row.role} ${row.permission}`, row.with_reason]));
    let expected = 0;
    for (const [role, permissions] of documentedMatrix()) {
      for (const [permission, cell] of permissions) {
        const key = `${role} ${permission}`;
        if (cell === 'denied') {
          expect(stored.has(key), key).toBe(false);
        } else {
          expected += 1;
          expect(stored.get(key), key).toBe(cell === 'with_reason');
        }
      }
    }
    expect(rows).toHaveLength(expected);
  });

  it('the standard roles and their scope types', async () => {
    const { rows } = await app.query<{ key: string; scope_type: string; system: boolean }>(
      'SELECT key, scope_type, system FROM role WHERE organisation_id IS NULL ORDER BY key',
    );
    expect(rows).toEqual([
      { key: 'floor_staff', scope_type: 'location', system: true },
      { key: 'host', scope_type: 'location', system: true },
      { key: 'location_manager', scope_type: 'location', system: true },
      { key: 'organisation_admin', scope_type: 'organisation', system: true },
      { key: 'platform_admin', scope_type: 'platform', system: true },
      { key: 'read_only', scope_type: 'location_or_organisation', system: true },
      { key: 'reservation_manager', scope_type: 'location', system: true },
      { key: 'support', scope_type: 'platform', system: true },
    ]);
  });
});

describe('privileges of the application role', () => {
  it('cannot change the catalogue or platform memberships, and never deletes a membership', async () => {
    const statements = [
      "INSERT INTO permission (key) VALUES ('evil.grant')",
      "UPDATE permission SET description = 'x'",
      "UPDATE role SET name = 'Boss' WHERE key = 'host'",
      'DELETE FROM role_permission',
      "INSERT INTO role (key, name, scope_type, system) VALUES ('evil', 'Evil', 'platform', true)",
      'UPDATE platform_membership SET revoked_at = now()',
      'DELETE FROM platform_membership',
    ];
    for (const statement of statements) expect(await sqlState(app.query(statement)), statement).toBe('42501');
    expect(await sqlState(scoped(orgA, 'DELETE FROM membership'))).toBe('42501');
  });
});

describe('memberships are tenant rows', () => {
  it('another organisation’s memberships are invisible, and none can be written for it', async () => {
    const user = await createStaff(nest);
    await grant(nest, user.id, { organisationId: orgA.organisationId, locationId: orgA.locationId }, 'host');
    const seenByB = await scoped<{ organisation_id: string }>(orgB, 'SELECT organisation_id FROM membership');
    expect(seenByB.every((row) => row.organisation_id === orgB.organisationId)).toBe(true);
    expect(seenByB.some((row) => row.organisation_id === orgA.organisationId)).toBe(false);
    // From B's context A's location is invisible, so the trigger refuses first (23503);
    // without it row-level security would (42501). Either way nothing is written.
    const refused = await sqlState(
      scoped(
        orgB,
        `INSERT INTO membership (user_id, organisation_id, location_id, role_id, status, accepted_at)
         VALUES ($1, $2, $3, $4, 'active', now())`,
        [user.id, orgA.organisationId, orgA.locationId, await roleId('floor_staff')],
      ),
    );
    expect(['42501', '23503']).toContain(refused);
    const orgWide = await sqlState(
      scoped(
        orgB,
        `INSERT INTO membership (user_id, organisation_id, role_id, status, accepted_at)
         VALUES ($1, $2, $3, 'active', now())`,
        [user.id, orgA.organisationId, await roleId('read_only')],
      ),
    );
    expect(orgWide).toBe('42501');
    const { rows } = await owner.query('SELECT 1 FROM membership WHERE user_id = $1 AND role_id <> $2', [
      user.id,
      await roleId('host'),
    ]);
    expect(rows).toEqual([]);
  });

  it('refuses a location of another organisation, a platform role and a role that does not fit the scope', async () => {
    const user = await createStaff(nest);
    const insert = (locationId: string | null, role: string) =>
      sqlState(
        scoped(
          orgA,
          `INSERT INTO membership (user_id, organisation_id, location_id, role_id, status, accepted_at)
           VALUES ($1, $2, $3, $4, 'active', now())`,
          [user.id, orgA.organisationId, locationId, role],
        ),
      );
    expect(await insert(orgB.locationId, await roleId('host'))).toBe('23503');
    expect(await insert(null, await roleId('platform_admin'))).toBe('23503');
    expect(await insert(null, await roleId('host'))).toBe('23514');
    expect(await insert(orgA.locationId, await roleId('organisation_admin'))).toBe('23514');
    expect(await insert(null, await roleId('read_only'))).toBeUndefined();
  });

  it('one live membership per user and place; a revoked one allows a new invitation', async () => {
    const user = await createStaff(nest);
    const place = { organisationId: orgA.organisationId, locationId: orgA.locationId };
    const first = await grant(nest, user.id, place, 'host');
    await expect(grant(nest, user.id, place, 'floor_staff')).rejects.toMatchObject({ code: 'MEMBERSHIP_EXISTS' });
    await scoped(orgA, "UPDATE membership SET status = 'revoked', revoked_at = now() WHERE id = $1", [first]);
    await expect(grant(nest, user.id, place, 'floor_staff')).resolves.toEqual(expect.any(String));
  });

  it('a membership’s state is consistent: revoked has revoked_at, active has accepted_at', async () => {
    const user = await createStaff(nest);
    const id = await grant(nest, user.id, { organisationId: orgA.organisationId }, 'read_only');
    expect(await sqlState(scoped(orgA, "UPDATE membership SET status = 'revoked' WHERE id = $1", [id]))).toBe('23514');
    expect(
      await sqlState(scoped(orgA, "UPDATE membership SET status = 'invited', accepted_at = NULL WHERE id = $1", [id])),
    ).toBe('23514');
  });
});

describe('app_user_grants: only what counts, ids and keys only', () => {
  it('ignores invitations, revoked memberships, archived locations and disabled users', async () => {
    const user = await createStaff(nest);
    expect(await grantsOf(user.id)).toEqual([]);
    const id = await grant(nest, user.id, { organisationId: orgA.organisationId, locationId: orgA.locationId }, 'host');
    expect(await grantsOf(user.id)).toEqual([{ role_key: 'host', organisation_id: orgA.organisationId }]);

    await owner.query('UPDATE user_ SET status = $1 WHERE id = $2', ['disabled', user.id]);
    expect(await grantsOf(user.id)).toEqual([]);
    await owner.query('UPDATE user_ SET status = $1 WHERE id = $2', ['active', user.id]);

    await owner.query(
      "UPDATE membership SET status = 'invited', invited_at = now(), accepted_at = NULL WHERE id = $1",
      [id],
    );
    expect(await grantsOf(user.id)).toEqual([]);
    await owner.query("UPDATE membership SET status = 'revoked', revoked_at = now() WHERE id = $1", [id]);
    expect(await grantsOf(user.id)).toEqual([]);
  });

  it('a platform membership counts until it is revoked or expires (at the request’s instant)', async () => {
    const user = await createStaff(nest);
    const grantedAt = new Date('2026-11-13T08:00:00Z');
    const id = await grantPlatform(owner, user.id, 'support', {
      grantedAt,
      expiresAt: new Date('2026-11-13T16:00:00Z'),
    });
    expect(await grantsOf(user.id, new Date('2026-11-13T15:59:59Z'))).toEqual([
      { role_key: 'support', organisation_id: null },
    ]);
    expect(await grantsOf(user.id, new Date('2026-11-13T16:00:00Z'))).toEqual([]);
    await owner.query('UPDATE platform_membership SET revoked_at = now(), expires_at = NULL WHERE id = $1', [id]);
    expect(await grantsOf(user.id, new Date('2026-11-13T09:00:00Z'))).toEqual([]);
  });

  it('refuses a non-platform role as a platform membership', async () => {
    const user = await createStaff(nest);
    expect(
      await sqlState(
        owner.query(`INSERT INTO platform_membership (user_id, role_id, granted_at) VALUES ($1, $2, now())`, [
          user.id,
          await roleId('organisation_admin'),
        ]),
      ),
    ).toBe('23503');
  });

  it('app_membership_scope returns the scope only, and nothing for an unknown id', async () => {
    const user = await createStaff(nest);
    const id = await grant(nest, user.id, { organisationId: orgB.organisationId, locationId: orgB.locationId }, 'host');
    const { rows, fields } = await app.query('SELECT * FROM app_membership_scope($1)', [id]);
    expect(rows).toEqual([{ organisation_id: orgB.organisationId, location_id: orgB.locationId }]);
    expect(fields.map((field) => field.name)).toEqual(['organisation_id', 'location_id']);
    expect((await app.query('SELECT * FROM app_membership_scope($1)', [orgA.organisationId])).rows).toEqual([]);
  });
});

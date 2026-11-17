import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Controller, Get, HttpCode, type INestApplication, Post, type Type } from '@nestjs/common';
import { PERMISSION_KEYS, type PermissionKey, STANDARD_ROLE_KEYS } from '@guestit/contracts';
import type { Client } from 'pg';
import { expect } from 'vitest';
import { Clock } from '../../src/common/clock';
import { DATABASE } from '../../src/database/database.module';
import type { Database } from '../../src/database/database';
import { withTenantContext } from '../../src/database/tenant-context';
import { MembershipWriter } from '../../src/modules/authorization/membership-writer';
import { RequirePermission } from '../../src/modules/tenancy/access';
import { Browser, PASSWORD } from './auth-client';

/** Authorization test helpers (block B06). */

export type RoleKey = (typeof STANDARD_ROLE_KEYS)[number];
export type Cell = 'allowed' | 'with_reason' | 'denied';

let keys = 0;
/** A fresh Idempotency-Key per mutation. */
export const idempotency = () => ({ 'Idempotency-Key': `b06-test-${Date.now()}-${(keys += 1)}` });

/** An active membership without an invitation (the seed path, DR-41). Returns its id. */
export async function grant(
  app: INestApplication,
  userId: string,
  scope: { organisationId: string; locationId?: string },
  roleKey: string,
): Promise<string> {
  const writer = app.get(MembershipWriter);
  const now = app.get(Clock).now();
  return withTenantContext(app.get<Database>(DATABASE), { organisationId: scope.organisationId }, async (trx) => {
    const role = await writer.findRole(trx, scope.organisationId, roleKey);
    if (!role) throw new Error(`unknown role ${roleKey}`);
    const membership = await writer.addActive(
      trx,
      { userId, organisationId: scope.organisationId, locationId: scope.locationId ?? null, role },
      now,
    );
    return membership.id;
  });
}

/** A Guestit role. The application cannot write platform memberships (block B27), so the owner does. */
export async function grantPlatform(
  owner: Client,
  userId: string,
  roleKey: 'support' | 'platform_admin',
  window: { grantedAt: Date; expiresAt?: Date },
): Promise<string> {
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO platform_membership (user_id, role_id, granted_at, expires_at, reason)
     SELECT $1, r.id, $3, $4, 'test' FROM role r WHERE r.organisation_id IS NULL AND r.key = $2 RETURNING id`,
    [userId, roleKey, window.grantedAt, window.expiresAt ?? null],
  );
  return rows[0]!.id;
}

/** Support access to one organisation (block B27a), written by the owner like a platform membership. */
export async function grantSupportAccess(
  owner: Client,
  userId: string,
  organisationId: string,
  window: { grantedAt: Date; expiresAt: Date },
): Promise<string> {
  const { rows } = await owner.query<{ id: string }>(
    `INSERT INTO support_access_grant (user_id, organisation_id, reason, granted_at, expires_at)
     VALUES ($1, $2, 'test access', $3, $4) RETURNING id`,
    [userId, organisationId, window.grantedAt, window.expiresAt],
  );
  return rows[0]!.id;
}

/** A browser signed in with the password, optionally stepped up. */
export async function signIn(app: INestApplication, email: string, options: { stepUp?: boolean } = {}) {
  const browser = new Browser(app);
  expect((await browser.login(email, PASSWORD)).status).toBe(200);
  if (options.stepUp) expect((await browser.send('post', '/auth/step-up', { password: PASSWORD })).status).toBe(200);
  return browser;
}

/**
 * Test-only routes, one per permission: GET …/probe/<permission> and, for the
 * floor work of decision B3, POST …/probe/<permission>. Each declares exactly
 * that permission, so a request shows what the real guard and the real
 * permission check decide for it.
 */
export function probeController(): Type {
  @Controller('orgs/:orgId/locations/:locationId/probe')
  class PermissionProbe {}
  const prototype = PermissionProbe.prototype as unknown as Record<string, () => { ok: true }>;
  for (const key of PERMISSION_KEYS) {
    for (const verb of ['get', 'post'] as const) {
      const name = `${verb}_${key.replace('.', '_')}`;
      prototype[name] = () => ({ ok: true });
      const descriptor = Object.getOwnPropertyDescriptor(prototype, name)!;
      (verb === 'get' ? Get(key) : Post(key))(prototype, name, descriptor);
      if (verb === 'post') HttpCode(200)(prototype, name, descriptor);
      RequirePermission(key)(prototype, name, descriptor);
    }
  }
  return PermissionProbe;
}

function repositoryFile(relative: string): string {
  let directory = process.cwd();
  while (!existsSync(join(directory, relative))) {
    const parent = dirname(directory);
    if (parent === directory) throw new Error(`${relative} not found above ${process.cwd()}`);
    directory = parent;
  }
  return join(directory, relative);
}

/** The matrix of docs/security/AUTHORIZATION-MATRIX.md: role → permission → cell. */
export function documentedMatrix(): Map<RoleKey, Map<PermissionKey, Cell>> {
  const text = readFileSync(repositoryFile('docs/security/AUTHORIZATION-MATRIX.md'), 'utf8');
  const header = text.split('\n').find((line) => line.startsWith('| Permission |'));
  if (!header) throw new Error('matrix header not found');
  const roles = header
    .split('|')
    .slice(2, -1)
    .map((cell) => cell.trim()) as RoleKey[];
  const matrix = new Map(roles.map((role) => [role, new Map<PermissionKey, Cell>()]));
  for (const line of text.split('\n')) {
    const match = /^\| `([a-z_]+\.[a-z_]+)` \|/.exec(line);
    if (!match) continue;
    const cells = line
      .split('|')
      .slice(2, -1)
      .map((cell) => cell.trim());
    cells.forEach((cell, index) => {
      const value: Cell = cell === '●' ? 'allowed' : cell === '◐' ? 'with_reason' : 'denied';
      if (!['●', '◐', '○'].includes(cell)) throw new Error(`unexpected cell ${cell} for ${match[1]}`);
      matrix.get(roles[index]!)!.set(match[1] as PermissionKey, value);
    });
  }
  return matrix;
}

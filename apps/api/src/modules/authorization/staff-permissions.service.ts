import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  FLOOR_STAFF_NEVER,
  OVERRIDABLE_PERMISSIONS,
  PermissionKey,
  type StaffActiveRequest,
  type StaffList,
  type StaffMember,
  type StaffPermissionsRequest,
  type StaffPinRequest,
  type StaffPinResult,
  type StaffRole,
  type StaffRoleRequest,
} from '@guestit/contracts';
import { randomInt } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import type { DB } from '../../database/db.generated';
import { withTenantContext } from '../../database/tenant-context';
import { AuditWriter } from '../audit/audit-writer';
import { SecretHasher } from '../identity/secrets';
import { SessionService } from '../identity/session.service';
import { requireDatabase } from '../identity/database-access';
import type { Permission } from '../tenancy/access';
import type { RequestContext } from '../tenancy/request-context';
import { AuthorizationErrors } from './errors';
import { GrantReader, permissionsAt } from './grants';
import { MembershipWriter } from './membership-writer';

const OVERRIDABLE = new Set<Permission>(OVERRIDABLE_PERMISSIONS);

interface MemberRow {
  id: string;
  user_id: string;
  location_id: string | null;
  status: string;
  version: number;
  role_id: string;
  role_key: string;
  role_name: string;
  role_system: boolean;
  name: string;
  email: string;
  has_pin: boolean;
}

/** Floor Staff (the standard role) are never granted change or cancel (decision B3; DR-133). */
const floorStaffNever = (row: Pick<MemberRow, 'role_key' | 'role_system'>, permission: Permission) =>
  row.role_key === 'floor_staff' && row.role_system && FLOOR_STAFF_NEVER.includes(permission);

/**
 * Permissions per staff member (FEAT-015; register DR-133, DR-152). The access
 * guard has checked user.manage at the location and the step-up for changes.
 * Here, read again after the organisation lock (as revoke does, DR-80):
 * - only a location membership of this location is changed; head office is
 *   shown read only;
 * - never one's own membership (no one raises their own permissions);
 * - the ceiling (DR-46): the person's role, the new role and every permission
 *   that changes must be held by the caller at this location;
 * - never overridable: see OVERRIDABLE_PERMISSIONS and Floor Staff change and
 *   cancel; the database refuses them as well.
 * Every changed permission writes its own audit entry (AC-5); a role change
 * writes `auth.role_changed`. Permissions are read on every request (DR-45), so
 * a change applies to the person's next request.
 */
@Injectable()
export class StaffPermissionsService {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(GrantReader) private readonly grants: GrantReader,
    @Inject(MembershipWriter) private readonly writer: MembershipWriter,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(SecretHasher) private readonly hasher: SecretHasher,
  ) {}

  private get db(): Database {
    return requireDatabase(this.database);
  }

  async list(ctx: RequestContext): Promise<StaffList> {
    const { organisationId } = ctx.scope;
    const locationId = locationOf(ctx);
    const held = permissionsAt(await this.grants.grants(ctx.userId), ctx.scope);
    return withTenantContext(this.db, { organisationId }, async (trx) => {
      await this.checkLocation(trx, organisationId, locationId);
      const rows = await this.members(trx, organisationId, locationId);
      const members = await this.build(trx, ctx.userId, held, rows);
      return {
        items: members,
        roles: await this.assignableRoles(trx, organisationId, held),
        grantable: OVERRIDABLE_PERMISSIONS.filter((key) => held.has(key)),
      };
    });
  }

  setPermissions(ctx: RequestContext, membershipId: string, body: StaffPermissionsRequest): Promise<StaffMember> {
    return this.change(ctx, membershipId, body.version, async (trx, row, held, now) => {
      const defaults = await this.rolePermissions(trx, row.role_id);
      const before = await this.overrides(trx, row.id);
      const wanted = new Map<Permission, boolean>();
      for (const [index, item] of body.overrides.entries()) {
        if (!OVERRIDABLE.has(item.permission) || (item.granted && floorStaffNever(row, item.permission))) {
          throw ApiError.validation([{ field: `overrides.${index}.permission`, code: 'not_overridable' }]);
        }
        // The same value as the role is no override: "follows the role".
        if (item.granted !== defaults.has(item.permission)) wanted.set(item.permission, item.granted);
      }
      const changed = [...new Set<Permission>([...before.keys(), ...wanted.keys()])].filter(
        (key) => before.get(key) !== wanted.get(key),
      );
      for (const key of changed) {
        if (!held.has(key)) throw permissionNotGrantable();
      }
      if (changed.length === 0) return;
      const gone = changed.filter((key) => !wanted.has(key));
      if (gone.length > 0) {
        await trx
          .deleteFrom('staff_permission_override')
          .where('membership_id', '=', row.id)
          .where('permission_key', 'in', gone)
          .execute();
      }
      const set = changed.filter((key) => wanted.has(key));
      if (set.length > 0) {
        await trx
          .insertInto('staff_permission_override')
          .values(
            set.map((key) => ({
              organisation_id: ctx.scope.organisationId,
              membership_id: row.id,
              permission_key: key,
              granted: wanted.get(key)!,
              updated_by: ctx.userId,
              updated_at: now,
            })),
          )
          .onConflict((oc) =>
            oc.columns(['membership_id', 'permission_key']).doUpdateSet((eb) => ({
              granted: eb.ref('excluded.granted'),
              updated_by: eb.ref('excluded.updated_by'),
              updated_at: eb.ref('excluded.updated_at'),
            })),
          )
          .execute();
      }
      for (const key of changed) {
        await this.auditPermission(trx, ctx, row, key, before.get(key), wanted.get(key), defaults.has(key), now);
      }
    });
  }

  setRole(ctx: RequestContext, membershipId: string, body: StaffRoleRequest): Promise<StaffMember> {
    return this.change(ctx, membershipId, body.version, async (trx, row, held, now) => {
      const role = await this.writer.findRole(trx, ctx.scope.organisationId, body.roleKey);
      if (!role) throw AuthorizationErrors.unknownRole();
      if (!this.writer.fits(role, row.location_id)) throw AuthorizationErrors.roleScope();
      if (!role.permissions.every((key) => held.has(key))) throw AuthorizationErrors.roleNotGrantable();
      if (role.id === row.role_id) return;
      const next = { role_key: role.key, role_system: !(await this.isCustom(trx, role.id)) };
      // An override the new role does not allow ends with the change (Floor Staff change and cancel).
      const before = await this.overrides(trx, row.id);
      const dropped = [...before].filter(([key, granted]) => granted && floorStaffNever(next, key)).map(([key]) => key);
      if (dropped.length > 0) {
        await trx
          .deleteFrom('staff_permission_override')
          .where('membership_id', '=', row.id)
          .where('permission_key', 'in', dropped)
          .execute();
      }
      await trx.updateTable('membership').set({ role_id: role.id }).where('id', '=', row.id).execute();
      const defaults = new Set<Permission>(role.permissions);
      const redundant = [...before]
        .filter(([key, granted]) => !dropped.includes(key) && granted === defaults.has(key))
        .map(([key]) => key);
      await this.audit.tenant(
        trx,
        {
          organisationId: ctx.scope.organisationId,
          locationId: row.location_id,
          action: 'auth.role_changed',
          actorType: 'staff',
          actorId: ctx.userId,
          entityType: 'membership',
          entityId: row.id,
          before: { role: row.role_key },
          after: { role: role.key, redundant, dropped },
        },
        now,
      );
      for (const key of dropped) {
        await this.auditPermission(trx, ctx, row, key, true, undefined, defaults.has(key), now);
      }
    });
  }

  /**
   * FEAT-024 P11 (prototype `staffToggle`; DR-161 ah): access at the location
   * off (suspended: grants nothing, the person's sessions in the organisation
   * end) or on again. An invitation that was not accepted yet has no access
   * to switch. Audited auth.membership_suspended / auth.membership_resumed.
   */
  setActive(ctx: RequestContext, membershipId: string, body: StaffActiveRequest): Promise<StaffMember> {
    return this.change(ctx, membershipId, body.version, async (trx, row, _held, now) => {
      if (row.status === 'invited') {
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'validation',
          'STAFF_INVITED',
          'This person has not accepted the invitation yet.',
          [{ field: 'active', code: 'invited' }],
        );
      }
      const wanted = body.active ? 'active' : 'suspended';
      if (row.status === wanted) return;
      await trx
        .updateTable('membership')
        .set((eb) => ({
          status: wanted,
          suspended_at: body.active ? null : now,
          suspended_by: body.active ? null : ctx.userId,
          version: eb('version', '+', 1),
        }))
        .where('id', '=', row.id)
        .execute();
      const sessionsEnded = body.active
        ? 0
        : await this.sessions.revokeForOrganisation(
            trx,
            row.user_id,
            ctx.scope.organisationId,
            'membership_revoked',
            now,
          );
      await this.audit.tenant(
        trx,
        {
          organisationId: ctx.scope.organisationId,
          locationId: row.location_id,
          action: body.active ? 'auth.membership_resumed' : 'auth.membership_suspended',
          actorType: 'staff',
          actorId: ctx.userId,
          entityType: 'membership',
          entityId: row.id,
          before: { status: row.status },
          after: { status: wanted, sessionsEnded },
        },
        now,
      );
    });
  }

  /**
   * FEAT-024 P11 (prototype "Resend PIN"; DR-161 c): a new random six-digit
   * PIN for an active staff member, answered once; only the Argon2id hash is
   * stored and earlier PIN failures are cleared. The PIN belongs to the
   * person's account, so it is refused (409 PIN_SHARED) when the person also
   * works for another organisation. Audited auth.pin_reset, without the PIN.
   */
  async newPin(ctx: RequestContext, membershipId: string, body: StaffPinRequest): Promise<StaffPinResult> {
    const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const pinHash = await this.hasher.hash(pin);
    const member = await this.change(ctx, membershipId, body.version, async (trx, row, _held, now) => {
      if (row.status !== 'active') {
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'validation',
          'STAFF_NOT_ACTIVE',
          'Only a staff member with active access gets a PIN.',
          [{ field: 'pin', code: row.status }],
        );
      }
      // Read through app_user_grants: the person's memberships in other organisations are not visible here.
      const elsewhere = (await this.grants.grants(row.user_id)).filter(
        (g) => g.organisationId !== null && g.organisationId !== ctx.scope.organisationId,
      ).length;
      if (elsewhere > 0) {
        throw ApiError.conflict('PIN_SHARED', 'This person also works elsewhere; they set their own PIN.');
      }
      await trx
        .insertInto('staff_pin')
        .values({ user_id: row.user_id, pin_hash: pinHash, set_at: now })
        .onConflict((oc) => oc.column('user_id').doUpdateSet({ pin_hash: pinHash, set_at: now }))
        .execute();
      await trx
        .updateTable('pin_failure')
        .set({ failures: 0, disabled_until_password_at: null })
        .where('user_id', '=', row.user_id)
        .execute();
      await trx
        .updateTable('membership')
        .set((eb) => ({ version: eb('version', '+', 1) }))
        .where('id', '=', row.id)
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId: ctx.scope.organisationId,
          locationId: row.location_id,
          action: 'auth.pin_reset',
          actorType: 'staff',
          actorId: ctx.userId,
          entityType: 'membership',
          entityId: row.id,
          after: { userId: row.user_id },
        },
        now,
      );
    });
    return { pin, member };
  }

  // --------------------------------------------------------------- helpers

  /**
   * One change to a membership: the organisation lock (membership changes run
   * one at a time), the caller's grants read after it, the checks, the change,
   * the version and the member as it is now.
   */
  private change(
    ctx: RequestContext,
    membershipId: string,
    version: number,
    apply: (trx: Transaction<DB>, row: MemberRow, held: Set<Permission>, now: Date) => Promise<void>,
  ): Promise<StaffMember> {
    const { organisationId } = ctx.scope;
    const locationId = locationOf(ctx);
    const now = this.clock.now();
    return withTenantContext(this.db, { organisationId }, async (trx) => {
      await sql`SELECT id FROM organisation WHERE id = ${organisationId} FOR UPDATE`.execute(trx);
      const held = permissionsAt(await this.grants.grants(ctx.userId), ctx.scope);
      if (!held.has('user.manage')) throw ApiError.notFound();
      const [row] = await this.members(trx, organisationId, locationId, membershipId);
      // Head office and other locations are not changed here: not found at this location.
      if (!row || row.location_id !== locationId) throw ApiError.notFound();
      if (row.user_id === ctx.userId) throw ownPermissions();
      const defaults = await this.rolePermissions(trx, row.role_id);
      if (![...defaults].every((key) => held.has(key))) throw AuthorizationErrors.roleNotGrantable();
      if (row.version !== version) {
        throw ApiError.conflict(
          'STALE_VERSION',
          'This staff member was changed by someone else; reload and try again.',
        );
      }
      const before = JSON.stringify(await this.overrides(trx, row.id).then((m) => [...m]));
      const roleBefore = row.role_id;
      await apply(trx, row, held, now);
      const [after] = await this.members(trx, organisationId, locationId, membershipId);
      const overridesAfter = JSON.stringify(await this.overrides(trx, row.id).then((m) => [...m]));
      if (after!.role_id !== roleBefore || overridesAfter !== before) {
        await trx
          .updateTable('membership')
          .set((eb) => ({ version: eb('version', '+', 1) }))
          .where('id', '=', row.id)
          .execute();
      }
      const [fresh] = await this.members(trx, organisationId, locationId, membershipId);
      const [member] = await this.build(trx, ctx.userId, held, [fresh!]);
      return member!;
    });
  }

  private async checkLocation(trx: Transaction<DB>, organisationId: string, locationId: string): Promise<void> {
    const row = await trx
      .selectFrom('location')
      .select('id')
      .where('id', '=', locationId)
      .where('organisation_id', '=', organisationId)
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
  }

  /** Live memberships at the location and of head office (organisation-wide), newest role first by name. */
  private members(
    trx: Transaction<DB>,
    organisationId: string,
    locationId: string,
    membershipId?: string,
  ): Promise<MemberRow[]> {
    let query = trx
      .selectFrom('membership as m')
      .innerJoin('role as r', 'r.id', 'm.role_id')
      .innerJoin('user_ as u', 'u.id', 'm.user_id')
      .select([
        'm.id',
        'm.user_id',
        'm.location_id',
        'm.status',
        'm.version',
        'm.role_id',
        'r.key as role_key',
        'r.name as role_name',
        'r.system as role_system',
        'u.name',
        sql<string>`u.email::text`.as('email'),
        sql<boolean>`EXISTS (SELECT 1 FROM staff_pin p WHERE p.user_id = m.user_id)`.as('has_pin'),
      ])
      .where('m.organisation_id', '=', organisationId)
      .where('m.status', 'in', ['active', 'invited', 'suspended'])
      .where((eb) => eb.or([eb('m.location_id', '=', locationId), eb('m.location_id', 'is', null)]))
      .orderBy(sql`m.location_id IS NULL`, 'desc')
      .orderBy('u.name')
      .orderBy('m.id');
    if (membershipId) query = query.where('m.id', '=', membershipId);
    return query.execute() as Promise<MemberRow[]>;
  }

  private async build(
    trx: Transaction<DB>,
    callerId: string,
    held: ReadonlySet<Permission>,
    rows: MemberRow[],
  ): Promise<StaffMember[]> {
    if (rows.length === 0) return [];
    const roleRows = await trx
      .selectFrom('role_permission')
      .select(['role_id', 'permission_key'])
      .where(
        'role_id',
        'in',
        rows.map((r) => r.role_id),
      )
      .execute();
    const overrideRows = await trx
      .selectFrom('staff_permission_override')
      .select(['membership_id', 'permission_key', 'granted'])
      .where(
        'membership_id',
        'in',
        rows.map((r) => r.id),
      )
      .execute();
    return rows.map((row) => {
      const defaults = new Set<Permission>(
        roleRows.filter((r) => r.role_id === row.role_id).flatMap((r) => known(r.permission_key)),
      );
      const own = overrideRows
        .filter((o) => o.membership_id === row.id)
        .flatMap((o) => known(o.permission_key).map((permission) => ({ permission, granted: o.granted })));
      const effective = new Set(defaults);
      for (const o of own) {
        if (o.granted && !floorStaffNever(row, o.permission)) effective.add(o.permission);
        if (!o.granted) effective.delete(o.permission);
      }
      const overrides = own.map((o) => ({ ...o, redundant: o.granted === defaults.has(o.permission) }));
      return {
        membershipId: row.id,
        userId: row.user_id,
        name: row.name,
        email: row.email,
        status: row.status as StaffMember['status'],
        hasPin: row.has_pin,
        scope: row.location_id === null ? 'organisation' : 'location',
        role: { key: row.role_key, name: row.role_name },
        roleDefaults: [...defaults],
        permissions: [...effective],
        overrides,
        different: overrides.filter((o) => !o.redundant).length,
        editable: row.location_id !== null && row.user_id !== callerId && [...defaults].every((key) => held.has(key)),
        version: row.version,
      };
    });
  }

  /** Location roles of the organisation (standard and its own) whose permissions the caller holds. */
  private async assignableRoles(
    trx: Transaction<DB>,
    organisationId: string,
    held: ReadonlySet<Permission>,
  ): Promise<StaffRole[]> {
    const roles = await trx
      .selectFrom('role')
      .select(['id', 'key', 'name'])
      .where('scope_type', 'in', ['location', 'location_or_organisation'])
      .where((eb) => eb.or([eb('organisation_id', 'is', null), eb('organisation_id', '=', organisationId)]))
      .orderBy('name')
      .execute();
    if (roles.length === 0) return [];
    const rows = await trx
      .selectFrom('role_permission')
      .select(['role_id', 'permission_key'])
      .where(
        'role_id',
        'in',
        roles.map((r) => r.id),
      )
      .execute();
    return roles
      .map((role) => ({
        key: role.key,
        name: role.name,
        permissions: rows.filter((r) => r.role_id === role.id).flatMap((r) => known(r.permission_key)),
      }))
      .filter((role) => role.permissions.every((key) => held.has(key)));
  }

  private async rolePermissions(trx: Transaction<DB>, roleId: string): Promise<Set<Permission>> {
    const rows = await trx
      .selectFrom('role_permission')
      .select('permission_key')
      .where('role_id', '=', roleId)
      .execute();
    return new Set(rows.flatMap((r) => known(r.permission_key)));
  }

  private async overrides(trx: Transaction<DB>, membershipId: string): Promise<Map<Permission, boolean>> {
    const rows = await trx
      .selectFrom('staff_permission_override')
      .select(['permission_key', 'granted'])
      .where('membership_id', '=', membershipId)
      .orderBy('permission_key')
      .execute();
    return new Map(rows.flatMap((r) => known(r.permission_key).map((key) => [key, r.granted] as const)));
  }

  private async isCustom(trx: Transaction<DB>, roleId: string): Promise<boolean> {
    const row = await trx.selectFrom('role').select('system').where('id', '=', roleId).executeTakeFirstOrThrow();
    return !row.system;
  }

  /**
   * One audit entry per changed permission (FEAT-015 item 6): `before` and
   * `after` give the override (true = granted, false = removed, null = follows
   * the role) and what the person then holds.
   */
  private async auditPermission(
    trx: Transaction<DB>,
    ctx: RequestContext,
    row: MemberRow,
    permission: Permission,
    before: boolean | undefined,
    after: boolean | undefined,
    roleHas: boolean,
    now: Date,
  ): Promise<void> {
    await this.audit.tenant(
      trx,
      {
        organisationId: ctx.scope.organisationId,
        locationId: row.location_id,
        action: 'auth.permission_changed',
        actorType: 'staff',
        actorId: ctx.userId,
        entityType: 'membership',
        entityId: row.id,
        before: { permission, override: before ?? null, holds: before ?? roleHas },
        after: { permission, override: after ?? null, holds: after ?? roleHas },
      },
      now,
    );
  }
}

const known = (key: string): Permission[] => {
  const parsed = PermissionKey.safeParse(key);
  return parsed.success ? [parsed.data] : [];
};

function locationOf(ctx: RequestContext): string {
  if (!ctx.scope.locationId) throw new Error('route without :locationId');
  return ctx.scope.locationId;
}

function permissionNotGrantable(): ApiError {
  return new ApiError(
    HttpStatus.FORBIDDEN,
    'auth',
    'PERMISSION_NOT_GRANTABLE',
    'You can only grant or remove a permission you hold yourself.',
  );
}

function ownPermissions(): ApiError {
  return new ApiError(
    HttpStatus.FORBIDDEN,
    'auth',
    'OWN_PERMISSIONS',
    'You cannot change your own role or permissions.',
  );
}

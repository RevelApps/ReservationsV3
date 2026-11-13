import { Inject, Injectable } from '@nestjs/common';
import type { DeviceStaffList, TrustDeviceRequest, TrustedDevice } from '@guestit/contracts';
import { sql } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import { applyTenantContext, withTenantContext } from '../../database/tenant-context';
import { AuditWriter } from '../audit/audit-writer';
import { MembershipLookup } from '../authorization/membership-lookup';
import { type DevicePrincipal, PermissionChecker } from '../tenancy/access';
import type { AuthContext } from '../tenancy/request-context';
import { AUTH_LIMITS } from './auth-limits';
import type { ClientMeta } from './cookies';
import { requireDatabase } from './database-access';
import { AuthErrors } from './errors';
import { RateLimiter } from './rate-limiter';
import { newToken, SecretHasher, sha256 } from './secrets';
import { type IssuedSession, SessionService } from './session.service';

type PinOutcome = { kind: 'invalid' } | { kind: 'disabled' } | { kind: 'ok'; session: IssuedSession };

/**
 * Trusted devices and PIN switching (block B05, AUTH-010; decisions B1, B15;
 * register DR-18). Trusting needs device.trust for the location and a step-up;
 * a PIN works only on a trusted device of a location where the person has a
 * membership (MembershipLookup — fails closed until block B06, DR-39); 5 wrong
 * PINs disable PIN switching for that person on that device until a password
 * sign-in.
 */
@Injectable()
export class DeviceService {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(SecretHasher) private readonly hasher: SecretHasher,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(PermissionChecker) private readonly permissions: PermissionChecker,
    @Inject(MembershipLookup) private readonly memberships: MembershipLookup,
  ) {}

  private get db(): Database {
    return requireDatabase(this.database);
  }

  async trust(auth: AuthContext, request: TrustDeviceRequest): Promise<{ device: TrustedDevice; token: string }> {
    const scope = { organisationId: request.organisationId, locationId: request.locationId };
    await this.authorize(auth.userId, scope);
    const now = this.clock.now();
    const token = newToken();
    const device = await withTenantContext(this.db, scope, async (trx) => {
      const location = await trx
        .selectFrom('location')
        .select('id')
        .where('id', '=', scope.locationId)
        .where('organisation_id', '=', scope.organisationId)
        .where('archived_at', 'is', null)
        .executeTakeFirst();
      if (!location) return null;
      const row = await trx
        .insertInto('trusted_device')
        .values({
          organisation_id: scope.organisationId,
          location_id: scope.locationId,
          label: request.label,
          device_token_hash: sha256(token),
          trusted_by: auth.userId,
          trusted_at: now,
        })
        .returning(['id', 'organisation_id', 'location_id', 'label', 'trusted_at'])
        .executeTakeFirstOrThrow();
      await this.audit.tenant(
        trx,
        {
          ...scope,
          action: 'auth.device_trusted',
          actorType: 'staff',
          actorId: auth.userId,
          entityType: 'trusted_device',
          entityId: row.id,
          after: { label: row.label },
        },
        now,
      );
      return row;
    });
    if (!device) throw ApiError.notFound();
    return {
      token,
      device: {
        id: device.id,
        organisationId: device.organisation_id,
        locationId: device.location_id,
        label: device.label,
        trustedAt: device.trusted_at.toISOString(),
      },
    };
  }

  /** Revokes trust and ends every session opened on the device. Repeating it changes nothing. */
  async untrust(auth: AuthContext, deviceId: string): Promise<void> {
    const found = await sql<{ organisation_id: string; location_id: string }>`
      SELECT organisation_id, location_id FROM app_trusted_device_scope(${deviceId})`.execute(this.db);
    const scopeRow = found.rows[0];
    if (!scopeRow) throw ApiError.notFound();
    const scope = { organisationId: scopeRow.organisation_id, locationId: scopeRow.location_id };
    await this.authorize(auth.userId, scope);
    const now = this.clock.now();
    await withTenantContext(this.db, scope, async (trx) => {
      const revoked = await trx
        .updateTable('trusted_device')
        .set({ revoked_at: now, revoked_by: auth.userId })
        .where('id', '=', deviceId)
        .where('revoked_at', 'is', null)
        .executeTakeFirst();
      if (revoked.numUpdatedRows === 0n) return;
      const ended = await this.sessions.revokeAllForDevice(trx, deviceId, 'device_untrusted', now);
      await this.audit.tenant(
        trx,
        {
          ...scope,
          action: 'auth.device_untrusted',
          actorType: 'staff',
          actorId: auth.userId,
          entityType: 'trusted_device',
          entityId: deviceId,
          after: { sessionsEnded: ended },
        },
        now,
      );
    });
  }

  /** The device behind a device cookie, or null when it is unknown or no longer trusted. */
  async resolve(token: string | undefined): Promise<DevicePrincipal | null> {
    if (!token || token.length > 200) return null;
    const found = await sql<{ trusted_device_id: string; organisation_id: string; location_id: string }>`
      SELECT trusted_device_id, organisation_id, location_id FROM app_resolve_trusted_device(${sha256(token)})`.execute(
      this.db,
    );
    const row = found.rows[0];
    return row
      ? { deviceId: row.trusted_device_id, organisationId: row.organisation_id, locationId: row.location_id }
      : null;
  }

  /** People with a membership at the device's location who have set a PIN. */
  async staff(device: DevicePrincipal, deviceId: string): Promise<DeviceStaffList> {
    if (deviceId !== device.deviceId) throw ApiError.notFound();
    const userIds = await this.memberships.staffAtLocation(device.organisationId, device.locationId);
    if (userIds.length === 0) return { items: [] };
    const rows = await this.db
      .selectFrom('user_')
      .innerJoin('staff_pin', 'staff_pin.user_id', 'user_.id')
      .select(['user_.id', 'user_.name'])
      .where('user_.id', 'in', userIds)
      .where('user_.status', '=', 'active')
      .where('user_.email_verified_at', 'is not', null)
      .orderBy('user_.name')
      .execute();
    return { items: rows.map((row) => ({ userId: row.id, name: row.name })) };
  }

  async pinSwitch(device: DevicePrincipal, userId: string, pin: string, meta: ClientMeta): Promise<IssuedSession> {
    const now = this.clock.now();
    const window = new Date(now.getTime() - AUTH_LIMITS.pinWindowMs);
    const deviceFailures = await this.limiter.count(this.db, 'pin_switch', window, {
      trustedDeviceId: device.deviceId,
    });
    if (deviceFailures >= AUTH_LIMITS.pinAttemptsPerDevice) throw AuthErrors.rateLimited();
    const member = await this.memberships.hasLocationAccess(userId, device.organisationId, device.locationId);
    const scope = { organisationId: device.organisationId, locationId: device.locationId };

    const outcome = await this.db.transaction().execute(async (trx): Promise<PinOutcome> => {
      await applyTenantContext(trx, scope);
      const user = await trx
        .selectFrom('user_')
        .innerJoin('staff_pin', 'staff_pin.user_id', 'user_.id')
        .select(['user_.id', 'staff_pin.pin_hash'])
        .where('user_.id', '=', userId)
        .where('user_.status', '=', 'active')
        .executeTakeFirst();
      const attempt = { kind: 'pin_switch' as const, ip: meta.ip, trustedDeviceId: device.deviceId };
      if (!member || !user) {
        await this.hasher.verifyNothing(pin);
        await this.limiter.record(trx, { ...attempt, userId: user?.id ?? null, succeeded: false }, now);
        return { kind: 'invalid' };
      }

      await trx
        .insertInto('pin_failure')
        .values({ trusted_device_id: device.deviceId, user_id: user.id })
        .onConflict((oc) => oc.columns(['trusted_device_id', 'user_id']).doNothing())
        .execute();
      const state = await trx
        .selectFrom('pin_failure')
        .select(['failures', 'disabled_until_password_at'])
        .where('trusted_device_id', '=', device.deviceId)
        .where('user_id', '=', user.id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (state.disabled_until_password_at !== null) return { kind: 'disabled' };

      const event = {
        ...scope,
        actorType: 'staff' as const,
        actorId: user.id,
        entityType: 'trusted_device',
        entityId: device.deviceId,
      };
      if (!(await this.hasher.verify(user.pin_hash, pin))) {
        const failures = state.failures + 1;
        const disable = failures >= AUTH_LIMITS.pinFailures;
        await trx
          .updateTable('pin_failure')
          .set({ failures, disabled_until_password_at: disable ? now : null })
          .where('trusted_device_id', '=', device.deviceId)
          .where('user_id', '=', user.id)
          .execute();
        await this.limiter.record(trx, { ...attempt, userId: user.id, succeeded: false }, now);
        await this.audit.tenant(
          trx,
          { ...event, action: disable ? 'auth.pin_locked' : 'auth.pin_failed', after: { failures } },
          now,
        );
        return disable ? { kind: 'disabled' } : { kind: 'invalid' };
      }

      await trx
        .updateTable('pin_failure')
        .set({ failures: 0 })
        .where('trusted_device_id', '=', device.deviceId)
        .where('user_id', '=', user.id)
        .execute();
      // The previous person's session on this device ends.
      await this.sessions.revokeAllForDevice(trx, device.deviceId, 'pin_switch', now);
      const session = await this.sessions.open(
        trx,
        {
          userId: user.id,
          authMethod: 'pin',
          trustedDeviceId: device.deviceId,
          activeOrganisationId: device.organisationId,
          activeLocationId: device.locationId,
        },
        meta,
        now,
      );
      await trx.updateTable('trusted_device').set({ last_seen_at: now }).where('id', '=', device.deviceId).execute();
      await this.limiter.record(trx, { ...attempt, userId: user.id, succeeded: true }, now);
      await this.audit.tenant(trx, { ...event, action: 'auth.pin_switch', after: { sessionId: session.row.id } }, now);
      return { kind: 'ok', session };
    });

    if (outcome.kind === 'disabled') throw AuthErrors.pinSwitchDisabled();
    if (outcome.kind === 'invalid') throw AuthErrors.pinInvalid();
    return outcome.session;
  }

  private async authorize(userId: string, scope: { organisationId: string; locationId: string }): Promise<void> {
    const decision = await this.permissions.decide(userId, 'device.trust', scope);
    if (decision === 'out_of_scope') throw ApiError.notFound();
    if (decision !== 'granted') throw ApiError.forbidden();
  }
}

import { Inject, Injectable } from '@nestjs/common';
import type {
  ChannelPolicy,
  CreateServiceExceptionRequest,
  CreateServiceRequest,
  ExceptionShift,
  OperationalDay,
  Service,
  ServiceException,
  ServiceExceptionQuery,
  ServiceSettings,
  UpdateServiceExceptionRequest,
  UpdateServiceRequest,
  UpdateServiceSettingsRequest,
} from '@guestit/contracts';
import { boundaryInstant, daysBetween, isTimeZone, toLocal, weekdayOf } from '@guestit/backend';
import type { Transaction } from 'kysely';
import { ApiError, type ErrorDetail } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { loadExceptions, loadServices, loadSettings, toDateException, toWeekService } from './service-records';
import {
  businessDateOf,
  clampWindow,
  interval,
  serviceKey,
  servicesOfDay,
  wallClock,
  type Window,
} from './service-rules';

/**
 * Services, channel policy, date exceptions, service settings and the
 * operational day of one location (block B09). Every method runs in the
 * caller's scope (organisation and location context, row-level security);
 * every change is validated, version-checked and audited in its transaction.
 * Nothing is deleted: services and exceptions are archived. No change here
 * moves or cancels a reservation (CLAUDE.md §7).
 */
@Injectable()
export class ServicesRepository extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  // ---- services ----

  listServices(scope: TenantContext, includeArchived: boolean): Promise<Service[]> {
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      return loadServices(trx, locationOf(scope), { includeArchived });
    });
  }

  createService(scope: TenantContext, body: CreateServiceRequest, actor: AuditActor): Promise<Service> {
    validateService(body);
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const row = await trx
        .insertInto('service')
        .values({ organisation_id: scope.organisationId, location_id: locationOf(scope), ...serviceColumns(body) })
        .returning('id')
        .executeTakeFirstOrThrow();
      await writePolicies(trx, scope, row.id, body.channels);
      const [service] = await loadServices(trx, locationOf(scope), { includeArchived: true, ids: [row.id] });
      await this.record(trx, scope, actor, 'service.created', 'service', row.id, undefined, auditService(service!));
      return service!;
    });
  }

  updateService(scope: TenantContext, id: string, body: UpdateServiceRequest, actor: AuditActor): Promise<Service> {
    validateService(body);
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const current = await trx
        .selectFrom('service')
        .select(['id', 'version'])
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!current) throw ApiError.notFound();
      if (current.version !== body.version) throw stale('service');
      const [before] = await loadServices(trx, locationOf(scope), { includeArchived: true, ids: [id] });
      const now = this.clock.now();
      const archivedAt = !body.archived ? null : before!.archived ? new Date(before!.archivedAt!) : now;
      await trx
        .updateTable('service')
        .set((eb) => ({ ...serviceColumns(body), archived_at: archivedAt, version: eb('version', '+', 1) }))
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', id)
        .execute();
      await trx.deleteFrom('service_channel_policy').where('service_id', '=', id).execute();
      await writePolicies(trx, scope, id, body.channels);
      const [after] = await loadServices(trx, locationOf(scope), { includeArchived: true, ids: [id] });
      const action =
        !before!.archived && after!.archived
          ? 'service.archived'
          : before!.archived && !after!.archived
            ? 'service.restored'
            : 'service.updated';
      await this.record(trx, scope, actor, action, 'service', id, auditService(before!), auditService(after!));
      return after!;
    });
  }

  // ---- exceptions ----

  listExceptions(scope: TenantContext, query: ServiceExceptionQuery): Promise<ServiceException[]> {
    return this.inScope(scope, async (trx) => {
      const location = await this.location(trx, scope);
      // Default: from the location's own calendar date (its zone, never the server's).
      const from = query.from ?? toLocal(this.clock.now(), location.timezone).date;
      if (query.to && query.to < from) throw ApiError.validation([{ field: 'to', code: 'before_from' }]);
      return loadExceptions(trx, locationOf(scope), {
        from,
        to: query.to,
        includeArchived: query.includeArchived ?? false,
      });
    });
  }

  createException(
    scope: TenantContext,
    body: CreateServiceExceptionRequest,
    actor: AuditActor,
  ): Promise<ServiceException> {
    validateException(body);
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      await this.checkShiftServices(trx, scope, body.shifts ?? []);
      const row = await trx
        .insertInto('service_exception')
        .values({ organisation_id: scope.organisationId, location_id: locationOf(scope), ...exceptionColumns(body) })
        .returning('id')
        .executeTakeFirstOrThrow();
      await writeShifts(trx, scope, row.id, body.shifts ?? []);
      const [exception] = await loadExceptions(trx, locationOf(scope), { includeArchived: true, ids: [row.id] });
      await this.record(
        trx,
        scope,
        actor,
        'service.exception_created',
        'service_exception',
        row.id,
        undefined,
        auditException(exception!),
      );
      return exception!;
    });
  }

  updateException(
    scope: TenantContext,
    id: string,
    body: UpdateServiceExceptionRequest,
    actor: AuditActor,
  ): Promise<ServiceException> {
    validateException(body);
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const current = await trx
        .selectFrom('service_exception')
        .select(['id', 'version', 'archived_at'])
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();
      if (!current) throw ApiError.notFound();
      if (current.version !== body.version) throw stale('exception');
      await this.checkShiftServices(trx, scope, body.shifts ?? []);
      const [before] = await loadExceptions(trx, locationOf(scope), { includeArchived: true, ids: [id] });
      const archivedAt = !body.archived ? null : (current.archived_at ?? this.clock.now());
      await trx
        .updateTable('service_exception')
        .set((eb) => ({ ...exceptionColumns(body), archived_at: archivedAt, version: eb('version', '+', 1) }))
        .where('location_id', '=', locationOf(scope))
        .where('id', '=', id)
        .execute();
      await trx.deleteFrom('service_exception_shift').where('exception_id', '=', id).execute();
      await writeShifts(trx, scope, id, body.shifts ?? []);
      const [after] = await loadExceptions(trx, locationOf(scope), { includeArchived: true, ids: [id] });
      const action =
        !before!.archived && after!.archived
          ? 'service.exception_archived'
          : before!.archived && !after!.archived
            ? 'service.exception_restored'
            : 'service.exception_updated';
      await this.record(
        trx,
        scope,
        actor,
        action,
        'service_exception',
        id,
        auditException(before!),
        auditException(after!),
      );
      return after!;
    });
  }

  // ---- settings ----

  getSettings(scope: TenantContext): Promise<ServiceSettings> {
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      return loadSettings(trx, locationOf(scope));
    });
  }

  updateSettings(
    scope: TenantContext,
    body: UpdateServiceSettingsRequest,
    actor: AuditActor,
  ): Promise<ServiceSettings> {
    validateSettings(body);
    return this.inScope(scope, async (trx) => {
      await this.location(trx, scope);
      const locationId = locationOf(scope);
      const current = await trx
        .selectFrom('location_service_settings')
        .select('version')
        .where('location_id', '=', locationId)
        .forUpdate()
        .executeTakeFirst();
      if ((current?.version ?? 0) !== body.version) throw stale('settings');
      const before = await loadSettings(trx, locationId);
      const columns = {
        default_stay_minutes: body.defaultStayMinutes,
        turn_minutes: body.turnMinutes,
        auto_checkout_minutes: body.autoCheckoutMinutes,
      };
      if (current) {
        await trx
          .updateTable('location_service_settings')
          .set((eb) => ({ ...columns, version: eb('version', '+', 1) }))
          .where('location_id', '=', locationId)
          .execute();
      } else {
        // Two first saves at once: the second one hits the primary key and is stale.
        const inserted = await trx
          .insertInto('location_service_settings')
          .values({ location_id: locationId, organisation_id: scope.organisationId, ...columns })
          .onConflict((oc) => oc.column('location_id').doNothing())
          .returning('location_id')
          .executeTakeFirst();
        if (!inserted) throw stale('settings');
      }
      await trx.deleteFrom('stay_party_rule').where('location_id', '=', locationId).execute();
      await trx.deleteFrom('stay_custom_rule').where('location_id', '=', locationId).execute();
      if (body.partySizeRules.length > 0) {
        await trx
          .insertInto('stay_party_rule')
          .values(
            body.partySizeRules.map((rule) => ({
              location_id: locationId,
              organisation_id: scope.organisationId,
              party_size: rule.partySize,
              min_minutes: rule.minMinutes,
              max_minutes: rule.maxMinutes,
            })),
          )
          .execute();
      }
      if (body.customRules.length > 0) {
        await trx
          .insertInto('stay_custom_rule')
          .values(
            body.customRules.map((rule, position) => ({
              location_id: locationId,
              organisation_id: scope.organisationId,
              position,
              party_size: rule.partySize,
              weekdays: [...new Set(rule.weekdays)].sort((a, b) => a - b),
              start_time: rule.from,
              end_time: rule.to,
              min_minutes: rule.minMinutes,
              max_minutes: rule.maxMinutes,
            })),
          )
          .execute();
      }
      const after = await loadSettings(trx, locationId);
      await this.record(
        trx,
        scope,
        actor,
        'service.settings_updated',
        'location_service_settings',
        locationId,
        auditSettings(before),
        auditSettings(after),
      );
      return after;
    });
  }

  // ---- operational day ----

  /**
   * The services of one business date with their channel windows after
   * exceptions and week policy, as local wall clock and as UTC instants in the
   * location's zone. Reservation totals and conflicts are added by blocks B12
   * and B13 on top of this.
   */
  operationalDay(scope: TenantContext, businessDate: string | undefined): Promise<OperationalDay> {
    return this.inScope(scope, async (trx) => {
      const location = await this.location(trx, scope);
      const zone = location.timezone;
      const locationId = locationOf(scope);
      const today = await this.currentBusinessDate(trx, locationId, zone);
      const date = businessDate ?? today;
      const weekday = weekdayOf(date);
      const [services, exceptions] = await Promise.all([
        loadServices(trx, locationId, { weekday, includeArchived: false }),
        loadExceptions(trx, locationId, { from: date, to: date, includeArchived: false }),
      ]);
      const days = servicesOfDay(date, services.map(toWeekService), exceptions.map(toDateException));
      const at = (minutes: number) => {
        const wall = wallClock(date, minutes);
        return boundaryInstant(wall.date, wall.time, zone).toISOString();
      };
      const window = (w: Window) => ({
        open: w.open,
        from: w.from === null ? null : wallClock(date, w.from).time,
        to: w.to === null ? null : wallClock(date, w.to).time,
        fromAt: w.from === null ? null : at(w.from),
        toAt: w.to === null ? null : at(w.to),
        source: w.source,
        clamped: w.clamped,
      });
      return {
        locationId,
        timeZone: zone,
        businessDate: date,
        weekday,
        today,
        services: days.map((day) => ({
          serviceId: day.service.id,
          serviceKey: serviceKey(day),
          name: day.service.name,
          startTime: day.service.startTime,
          endTime: day.service.endTime,
          crossesMidnight: day.crossesMidnight,
          startsAt: at(day.from),
          endsAt: at(day.to),
          capacity: day.service.capacity,
          channels: { online: window(day.windows.online), counter: window(day.windows.counter) },
          closed: day.closed,
          exceptionIds: day.exceptionIds,
        })),
      };
    });
  }

  /**
   * The location's current business date: the instant now, read in the
   * location's own zone (never the server's), and classified — after midnight
   * inside the tail of yesterday's service it is still yesterday.
   */
  private async currentBusinessDate(trx: Transaction<DB>, locationId: string, zone: string): Promise<string> {
    const now = toLocal(this.clock.now(), zone);
    const yesterday = wallClock(now.date, -1440).date;
    const [services, exceptions] = await Promise.all([
      loadServices(trx, locationId, { includeArchived: true }),
      loadExceptions(trx, locationId, { from: yesterday, to: now.date, includeArchived: false }),
    ]);
    return businessDateOf(now.date, now.time, services.map(toWeekService), exceptions.map(toDateException));
  }

  /** The location of the path, in scope; an archived location still answers (its settings stay readable). */
  private async location(trx: Transaction<DB>, scope: TenantContext): Promise<{ timezone: string }> {
    const row = await trx
      .selectFrom('location')
      .select(['timezone'])
      .where(this.organisationFilter('location', scope))
      .where('id', '=', locationOf(scope))
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
    if (!isTimeZone(row.timezone)) throw new Error('location has an unknown time zone');
    return row;
  }

  private async checkShiftServices(
    trx: Transaction<DB>,
    scope: TenantContext,
    shifts: ExceptionShift[],
  ): Promise<void> {
    if (shifts.length === 0) return;
    const ids = shifts.map((shift) => shift.serviceId);
    const known = await trx
      .selectFrom('service')
      .select('id')
      .where('location_id', '=', locationOf(scope))
      .where('id', 'in', ids)
      .execute();
    const found = new Set(known.map((row) => row.id));
    const details = shifts.flatMap((shift, index) =>
      found.has(shift.serviceId) ? [] : [{ field: `shifts.${index}.serviceId`, code: 'unknown_service' }],
    );
    if (details.length > 0) throw ApiError.validation(details);
  }

  private record(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    action: string,
    entityType: string,
    entityId: string,
    before: Record<string, unknown> | undefined,
    after: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: locationOf(scope),
        ...actor,
        action,
        entityType,
        entityId,
        before,
        after,
      },
      this.clock.now(),
    );
  }
}

function locationOf(scope: TenantContext): string {
  // The guard put :locationId into the scope after checking it is a UUID.
  if (!scope.locationId) throw new Error('route without :locationId');
  return scope.locationId;
}

const stale = (what: 'service' | 'exception' | 'settings') =>
  ApiError.conflict('STALE_VERSION', `The ${what} was changed by someone else; reload and try again.`);

// ---- validation (the server decides; the contract checks shapes, these check meaning) ----

function validateService(body: CreateServiceRequest): void {
  const details: ErrorDetail[] = [];
  const span = interval(body.startTime, body.endTime);
  for (const channel of ['online', 'counter'] as const) {
    const policy = body.channels?.[channel];
    if (policy?.mode === 'own' && !clampWindow(span, policy.from, policy.to).open) {
      details.push({ field: `channels.${channel}`, code: 'outside_service' });
    }
  }
  if (details.length > 0) throw ApiError.validation(details);
}

function validateException(body: CreateServiceExceptionRequest): void {
  const details: ErrorDetail[] = [];
  if (body.dateTo < body.dateFrom) details.push({ field: 'dateTo', code: 'before_from' });
  else if (daysBetween(body.dateFrom, body.dateTo) > 366) details.push({ field: 'dateTo', code: 'range_too_long' });
  if (!body.online && !body.counter) details.push({ field: 'online', code: 'no_channel' });
  const shifts = body.shifts ?? [];
  if (body.kind === 'close' && shifts.length > 0) details.push({ field: 'shifts', code: 'not_allowed_for_close' });
  const seen = new Set<string>();
  shifts.forEach((shift, index) => {
    if (seen.has(shift.serviceId)) details.push({ field: `shifts.${index}.serviceId`, code: 'duplicate' });
    seen.add(shift.serviceId);
  });
  if (details.length > 0) throw ApiError.validation(details);
}

function validateSettings(body: UpdateServiceSettingsRequest): void {
  const details: ErrorDetail[] = [];
  const sizes = new Set<number>();
  body.partySizeRules.forEach((rule, index) => {
    if (sizes.has(rule.partySize)) details.push({ field: `partySizeRules.${index}.partySize`, code: 'duplicate' });
    sizes.add(rule.partySize);
    if (rule.maxMinutes < rule.minMinutes)
      details.push({ field: `partySizeRules.${index}.maxMinutes`, code: 'below_min' });
  });
  body.customRules.forEach((rule, index) => {
    if (rule.maxMinutes < rule.minMinutes)
      details.push({ field: `customRules.${index}.maxMinutes`, code: 'below_min' });
    if ((rule.from === null) !== (rule.to === null))
      details.push({ field: `customRules.${index}.to`, code: 'window_incomplete' });
    if (new Set(rule.weekdays).size !== rule.weekdays.length) {
      details.push({ field: `customRules.${index}.weekdays`, code: 'duplicate' });
    }
  });
  if (details.length > 0) throw ApiError.validation(details);
}

// ---- columns ----

function serviceColumns(body: CreateServiceRequest) {
  const capacity = body.capacity ?? { mode: 'inherit' as const };
  return {
    weekday: body.weekday,
    name: body.name,
    start_time: body.startTime,
    end_time: body.endTime,
    capacity_mode: capacity.mode,
    capacity_value: capacity.mode === 'own' ? capacity.value : null,
    sort_order: body.sortOrder ?? 0,
    active: body.active ?? true,
  };
}

async function writePolicies(
  trx: Transaction<DB>,
  scope: TenantContext,
  serviceId: string,
  channels: CreateServiceRequest['channels'],
): Promise<void> {
  const rows = (['online', 'counter'] as const).map((channel) => {
    const policy: ChannelPolicy = channels?.[channel] ?? { mode: 'inherit' };
    return {
      service_id: serviceId,
      channel,
      organisation_id: scope.organisationId,
      location_id: locationOf(scope),
      mode: policy.mode,
      start_time: policy.mode === 'own' ? policy.from : null,
      end_time: policy.mode === 'own' ? policy.to : null,
    };
  });
  await trx.insertInto('service_channel_policy').values(rows).execute();
}

function exceptionColumns(body: CreateServiceExceptionRequest) {
  return {
    kind: body.kind,
    date_from: body.dateFrom as never,
    date_to: body.dateTo as never,
    applies_online: body.online,
    applies_counter: body.counter,
    reason: body.reason?.trim() ? body.reason.trim() : null,
  };
}

async function writeShifts(
  trx: Transaction<DB>,
  scope: TenantContext,
  exceptionId: string,
  shifts: ExceptionShift[],
): Promise<void> {
  if (shifts.length === 0) return;
  await trx
    .insertInto('service_exception_shift')
    .values(
      shifts.map((shift) => ({
        exception_id: exceptionId,
        service_id: shift.serviceId,
        organisation_id: scope.organisationId,
        location_id: locationOf(scope),
        mode: shift.mode,
        start_time: shift.mode === 'override' ? shift.from : null,
        end_time: shift.mode === 'override' ? shift.to : null,
      })),
    )
    .execute();
}

// ---- audit payloads (restaurant configuration; no personal data) ----

function auditService(service: Service): Record<string, unknown> {
  const { createdAt: _c, updatedAt: _u, locationId: _l, ...fields } = service;
  return fields;
}

function auditException(exception: ServiceException): Record<string, unknown> {
  const { createdAt: _c, updatedAt: _u, locationId: _l, ...fields } = exception;
  return fields;
}

function auditSettings(settings: ServiceSettings): Record<string, unknown> {
  const { locationId: _l, ...fields } = settings;
  return fields;
}

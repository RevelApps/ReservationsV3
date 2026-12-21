import type {
  ChannelPolicy,
  ExceptionShift,
  Service,
  ServiceCapacity,
  ServiceException,
  ServiceSettings,
} from '@guestit/contracts';
import { sql, type Selectable, type Transaction } from 'kysely';
import type { DB, Service as ServiceRow } from '../database/db.generated.ts';
import { toLocal } from '../time/time.ts';
import { businessDateOf, type DateException, type StaySettings, wallClock, type WeekService } from './service-rules.ts';

/**
 * Reading services, exceptions and settings into the contract and rule shapes
 * (block B09). Dates are read as text: a DATE column must never pass through a
 * JavaScript Date in the server's zone (ADR 0016). Times are HH:MM.
 */

const hhmm = (value: string | null): string | null => (value === null ? null : value.slice(0, 5));
const iso = (value: Date | string) => new Date(value).toISOString();

export const DEFAULT_SETTINGS = { defaultStayMinutes: 90, turnMinutes: 15, autoCheckoutMinutes: 0 } as const;

interface PolicyRow {
  service_id: string;
  channel: string;
  mode: string;
  start_time: string | null;
  end_time: string | null;
}

function toPolicy(row: PolicyRow | undefined): ChannelPolicy {
  if (!row || row.mode === 'inherit') return { mode: 'inherit' };
  if (row.mode === 'closed') return { mode: 'closed' };
  return { mode: 'own', from: hhmm(row.start_time)!, to: hhmm(row.end_time)! };
}

function toCapacity(row: Selectable<ServiceRow>): ServiceCapacity {
  if (row.capacity_mode === 'own') return { mode: 'own', value: row.capacity_value! };
  if (row.capacity_mode === 'unlimited') return { mode: 'unlimited' };
  return { mode: 'inherit' };
}

export async function loadServices(
  trx: Transaction<DB>,
  locationId: string,
  options: { weekday?: number; includeArchived: boolean; ids?: string[] },
): Promise<Service[]> {
  let query = trx.selectFrom('service').selectAll().where('location_id', '=', locationId);
  if (options.weekday !== undefined) query = query.where('weekday', '=', options.weekday);
  if (!options.includeArchived) query = query.where('archived_at', 'is', null);
  if (options.ids) {
    if (options.ids.length === 0) return [];
    query = query.where('id', 'in', options.ids);
  }
  const rows = await query.orderBy('weekday').orderBy('start_time').orderBy('id').execute();
  if (rows.length === 0) return [];
  const policies = await trx
    .selectFrom('service_channel_policy')
    .select(['service_id', 'channel', 'mode', 'start_time', 'end_time'])
    .where(
      'service_id',
      'in',
      rows.map((row) => row.id),
    )
    .execute();
  // DR-191 (A): the zones each service may seat guests in (none = every zone).
  const links = await trx
    .selectFrom('service_zone')
    .select(['service_id', 'zone_id'])
    .where(
      'service_id',
      'in',
      rows.map((row) => row.id),
    )
    .orderBy('zone_id')
    .execute();
  return rows.map((row) => {
    const own = policies.filter((policy) => policy.service_id === row.id);
    const start = hhmm(row.start_time)!;
    const end = hhmm(row.end_time)!;
    return {
      id: row.id,
      locationId: row.location_id,
      weekday: row.weekday,
      name: row.name,
      startTime: start,
      endTime: end,
      crossesMidnight: end <= start,
      channels: {
        online: toPolicy(own.find((policy) => policy.channel === 'online')),
        counter: toPolicy(own.find((policy) => policy.channel === 'counter')),
      },
      capacity: toCapacity(row),
      sortOrder: row.sort_order,
      active: row.active,
      zoneIds: links.filter((link) => link.service_id === row.id).map((link) => link.zone_id),
      archived: row.archived_at !== null,
      version: row.version,
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
      archivedAt: row.archived_at ? iso(row.archived_at) : null,
      // ZC item 14: the arrival times closed online every week, ascending.
      onlineClosedTimes: row.online_closed_times ?? [],
    };
  });
}

export function toWeekService(service: Service): WeekService {
  return {
    id: service.id,
    weekday: service.weekday,
    name: service.name,
    startTime: service.startTime,
    endTime: service.endTime,
    capacity: service.capacity,
    channels: service.channels,
    sortOrder: service.sortOrder,
    active: service.active,
    archived: service.archived,
    onlineClosedTimes: service.onlineClosedTimes ?? [],
    zoneIds: service.zoneIds,
  };
}

export async function loadExceptions(
  trx: Transaction<DB>,
  locationId: string,
  options: { from?: string; to?: string; includeArchived: boolean; ids?: string[] },
): Promise<ServiceException[]> {
  let query = trx
    .selectFrom('service_exception')
    .select([
      'id',
      'location_id',
      'kind',
      sql<string>`to_char(date_from, 'YYYY-MM-DD')`.as('date_from'),
      sql<string>`to_char(date_to, 'YYYY-MM-DD')`.as('date_to'),
      'applies_online',
      'applies_counter',
      'reason',
      'name',
      'closed_from',
      'closed_to',
      'widget_notice',
      'guest_text',
      'note',
      'version',
      'created_at',
      'updated_at',
      'archived_at',
    ])
    .where('location_id', '=', locationId);
  if (options.from) query = query.where('date_to', '>=', options.from as never);
  if (options.to) query = query.where('date_from', '<=', options.to as never);
  if (!options.includeArchived) query = query.where('archived_at', 'is', null);
  if (options.ids) query = query.where('id', 'in', options.ids);
  const rows = await query.orderBy('date_from').orderBy('id').execute();
  if (rows.length === 0) return [];
  const shifts = await trx
    .selectFrom('service_exception_shift')
    .select(['exception_id', 'service_id', 'mode', 'start_time', 'end_time'])
    .where(
      'exception_id',
      'in',
      rows.map((row) => row.id),
    )
    .orderBy('service_id')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    locationId: row.location_id,
    kind: row.kind as 'close' | 'amend',
    dateFrom: row.date_from,
    dateTo: row.date_to,
    online: row.applies_online,
    counter: row.applies_counter,
    reason: row.reason,
    shifts: shifts
      .filter((shift) => shift.exception_id === row.id)
      .map((shift): ExceptionShift => {
        if (shift.mode === 'override') {
          return {
            serviceId: shift.service_id,
            mode: 'override',
            from: hhmm(shift.start_time)!,
            to: hhmm(shift.end_time)!,
          };
        }
        return { serviceId: shift.service_id, mode: shift.mode as 'inherit' | 'closed' };
      }),
    name: row.name,
    closedFrom: hhmm(row.closed_from),
    closedTo: hhmm(row.closed_to),
    widgetNotice: row.widget_notice,
    guestText: row.guest_text,
    note: row.note,
    archived: row.archived_at !== null,
    version: row.version,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  }));
}

export const toDateException = (exception: ServiceException): DateException => ({
  id: exception.id,
  kind: exception.kind,
  dateFrom: exception.dateFrom,
  dateTo: exception.dateTo,
  online: exception.online,
  counter: exception.counter,
  shifts: exception.shifts,
  closedFrom: exception.closedFrom,
  closedTo: exception.closedTo,
});

export async function loadSettings(trx: Transaction<DB>, locationId: string): Promise<ServiceSettings> {
  const row = await trx
    .selectFrom('location_service_settings')
    .selectAll()
    .where('location_id', '=', locationId)
    .executeTakeFirst();
  if (!row) {
    return { locationId, ...DEFAULT_SETTINGS, partySizeRules: [], customRules: [], version: 0 };
  }
  const [party, custom] = await Promise.all([
    trx
      .selectFrom('stay_party_rule')
      .select(['party_size', 'min_minutes', 'max_minutes'])
      .where('location_id', '=', locationId)
      .orderBy('party_size')
      .execute(),
    trx
      .selectFrom('stay_custom_rule')
      .select(['party_size', 'weekdays', 'start_time', 'end_time', 'min_minutes', 'max_minutes'])
      .where('location_id', '=', locationId)
      .orderBy('position')
      .execute(),
  ]);
  return {
    locationId,
    defaultStayMinutes: row.default_stay_minutes,
    turnMinutes: row.turn_minutes,
    autoCheckoutMinutes: row.auto_checkout_minutes,
    partySizeRules: party.map((rule) => ({
      partySize: rule.party_size,
      minMinutes: rule.min_minutes,
      maxMinutes: rule.max_minutes,
    })),
    customRules: custom.map((rule) => ({
      partySize: rule.party_size,
      weekdays: [...rule.weekdays].map(Number).sort((a, b) => a - b),
      from: hhmm(rule.start_time),
      to: hhmm(rule.end_time),
      minMinutes: rule.min_minutes,
      maxMinutes: rule.max_minutes,
    })),
    version: row.version,
  };
}

export const toStaySettings = (settings: ServiceSettings): StaySettings => ({
  defaultStayMinutes: settings.defaultStayMinutes,
  turnMinutes: settings.turnMinutes,
  partySizeRules: settings.partySizeRules,
  customRules: settings.customRules,
});

/**
 * The location's current business date: the instant `now`, read in the
 * location's own zone (never the server's), and classified — after midnight
 * inside the tail of yesterday's service it is still yesterday. The one
 * implementation (block B09; shared since block B17).
 */
export async function currentBusinessDate(
  trx: Transaction<DB>,
  locationId: string,
  zone: string,
  now: Date,
): Promise<string> {
  const local = toLocal(now, zone);
  const yesterday = wallClock(local.date, -1440).date;
  const [services, exceptions] = await Promise.all([
    loadServices(trx, locationId, { includeArchived: true }),
    loadExceptions(trx, locationId, { from: yesterday, to: local.date, includeArchived: false }),
  ]);
  return businessDateOf(local.date, local.time, services.map(toWeekService), exceptions.map(toDateException));
}

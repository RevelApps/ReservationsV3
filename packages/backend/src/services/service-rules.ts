import type { ChannelPolicy, ExceptionShift, ServiceCapacity } from '@guestit/contracts';
import { addDays, minutesOf, timeOf, weekdayOf } from '../time/time.ts';

/**
 * The service rules (block B09; PRODUCT-DECISIONS §1–3, §5, §7; prototype
 * round 13 §1–3, §7 and the midnight tests). Pure functions over plain local
 * dates and wall-clock minutes — no database, no clock, no zone. This is the
 * one implementation that says which services a business date has, what each
 * channel may book, which service an arrival belongs to and its business date,
 * and how long a stay lasts. Capacity (block B12) and reservations (block B13)
 * call these; they never repeat the logic.
 */

export type ChannelKey = 'online' | 'counter';

export interface WeekService {
  id: string;
  weekday: number;
  name: string;
  startTime: string;
  endTime: string;
  capacity: ServiceCapacity;
  channels: Record<ChannelKey, ChannelPolicy>;
  sortOrder: number;
  /** false = temporarily closed on every channel; still classifies. */
  active: boolean;
  archived: boolean;
  /**
   * ZC item 14: arrival times (HH:MM, wall clock) the online channel does not
   * offer in this service, every week. Availability leaves them out; absent = none.
   */
  onlineClosedTimes?: string[];
  /** DR-191 (A): the zones the service may seat guests in; absent or empty = every zone. */
  zoneIds?: string[];
}

export interface DateException {
  id: string;
  kind: 'close' | 'amend';
  dateFrom: string;
  dateTo: string;
  online: boolean;
  counter: boolean;
  shifts: ExceptionShift[];
  /**
   * FEAT-024 P8 (DR-161 s): a `close` for part of the day — no arrivals from
   * `closedFrom` up to (not including) `closedTo` on each calendar day of the
   * period; outside it the normal windows apply. Absent or null = whole day.
   */
  closedFrom?: string | null;
  closedTo?: string | null;
}

export type WindowSource = 'exception' | 'policy' | 'service' | 'inactive';

/** A channel window in minutes from the start of the service day (may pass 1440). */
export interface Window {
  open: boolean;
  from: number | null;
  to: number | null;
  source: WindowSource;
  clamped: boolean;
  exceptionIds: string[];
}

/** A service on its service day, in minutes from the start of that day; `to` passes 1440 after midnight. */
export interface DayService {
  service: WeekService;
  serviceDay: string;
  from: number;
  to: number;
  crossesMidnight: boolean;
  windows: Record<ChannelKey, Window>;
  /** Both channels closed. */
  closed: boolean;
  exceptionIds: string[];
}

/** The interval of a start and end time: an end at or before the start is on the next day. */
export function interval(start: string, end: string): { from: number; to: number; crossesMidnight: boolean } {
  const from = minutesOf(start);
  let to = minutesOf(end);
  const crossesMidnight = to <= from;
  if (crossesMidnight) to += 1440;
  return { from, to, crossesMidnight };
}

/**
 * A channel window lies inside its service: it may shorten it, never stretch
 * it. A window that starts before the service is also read on the next day
 * (00:15–00:30 inside a service 17:00–01:00); the reading that keeps more of
 * the window wins, the same-day one on a tie.
 */
export function clampWindow(
  service: { from: number; to: number },
  start: string,
  end: string,
): { open: boolean; from: number | null; to: number | null; clamped: boolean } {
  const own = interval(start, end);
  const readings = [own, { from: own.from + 1440, to: own.to + 1440 }];
  let best: { from: number; to: number; length: number; raw: { from: number; to: number } } | null = null;
  for (const raw of readings) {
    const from = Math.max(service.from, raw.from);
    const to = Math.min(service.to, raw.to);
    if (to < from) continue;
    if (!best || to - from > best.length) best = { from, to, length: to - from, raw };
  }
  if (!best) return { open: false, from: null, to: null, clamped: true };
  return { open: true, from: best.from, to: best.to, clamped: best.from !== best.raw.from || best.to !== best.raw.to };
}

const appliesTo = (exception: DateException, channel: ChannelKey) =>
  channel === 'online' ? exception.online : exception.counter;

/** Exceptions in force on a service day, in a stable order (the earliest created first; ids are time-ordered). */
export function exceptionsOn(date: string, exceptions: DateException[]): DateException[] {
  return exceptions
    .filter((exception) => exception.dateFrom <= date && date <= exception.dateTo)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * What one channel may book in one service on one service day. Precedence
 * (PRODUCT-DECISIONS §2): 1. a date exception for that channel (a close wins;
 * otherwise the first amend: closed, override, or inherit → fall through;
 * a service the amend does not list is closed), 2. the week channel policy,
 * 3. the service times. An archived or inactive service is closed on every channel.
 */
export function channelWindow(
  service: WeekService,
  date: string,
  channel: ChannelKey,
  exceptions: DateException[],
): Window {
  const span = interval(service.startTime, service.endTime);
  const closed = (source: WindowSource, exceptionIds: string[] = []): Window => ({
    open: false,
    from: null,
    to: null,
    source,
    clamped: false,
    exceptionIds,
  });
  if (service.archived) return closed('service');
  if (!service.active) return closed('inactive');
  const inForce = exceptionsOn(date, exceptions).filter((exception) => appliesTo(exception, channel));
  const closing = inForce.find((exception) => exception.kind === 'close' && !isPartDay(exception));
  if (closing) return closed('exception', [closing.id]);
  const amend = inForce.find((exception) => exception.kind === 'amend');
  if (amend) {
    const shift = amend.shifts.find((candidate) => candidate.serviceId === service.id);
    if (!shift || shift.mode === 'closed') return closed('exception', [amend.id]);
    if (shift.mode === 'override') {
      const window = clampWindow(span, shift.from, shift.to);
      return { ...window, source: 'exception', exceptionIds: [amend.id] };
    }
    // inherit: the week policy below decides.
  }
  const policy = service.channels[channel];
  if (policy.mode === 'closed') return closed('policy');
  if (policy.mode === 'own')
    return { ...clampWindow(span, policy.from, policy.to), source: 'policy', exceptionIds: [] };
  return { open: true, from: span.from, to: span.to, source: 'service', clamped: false, exceptionIds: [] };
}

const isPartDay = (exception: DateException) => Boolean(exception.closedFrom && exception.closedTo);

/**
 * FEAT-024 P8 (DR-161 s): whether a part-day closure stops a channel taking an
 * arrival at this calendar date and wall-clock minute (the end is exclusive).
 */
export function closedAt(date: string, minute: number, exceptions: DateException[], channel: ChannelKey): boolean {
  return exceptionsOn(date, exceptions).some(
    (exception) =>
      exception.kind === 'close' &&
      isPartDay(exception) &&
      appliesTo(exception, channel) &&
      minute >= minutesOf(exception.closedFrom!) &&
      minute < minutesOf(exception.closedTo!),
  );
}

/**
 * The services of one service day: every service of that weekday, with both
 * channel windows. Archived services are included only when asked (they still
 * classify existing reservations, PRODUCT-DECISIONS §7). Ordered by the fixed
 * priority: earliest start, then shortest, then id (PRODUCT-DECISIONS §1).
 */
export function servicesOfDay(
  date: string,
  services: WeekService[],
  exceptions: DateException[],
  options: { includeArchived?: boolean } = {},
): DayService[] {
  const weekday = weekdayOf(date);
  return services
    .filter((service) => service.weekday === weekday && (options.includeArchived || !service.archived))
    .map((service) => {
      const span = interval(service.startTime, service.endTime);
      const windows = {
        online: channelWindow(service, date, 'online', exceptions),
        counter: channelWindow(service, date, 'counter', exceptions),
      };
      const exceptionIds = [...new Set([...windows.online.exceptionIds, ...windows.counter.exceptionIds])];
      return {
        service,
        serviceDay: date,
        ...span,
        windows,
        closed: !windows.online.open && !windows.counter.open,
        exceptionIds,
      };
    })
    .sort(byPriority);
}

function byPriority(a: { from: number; to: number; service: { id: string } }, b: typeof a): number {
  return a.from - b.from || a.to - b.to || (a.service.id < b.service.id ? -1 : a.service.id > b.service.id ? 1 : 0);
}

export interface Classification {
  day: DayService;
  /** The service day: the business date of the arrival. */
  businessDate: string;
}

/**
 * The service an arrival on a calendar date and wall-clock time belongs to:
 * a service of that day, or the after-midnight tail of the previous day's
 * service (prototype `dienstOp`). Both ends are inclusive.
 *
 * Without a channel this classifies an existing arrival — closed and archived
 * services included, so a closure or an archive never silently takes a
 * reservation out of its service. With a channel it answers whether that
 * channel may book an arrival then, and in which service.
 */
export function serviceAt(
  date: string,
  time: string,
  services: WeekService[],
  exceptions: DateException[],
  channel?: ChannelKey,
): Classification | null {
  const minute = minutesOf(time);
  if (channel && closedAt(date, minute, exceptions, channel)) return null;
  const candidates: { day: DayService; from: number; to: number; service: WeekService }[] = [];
  for (const [serviceDay, offset] of [
    [addDays(date, -1), -1440],
    [date, 0],
  ] as const) {
    for (const day of servicesOfDay(serviceDay, services, exceptions, { includeArchived: !channel })) {
      const window = channel ? day.windows[channel] : { open: true, from: day.from, to: day.to };
      if (!window.open || window.from === null || window.to === null) continue;
      // ZC item 14: a time the service closes online every week refuses an online booking; the counter may book it.
      if (channel === 'online' && day.service.onlineClosedTimes?.includes(timeOf(minute))) continue;
      candidates.push({ day, from: window.from + offset, to: window.to + offset, service: day.service });
    }
  }
  const hit = candidates.filter((c) => minute >= c.from && minute <= c.to).sort(byPriority)[0];
  return hit ? { day: hit.day, businessDate: hit.day.serviceDay } : null;
}

/** The business date of an arrival: its service day, or the calendar date outside every service. */
export function businessDateOf(
  date: string,
  time: string,
  services: WeekService[],
  exceptions: DateException[],
): string {
  return serviceAt(date, time, services, exceptions)?.businessDate ?? date;
}

/** serviceDay|serviceId — the identity of an operational service (PRODUCT-DECISIONS §1). */
export const serviceKey = (day: { serviceDay: string; service: { id: string } }) =>
  `${day.serviceDay}|${day.service.id}`;

/** Wall clock and day offset of minutes from the start of a service day. */
export function wallClock(serviceDay: string, minutes: number): { date: string; time: string } {
  return { date: addDays(serviceDay, Math.floor(minutes / 1440)), time: timeOf(minutes) };
}

// ---- Stay duration (SVC-007) ----

export interface StaySettings {
  defaultStayMinutes: number;
  turnMinutes: number;
  partySizeRules: { partySize: number; minMinutes: number; maxMinutes: number }[];
  /** In position order. */
  customRules: {
    partySize: number;
    weekdays: number[];
    from: string | null;
    to: string | null;
    minMinutes: number;
    maxMinutes: number;
  }[];
}

export interface StayRule {
  minMinutes: number;
  maxMinutes: number;
  source: 'custom' | 'party_size' | 'default';
}

/**
 * The stay of a party (prototype `stayRule`): among the custom rules for this
 * party size whose weekdays (empty = every day) and time window (inclusive,
 * may pass midnight; none = all day) match, the narrowest window wins, then
 * the lowest position; otherwise the rule for the party size; otherwise the
 * default. The weekday is that of the arrival's calendar date. The system
 * assigns the maximum; the minimum is how far it may shorten a stay to fit.
 */
export function stayRule(settings: StaySettings, partySize: number, date?: string, time?: string): StayRule {
  const weekday = date ? weekdayOf(date) : null;
  const minute = time === undefined ? null : minutesOf(time);
  let best: { rule: StaySettings['customRules'][number]; width: number } | null = null;
  for (const rule of settings.customRules) {
    if (rule.partySize !== partySize) continue;
    if (weekday !== null && rule.weekdays.length > 0 && !rule.weekdays.includes(weekday)) continue;
    let width = 1440;
    if (rule.from && rule.to) {
      const a = minutesOf(rule.from);
      const b = minutesOf(rule.to);
      if (minute !== null) {
        const inside = a <= b ? minute >= a && minute <= b : minute >= a || minute <= b;
        if (!inside) continue;
      }
      width = (b - a + 1440) % 1440 || 1440;
    }
    if (!best || width < best.width) best = { rule, width };
  }
  if (best) return { minMinutes: best.rule.minMinutes, maxMinutes: best.rule.maxMinutes, source: 'custom' };
  const row = settings.partySizeRules.find((rule) => rule.partySize === partySize);
  if (row) return { minMinutes: row.minMinutes, maxMinutes: row.maxMinutes, source: 'party_size' };
  return { minMinutes: settings.defaultStayMinutes, maxMinutes: settings.defaultStayMinutes, source: 'default' };
}

/** The duration the system assigns: the maximum of the rule in force. */
export const stayFor = (settings: StaySettings, partySize: number, date?: string, time?: string): number =>
  stayRule(settings, partySize, date, time).maxMinutes;

/**
 * The shortest stay a new booking would get at this date and time, over
 * party sizes 1 to the largest table (at least 2): free gaps shorter than
 * this plus the turn time can take no booking (optimizer block B19,
 * fragmentation KPI block B21b).
 */
export function shortestStay(settings: StaySettings, largestTable: number, date: string, time: string): number {
  let shortest = Number.POSITIVE_INFINITY;
  for (let party = 1; party <= Math.max(2, largestTable); party++) {
    shortest = Math.min(shortest, stayFor(settings, party, date, time));
  }
  return shortest;
}

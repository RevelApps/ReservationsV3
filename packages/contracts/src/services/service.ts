import { z } from 'zod';

/**
 * Services, channel policy, date exceptions, service settings and the
 * operational day (block B09; SVC-001..007; PRODUCT-DECISIONS §1–3, §5, §7;
 * ADR 0016; register DR-54). Routes under /orgs/{orgId}/locations/{locationId}:
 *   GET/POST /services · PUT /services/{serviceId}                 settings.modify
 *   GET/POST /service-exceptions · PUT /service-exceptions/{id}    settings.modify
 *   GET/PUT  /service-settings                                     settings.modify
 *   GET      /operational-day?businessDate                         reservation.read
 * Nothing is deleted: services and exceptions are archived (`archived: true`).
 * A service can also be switched off for a while (`active: false`): closed on
 * every channel, still listed and still classifying existing reservations.
 * Explicit modes, never an ambiguous null (PRODUCT-DECISIONS §3).
 */

const Instant = z.iso.datetime({ offset: true });

/** A wall-clock time `HH:MM` (00:00–23:59). */
export const LocalTimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time: HH:MM');
/** A calendar date `YYYY-MM-DD`. */
export const LocalDateString = z.iso.date();

export const Channel = z.enum(['online', 'counter']);
export type Channel = z.infer<typeof Channel>;

const trimmed = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => value === value.trim(), 'no leading or trailing spaces');

/** inherit = the service times · own = own window, clamped to the service · closed. */
export const ChannelPolicy = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('inherit') }),
  z.strictObject({ mode: z.literal('closed') }),
  z.strictObject({ mode: z.literal('own'), from: LocalTimeOfDay, to: LocalTimeOfDay }),
]);
export type ChannelPolicy = z.infer<typeof ChannelPolicy>;

/** inherit = the location's limit (block B12) · own = a number · unlimited. */
export const ServiceCapacity = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('inherit') }),
  z.strictObject({ mode: z.literal('unlimited') }),
  z.strictObject({ mode: z.literal('own'), value: z.int().min(1).max(100_000) }),
]);
export type ServiceCapacity = z.infer<typeof ServiceCapacity>;

const ServiceFields = {
  /** ISO weekday: 1 = Monday … 7 = Sunday. */
  weekday: z.int().min(1).max(7),
  name: trimmed(100),
  /** First arrival. */
  startTime: LocalTimeOfDay,
  /** Last arrival; at or before startTime = on the next calendar day. */
  endTime: LocalTimeOfDay,
  channels: z.strictObject({ online: ChannelPolicy.optional(), counter: ChannelPolicy.optional() }).optional(),
  capacity: ServiceCapacity.optional(),
  sortOrder: z.int().min(0).max(10_000).optional(),
  /** false = temporarily closed on every channel (default true). */
  active: z.boolean().optional(),
  /**
   * ZC item 14 (Zenchef "close a slot online"): arrival times (HH:MM) the
   * online channel does not offer in this service, every week. Left out of a
   * PUT = unchanged; on a create = none. Stored sorted, without duplicates.
   */
  onlineClosedTimes: z.array(LocalTimeOfDay).max(96).optional(),
  /**
   * DR-191 (A): the zones this service may seat guests in; empty = every zone.
   * On update, leaving it out keeps the stored set.
   */
  zoneIds: z.array(z.uuid()).max(100).optional(),
};

export const CreateServiceRequest = z.strictObject(ServiceFields);
export type CreateServiceRequest = z.infer<typeof CreateServiceRequest>;

/** The full set of editable fields, `archived` and the version last read. */
export const UpdateServiceRequest = z.strictObject({
  ...ServiceFields,
  active: z.boolean(),
  /** true = archived: no longer bookable or listed; still classifies existing reservations. */
  archived: z.boolean(),
  version: z.int().min(1),
});
export type UpdateServiceRequest = z.infer<typeof UpdateServiceRequest>;

export const Service = z.object({
  id: z.uuid(),
  locationId: z.uuid(),
  weekday: z.int(),
  name: z.string(),
  startTime: LocalTimeOfDay,
  endTime: LocalTimeOfDay,
  crossesMidnight: z.boolean(),
  channels: z.object({ online: ChannelPolicy, counter: ChannelPolicy }),
  capacity: ServiceCapacity,
  sortOrder: z.int(),
  active: z.boolean(),
  /** DR-191 (A): the zones this service may seat guests in, sorted; empty = every zone. */
  zoneIds: z.array(z.uuid()),
  archived: z.boolean(),
  version: z.int(),
  createdAt: Instant,
  updatedAt: Instant,
  archivedAt: Instant.nullable(),
  /** ZC item 14: the arrival times closed online every week (optional for older readers). */
  onlineClosedTimes: z.array(LocalTimeOfDay).optional(),
});
export type Service = z.infer<typeof Service>;

export const ServiceList = z.object({ items: z.array(Service) });
export type ServiceList = z.infer<typeof ServiceList>;

const Flag = z.enum(['true', 'false']).transform((value) => value === 'true');

export const ServiceListQuery = z.strictObject({ includeArchived: Flag.optional() });
export type ServiceListQuery = z.infer<typeof ServiceListQuery>;

/** Per service of an amend exception; a service not listed is closed that day. */
export const ExceptionShift = z.discriminatedUnion('mode', [
  z.strictObject({ serviceId: z.uuid(), mode: z.literal('inherit') }),
  z.strictObject({ serviceId: z.uuid(), mode: z.literal('closed') }),
  z.strictObject({ serviceId: z.uuid(), mode: z.literal('override'), from: LocalTimeOfDay, to: LocalTimeOfDay }),
]);
export type ExceptionShift = z.infer<typeof ExceptionShift>;

const ExceptionFields = {
  kind: z.enum(['close', 'amend']),
  dateFrom: LocalDateString,
  dateTo: LocalDateString,
  /** Which channels the exception applies to (at least one). */
  online: z.boolean(),
  counter: z.boolean(),
  reason: z.string().max(500).nullable().optional(),
  /** Only for `amend`. */
  shifts: z.array(ExceptionShift).max(50).optional(),
  /**
   * FEAT-024 P8 (DR-161 s): a closure as in the prototype — its description,
   * an optional part of the day it closes (closed from–to on each day of the
   * period; null = the whole day; only for `close`, the end after the start),
   * a notice on the booking widget with its own text, and a team note. Left
   * out of a request: none, whole day, no notice.
   */
  name: z.string().trim().min(1).max(100).nullable().optional(),
  closedFrom: LocalTimeOfDay.nullable().optional(),
  closedTo: LocalTimeOfDay.nullable().optional(),
  widgetNotice: z.boolean().optional(),
  guestText: z.string().max(500).nullable().optional(),
  note: z.string().max(1000).nullable().optional(),
};

export const CreateServiceExceptionRequest = z.strictObject(ExceptionFields);
export type CreateServiceExceptionRequest = z.infer<typeof CreateServiceExceptionRequest>;

export const UpdateServiceExceptionRequest = z.strictObject({
  ...ExceptionFields,
  /** true = archived: no longer in force. */
  archived: z.boolean(),
  version: z.int().min(1),
});
export type UpdateServiceExceptionRequest = z.infer<typeof UpdateServiceExceptionRequest>;

export const ServiceException = z.object({
  id: z.uuid(),
  locationId: z.uuid(),
  kind: z.enum(['close', 'amend']),
  dateFrom: LocalDateString,
  dateTo: LocalDateString,
  online: z.boolean(),
  counter: z.boolean(),
  reason: z.string().nullable(),
  shifts: z.array(ExceptionShift),
  name: z.string().nullable(),
  closedFrom: LocalTimeOfDay.nullable(),
  closedTo: LocalTimeOfDay.nullable(),
  widgetNotice: z.boolean(),
  guestText: z.string().nullable(),
  note: z.string().nullable(),
  archived: z.boolean(),
  version: z.int(),
  createdAt: Instant,
  updatedAt: Instant,
});
export type ServiceException = z.infer<typeof ServiceException>;

export const ServiceExceptionList = z.object({ items: z.array(ServiceException) });
export type ServiceExceptionList = z.infer<typeof ServiceExceptionList>;

/** Exceptions overlapping a date range (default: from today on); archived ones only on request. */
export const ServiceExceptionQuery = z.strictObject({
  from: LocalDateString.optional(),
  to: LocalDateString.optional(),
  includeArchived: Flag.optional(),
});
export type ServiceExceptionQuery = z.infer<typeof ServiceExceptionQuery>;

const Minutes = z.int().min(15).max(720);

export const StayPartyRule = z.strictObject({
  partySize: z.int().min(1).max(100),
  minMinutes: Minutes,
  maxMinutes: Minutes,
});
export type StayPartyRule = z.infer<typeof StayPartyRule>;

/** A party size on chosen weekdays (empty = every day) and an optional time window (may pass midnight). */
export const StayCustomRule = z.strictObject({
  partySize: z.int().min(1).max(100),
  weekdays: z.array(z.int().min(1).max(7)).max(7),
  from: LocalTimeOfDay.nullable(),
  to: LocalTimeOfDay.nullable(),
  minMinutes: Minutes,
  maxMinutes: Minutes,
});
export type StayCustomRule = z.infer<typeof StayCustomRule>;

const SettingsFields = {
  /** Stay for a party size without its own rule (SVC-007). */
  defaultStayMinutes: Minutes,
  /** Turn time: the table stays occupied this long after a stay. */
  turnMinutes: z.int().min(0).max(240),
  /** Seated guests are checked out this long after their planned end; 0 = off. */
  autoCheckoutMinutes: z.int().min(0).max(720),
  partySizeRules: z.array(StayPartyRule).max(100),
  customRules: z.array(StayCustomRule).max(200),
};

/** PUT body: everything, plus the version last read (0 while the location still has the defaults). */
export const UpdateServiceSettingsRequest = z.strictObject({ ...SettingsFields, version: z.int().min(0) });
export type UpdateServiceSettingsRequest = z.infer<typeof UpdateServiceSettingsRequest>;

export const ServiceSettings = z.object({ locationId: z.uuid(), ...SettingsFields, version: z.int().min(0) });
export type ServiceSettings = z.infer<typeof ServiceSettings>;

export const OperationalDayQuery = z.strictObject({ businessDate: LocalDateString.optional() });
export type OperationalDayQuery = z.infer<typeof OperationalDayQuery>;

/** Where a channel window comes from (precedence: exception → week policy → service times). */
export const WindowSource = z.enum(['exception', 'policy', 'service', 'inactive']);

export const ChannelWindow = z.object({
  open: z.boolean(),
  /** Local wall clock of the first and last arrival on this channel; null when closed. */
  from: LocalTimeOfDay.nullable(),
  to: LocalTimeOfDay.nullable(),
  fromAt: Instant.nullable(),
  toAt: Instant.nullable(),
  source: WindowSource,
  /** The configured window was cut back to the service times. */
  clamped: z.boolean(),
});
export type ChannelWindow = z.infer<typeof ChannelWindow>;

export const OperationalService = z.object({
  serviceId: z.uuid(),
  /** serviceDay|serviceId — the identity of this operational service (PRODUCT-DECISIONS §1). */
  serviceKey: z.string(),
  name: z.string(),
  startTime: LocalTimeOfDay,
  endTime: LocalTimeOfDay,
  crossesMidnight: z.boolean(),
  /** UTC instants of the first and last arrival. */
  startsAt: Instant,
  endsAt: Instant,
  capacity: ServiceCapacity,
  channels: z.object({ online: ChannelWindow, counter: ChannelWindow }),
  /** Both channels closed: nobody may book, existing reservations keep this service. */
  closed: z.boolean(),
  exceptionIds: z.array(z.uuid()),
});
export type OperationalService = z.infer<typeof OperationalService>;

export const OperationalDay = z.object({
  locationId: z.uuid(),
  timeZone: z.string(),
  businessDate: LocalDateString,
  weekday: z.int(),
  /** The location's current business date (its own zone, never the server's). */
  today: LocalDateString,
  /** Ordered by start (earliest start, shortest, id). Archived services are left out; inactive ones are closed. */
  services: z.array(OperationalService),
  /**
   * FEAT-024 P2: what the time matrix draws — the turn time after each live
   * stay (the hatched stripe) and the arrival slot step (its column width).
   * Optional for older answers; the screen falls back to 0 and 15.
   */
  turnMinutes: z.int().min(0).max(240).optional(),
  slotMinutes: z.int().min(1).max(60).optional(),
});
export type OperationalDay = z.infer<typeof OperationalDay>;

/**
 * FEAT-024 P3: the Week and Month views of Bookings (prototype `dagCijfers`):
 * per business date the live reservations (confirmed and requests), guests,
 * the peak occupancy against the location's seats, the counts per service
 * and a closure notice. At most 42 days (six weeks of a month grid).
 */
export const DaySummaryQuery = z
  .strictObject({ from: LocalDateString, to: LocalDateString })
  .refine((q) => q.from <= q.to, { message: 'from ≤ to', path: ['to'] });
export type DaySummaryQuery = z.infer<typeof DaySummaryQuery>;

export const DaySummary = z.object({
  businessDate: LocalDateString,
  /** A service runs on the day (closed services do not count), or there are bookings anyway. */
  open: z.boolean(),
  reservations: z.int().min(0),
  guests: z.int().min(0),
  /** Highest share of the seats in use at one moment (every 30 minutes), 0–100. */
  peakPct: z.int().min(0).max(100),
  /** In service order; `name: null` are the bookings outside every service. */
  services: z.array(z.object({ name: z.string().nullable(), reservations: z.int(), guests: z.int() })),
  /** The reason of a closing exception on the day, or null. */
  notice: z.string().nullable(),
});
export type DaySummary = z.infer<typeof DaySummary>;
export const DaySummaryList = z.object({ items: z.array(DaySummary), today: LocalDateString });
export type DaySummaryList = z.infer<typeof DaySummaryList>;

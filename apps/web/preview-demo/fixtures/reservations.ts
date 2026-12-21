/**
 * DEMO ONLY — today's bookings, the floor and the services of the clickable
 * preview, so Today, Bookings and the reservation editor load. Two of today's
 * bookings in Utrecht carry a card: a reserved package (the editor shows the
 * gift card line with Inwisselen / Vrijgeven) and a gift card noted on the
 * booking. Every other day is quiet.
 */
import {
  ATTACHMENT_LIMITS,
  DayStrip,
  DaySummaryList,
  Floor,
  type Floor as FloorType,
  OperationalDay,
  type OperationalDay as OperationalDayType,
  Reservation as ReservationSchema,
  type Reservation,
  ReservationList,
  ReservationResult,
  ReservationTypeList,
  type ReservationType,
  TodayOverview,
} from '@guestit/contracts';
import { type Ctx, error, ok, route, SEG, type Route } from '../router';
import { persisted } from '../store';
import {
  addDays,
  demoId,
  freshId,
  instant,
  LOC_AMERSFOORT,
  LOC_UTRECHT,
  nowIso,
  relAt,
  RES_NOTED,
  RES_PACKAGE,
  RT_CHEF,
  RT_DINER,
  RT_KERST,
  today,
  TZ,
  weekday,
} from './ids';

const CREATED = '2025-03-01T09:00:00.000Z';
const audit = { version: 1, createdAt: CREATED, updatedAt: CREATED, archivedAt: null, archived: false };

const zoneId = (loc: string, n: number) => demoId(loc === LOC_UTRECHT ? 0x20 : 0x21, n);
const tableId = (loc: string, n: number) => demoId(loc === LOC_UTRECHT ? 0x30 : 0x31, n);

export function floor(locationId: string, date: string): FloorType {
  const zones = [
    { n: 1, name: 'Restaurant' },
    { n: 2, name: 'Serre' },
  ];
  const tables = [
    { n: 1, zone: 1, label: '1', seats: 2 },
    { n: 2, zone: 1, label: '2', seats: 2 },
    { n: 3, zone: 1, label: '3', seats: 4 },
    { n: 4, zone: 1, label: '4', seats: 4 },
    { n: 5, zone: 1, label: '5', seats: 6 },
    { n: 6, zone: 2, label: 'S1', seats: 2 },
    { n: 7, zone: 2, label: 'S2', seats: 4 },
    { n: 8, zone: 2, label: 'S3', seats: 8 },
  ];
  return {
    locationId,
    timeZone: TZ,
    date,
    zones: zones.map((z) => ({
      id: zoneId(locationId, z.n),
      locationId,
      name: z.name,
      onlineBookable: true,
      priority: 0,
      overbookPct: 0,
      bookingMode: 'instant' as const,
      sortOrder: z.n - 1,
      ...audit,
    })),
    tables: tables.map((t) => ({
      id: tableId(locationId, t.n),
      locationId,
      zoneId: zoneId(locationId, t.zone),
      label: t.label,
      seats: t.seats,
      minParty: 1,
      shape: 'square' as const,
      priority: 0,
      onlineBookable: true,
      excluded: false,
      attributes: [],
      sortOrder: t.n - 1,
      ...audit,
    })),
    combinations: [],
    blocks: [],
  } as FloorType;
}

const serviceId = (loc: string, n: number) => demoId(loc === LOC_UTRECHT ? 0x80 : 0x81, n);

export function operationalDay(locationId: string, date: string): OperationalDayType {
  const window = (from: string, to: string) => ({
    open: true,
    from,
    to,
    fromAt: instant(date, from),
    toAt: instant(date, to),
    source: 'service' as const,
    clamped: false,
  });
  const service = (n: number, name: string, startTime: string, endTime: string) => ({
    serviceId: serviceId(locationId, n),
    serviceKey: `${date}|${serviceId(locationId, n)}`,
    name,
    startTime,
    endTime,
    crossesMidnight: false,
    startsAt: instant(date, startTime),
    endsAt: instant(date, endTime),
    capacity: { mode: 'inherit' as const },
    channels: { online: window(startTime, endTime), counter: window(startTime, endTime) },
    closed: false,
    exceptionIds: [],
  });
  return {
    locationId,
    timeZone: TZ,
    businessDate: date,
    weekday: weekday(date),
    today: today(),
    services: [service(1, 'Lunch', '12:00', '15:00'), service(2, 'Diner', '17:00', '22:30')],
  };
}

// ── Reservations ───────────────────────────────────────────────────────────

interface Booking {
  id: string;
  loc: string;
  time: string;
  pax: number;
  table: number | null;
  name: string;
  phone: string;
  email?: string;
  type?: string;
  note?: string;
  occasion?: string;
  visit?: Reservation['visitStatus'];
  source?: Reservation['source'];
}

function makeReservation(b: Booking, date: string): Reservation {
  const startAt = instant(date, b.time);
  const seatId = b.table === null ? null : tableId(b.loc, b.table);
  const zone = b.table !== null && b.table >= 6 ? 2 : 1;
  const visit = b.visit ?? 'expected';
  return {
    id: b.id,
    locationId: b.loc,
    date,
    time: b.time,
    startAt,
    businessDate: date,
    timeZone: TZ,
    durationMinutes: b.pax > 4 ? 150 : 120,
    partySize: b.pax,
    zoneId: zoneId(b.loc, zone),
    seatId,
    assignment: seatId ? { id: freshId(0x5a), state: 'final', locked: false, origin: 'staff' } : null,
    requiredAttributes: [],
    preferredAttributes: [],
    bookingStatus: 'confirmed',
    visitStatus: visit,
    arrivedAt: visit === 'expected' ? null : startAt,
    seatedAt: visit === 'seated' || visit === 'done' ? startAt : null,
    leftAt: null,
    channel: b.source === 'widget' ? 'online' : 'counter',
    source: b.source ?? 'phone',
    sourceDetail: null,
    transferred: false,
    guestBlocked: false,
    guestId: null,
    guest: { name: b.name, email: b.email ?? null, phone: b.phone },
    language: 'nl',
    occasion: b.occasion ?? null,
    note: b.note ?? null,
    tags: [],
    reservationTypeId: b.type ?? null,
    offerId: null,
    phaseId: null,
    deposit: { status: 'none', amount: null, currency: null },
    noShowAt: null,
    noShowFee: null,
    invoiceDetails: null,
    hasInvoiceDetails: false,
    attachmentCount: 0,
    experience: null,
    hasExperience: false,
    experienceIssued: false,
    version: 1,
    createdAt: relAt(-5, '18:12'),
    updatedAt: relAt(-5, '18:12'),
    cancelledAt: null,
  };
}

function seedToday(): Reservation[] {
  const date = today();
  const bookings: Booking[] = [
    {
      id: demoId(0x5e, 10),
      loc: LOC_UTRECHT,
      time: '12:30',
      pax: 2,
      table: 1,
      name: 'Marloes Kuipers',
      phone: '+31 6 1234 5678',
      visit: 'done',
    },
    {
      id: demoId(0x5e, 11),
      loc: LOC_UTRECHT,
      time: '17:30',
      pax: 4,
      table: 3,
      name: 'Familie Jansen',
      phone: '+31 6 2345 6789',
      type: RT_DINER,
    },
    {
      id: RES_NOTED,
      loc: LOC_UTRECHT,
      time: '18:30',
      pax: 2,
      table: 2,
      name: 'Sanne Vermeer',
      phone: '+31 6 3456 7890',
      email: 'sanne.vermeer@example.invalid',
      source: 'widget',
      note: 'Betaalt (deels) met een cadeaubon.',
    },
    {
      id: RES_PACKAGE,
      loc: LOC_UTRECHT,
      time: '19:00',
      pax: 2,
      table: 6,
      name: 'Hanna Willemsen',
      phone: '+31 6 4567 8901',
      email: 'hanna.willemsen@example.invalid',
      type: RT_CHEF,
      occasion: 'Jubileum',
      source: 'widget',
      note: 'Geboekt met het arrangement Chef’s menu met wijn voor twee.',
    },
    {
      id: demoId(0x5e, 12),
      loc: LOC_UTRECHT,
      time: '19:30',
      pax: 6,
      table: 5,
      name: 'Bedrijfsuitje Van Dijk',
      phone: '+31 30 765 4321',
      type: RT_DINER,
    },
    {
      id: demoId(0x5e, 13),
      loc: LOC_UTRECHT,
      time: '20:00',
      pax: 3,
      table: null,
      name: 'Pieter de Wit',
      phone: '+31 6 5678 9012',
    },
    {
      id: demoId(0x5e, 20),
      loc: LOC_AMERSFOORT,
      time: '18:00',
      pax: 2,
      table: 2,
      name: 'Rik Brouwer',
      phone: '+31 6 6789 0123',
    },
    {
      id: demoId(0x5e, 21),
      loc: LOC_AMERSFOORT,
      time: '19:15',
      pax: 4,
      table: 3,
      name: 'Familie Meijer',
      phone: '+31 6 7890 1234',
    },
  ];
  return bookings.map((b) => makeReservation(b, date));
}

const state = persisted<{ date: string; items: Reservation[] }>('reservations', () => ({
  date: today(),
  items: seedToday(),
}));
// A tab kept open past midnight: the bookings move along to the new today.
if (state.date !== today()) {
  state.date = today();
  state.items.splice(0, state.items.length, ...seedToday());
}

const at = (locationId: string, date: string) =>
  state.items
    .filter((r) => r.locationId === locationId && r.businessDate === date)
    .sort((a, b) => a.startAt.localeCompare(b.startAt));

const live = (r: Reservation) => r.bookingStatus !== 'cancelled';

/** A booking made on the public page lands in Bookings (same tab). */
export function addPublicReservation(input: {
  id: string;
  locationId: string;
  date: string;
  time: string;
  pax: number;
  name: string;
  email: string;
  phone: string | null;
  typeId: string | null;
  note: string | null;
}) {
  const made = makeReservation(
    {
      id: input.id,
      loc: input.locationId,
      time: input.time,
      pax: input.pax,
      table: null,
      name: input.name,
      phone: input.phone ?? '',
      email: input.email,
      source: 'widget',
      ...(input.typeId ? { type: input.typeId } : {}),
      ...(input.note ? { note: input.note } : {}),
    },
    input.date,
  );
  made.createdAt = nowIso();
  made.updatedAt = made.createdAt;
  state.items.push(made);
}

// ── Reservation types ──────────────────────────────────────────────────────

const type = (id: string, name: string, colour: string, position: number, usage: number): ReservationType => ({
  id,
  name,
  colour,
  active: true,
  translations: {},
  availability: { zoneIds: [], days: [] },
  visibility: 'public',
  position,
  usage,
  version: 1,
});

export const RESERVATION_TYPES: ReservationType[] = [
  type(RT_DINER, 'Diner', '#5B7290', 0, 214),
  type(RT_CHEF, 'Chef’s menu', '#2F4B3A', 1, 37),
  type(RT_KERST, 'Kerst', '#8C2F39', 2, 9),
];

// ── Handlers ───────────────────────────────────────────────────────────────

function reservations(ctx: Ctx) {
  const locationId = ctx.params[1]!;
  const date = ctx.query.get('businessDate');
  const from = ctx.query.get('from');
  const to = ctx.query.get('to');
  let items = date
    ? at(locationId, date)
    : state.items.filter(
        (r) => r.locationId === locationId && r.businessDate >= (from ?? '') && r.businessDate <= (to ?? '9999'),
      );
  if (ctx.query.get('unassigned') === 'true') items = items.filter((r) => live(r) && r.seatId === null);
  const q = ctx.query.get('q')?.toLowerCase();
  if (q) items = items.filter((r) => (r.guest?.name ?? '').toLowerCase().includes(q));
  return ok({ items });
}

function findReservation(id: string) {
  return state.items.find((r) => r.id === id);
}

function touch(r: Reservation) {
  r.version += 1;
  r.updatedAt = nowIso();
}

function visit(ctx: Ctx) {
  const r = findReservation(ctx.params[2]!);
  if (!r) return error(404, 'NOT_FOUND');
  const next = (ctx.body as { visitStatus?: Reservation['visitStatus'] } | undefined)?.visitStatus ?? r.visitStatus;
  r.visitStatus = next;
  const now = nowIso();
  if (next !== 'expected') r.arrivedAt ??= now;
  if (next === 'seated') r.seatedAt ??= now;
  if (next === 'done') r.leftAt ??= now;
  touch(r);
  return ok(r);
}

function cancel(ctx: Ctx) {
  const r = findReservation(ctx.params[2]!);
  if (!r) return error(404, 'NOT_FOUND');
  r.bookingStatus = 'cancelled';
  r.cancelledAt = nowIso();
  touch(r);
  return ok(r);
}

function update(ctx: Ctx) {
  const r = findReservation(ctx.params[2]!);
  if (!r) return error(404, 'NOT_FOUND');
  const patch = ((ctx.body as { patch?: Record<string, unknown> } | undefined)?.patch ?? {}) as Record<string, unknown>;
  for (const field of ['partySize', 'note', 'occasion', 'tags', 'reservationTypeId', 'language', 'durationMinutes']) {
    if (field in patch) (r as Record<string, unknown>)[field] = patch[field];
  }
  if (patch.guest && typeof patch.guest === 'object') r.guest = { ...r.guest!, ...(patch.guest as object) };
  touch(r);
  return ok({ reservation: r, overridden: [] });
}

function todayOverview(ctx: Ctx) {
  const locationId = ctx.params[1]!;
  const date = ctx.query.get('date') ?? today();
  const items = at(locationId, date).filter(live);
  const byTime = [];
  for (let minutes = 12 * 60; minutes <= 22 * 60 + 30; minutes += 30) {
    const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    const guests = items
      .filter((r) => {
        const [h, m] = r.time.split(':').map(Number) as [number, number];
        const start = h * 60 + m;
        return start <= minutes && minutes < start + r.durationMinutes;
      })
      .reduce((sum, r) => sum + r.partySize, 0);
    byTime.push({ time, guests });
  }
  const guests = items.reduce((sum, r) => sum + r.partySize, 0);
  return ok({
    date,
    comparedWith: addDays(date, -7),
    figures: { reservations: items.length, guests, occupancy: guests / 64, noShows: 0 },
    previous: { reservations: 7, guests: 19, occupancy: 0.3, noShows: 1 },
    seats: 32,
    byTime,
  });
}

function dayStrip(ctx: Ctx) {
  const locationId = ctx.params[1]!;
  const from = ctx.query.get('from') ?? today();
  return ok({
    from,
    today: today(),
    days: Array.from({ length: 14 }, (_, i) => {
      const date = addDays(from, i);
      const items = at(locationId, date).filter(live);
      return { date, reservations: items.length, guests: items.reduce((s, r) => s + r.partySize, 0), closed: false };
    }),
  });
}

function daySummary(ctx: Ctx) {
  const locationId = ctx.params[1]!;
  const from = ctx.query.get('from') ?? today();
  const to = ctx.query.get('to') ?? from;
  const items = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const day = at(locationId, date).filter(live);
    const guests = day.reduce((s, r) => s + r.partySize, 0);
    items.push({
      businessDate: date,
      open: true,
      reservations: day.length,
      guests,
      peakPct: Math.min(100, Math.round((guests / 32) * 100)),
      services: day.length
        ? [
            { name: 'Lunch', reservations: day.filter((r) => r.time < '15:00').length, guests: 0 },
            { name: 'Diner', reservations: day.filter((r) => r.time >= '17:00').length, guests },
          ]
        : [],
      notice: null,
    });
    if (items.length > 62) break;
  }
  return ok({ items, today: today() });
}

const LOC = `/orgs/${SEG}/locations/${SEG}`;

export const reservationRoutes: Route[] = [
  route(
    'GET',
    `${LOC}/operational-day`,
    (ctx) => ok(operationalDay(ctx.params[1]!, ctx.query.get('businessDate') ?? today())),
    OperationalDay,
  ),
  route('GET', `${LOC}/floor`, (ctx) => ok(floor(ctx.params[1]!, ctx.query.get('date') ?? today())), Floor),
  route('GET', `${LOC}/reservations`, reservations, ReservationList),
  route('GET', `${LOC}/reservations/guest/${SEG}`, () => ok({ items: [] }), ReservationList),
  route('PATCH', `${LOC}/reservations/${SEG}`, update, ReservationResult),
  route('POST', `${LOC}/reservations/${SEG}/visit`, visit, ReservationSchema),
  route('POST', `${LOC}/reservations/${SEG}/cancel`, cancel, ReservationSchema),
  route('GET', `${LOC}/reservations/${SEG}/attachments`, () =>
    ok({ items: [], limits: ATTACHMENT_LIMITS, locationBytes: 0 }),
  ),
  route('GET', `${LOC}/reservations/${SEG}/agreements`, () => ok({ items: [] })),
  route('GET', `${LOC}/reservations/${SEG}/reminder`, () =>
    ok({ planned: true, sms: false, daysAhead: 1, minDays: 0, enabled: true }),
  ),
  route(
    'GET',
    `${LOC}/reservation-types`,
    (ctx) => ok({ items: ctx.params[1] === LOC_AMERSFOORT ? [] : RESERVATION_TYPES }),
    ReservationTypeList,
  ),
  route('GET', `${LOC}/today`, todayOverview, TodayOverview),
  route('GET', `${LOC}/day-strip`, dayStrip, DayStrip),
  route('GET', `${LOC}/day-summary`, daySummary, DaySummaryList),
  route('GET', `${LOC}/waitlist`, () => ok({ items: [] })),
];

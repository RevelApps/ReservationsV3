import type { Floor, OperationalDay, Reservation, WaitlistEntry } from '@guestit/contracts';
import { LOC_A } from './ids';

/**
 * A restaurant for the B17 screen tests, like the api's capacity fixture:
 * Europe/Amsterdam; zones Kamer (K1, K2: 4 seats) and Serre (S1, S2: 2 seats,
 * S1+S2: 4); on Tuesday 22 September 2026 dinner 17:00–22:00 and a late
 * service 21:30–01:00 that runs past midnight.
 */
export const DATE = '2026-09-22';
const NOW = '2026-09-20T10:00:00.000Z';
const id = (n: number) => `0192f0a0-0000-7000-8000-${String(n).padStart(12, '0')}`;

export const ZONE_KAMER = id(901);
export const ZONE_SERRE = id(902);
export const K1 = id(911);
export const K2 = id(912);
export const S1 = id(913);
export const S2 = id(914);
export const DUO = id(915);

const audit = { version: 1, createdAt: NOW, updatedAt: NOW, archivedAt: null, archived: false };

export function floor(): Floor {
  const table = (tid: string, zoneId: string, label: string, seats: number, sortOrder: number) => ({
    id: tid,
    locationId: LOC_A,
    zoneId,
    label,
    seats,
    minParty: 1,
    shape: 'square' as const,
    priority: 0,
    onlineBookable: true,
    excluded: false,
    attributes: [],
    sortOrder,
    ...audit,
  });
  return {
    locationId: LOC_A,
    timeZone: 'Europe/Amsterdam',
    date: DATE,
    zones: [
      {
        id: ZONE_KAMER,
        locationId: LOC_A,
        name: 'Kamer',
        onlineBookable: true,
        priority: 0,
        overbookPct: 0,
        bookingMode: 'instant' as const,
        sortOrder: 0,
        ...audit,
      },
      {
        id: ZONE_SERRE,
        locationId: LOC_A,
        name: 'Serre',
        onlineBookable: true,
        priority: 0,
        overbookPct: 0,
        bookingMode: 'instant' as const,
        sortOrder: 1,
        ...audit,
      },
    ],
    tables: [
      table(K1, ZONE_KAMER, 'K1', 4, 0),
      table(K2, ZONE_KAMER, 'K2', 4, 1),
      table(S1, ZONE_SERRE, 'S1', 2, 0),
      table(S2, ZONE_SERRE, 'S2', 2, 1),
    ],
    combinations: [
      {
        id: DUO,
        locationId: LOC_A,
        zoneId: ZONE_SERRE,
        name: 'S1+S2',
        tableIds: [S1, S2],
        seats: 4,
        minParty: 1,
        priority: 0,
        onlineBookable: true,
        ...audit,
      },
    ],
    blocks: [],
  } as Floor;
}

const window = (from: string, to: string, fromAt: string, toAt: string) => ({
  open: true,
  from,
  to,
  fromAt,
  toAt,
  source: 'service' as const,
  clamped: false,
});
const dinner = window('17:00', '22:00', '2026-09-22T15:00:00.000Z', '2026-09-22T20:00:00.000Z');
const late = window('21:30', '01:00', '2026-09-22T19:30:00.000Z', '2026-09-22T23:00:00.000Z');

export function operationalDay(): OperationalDay {
  return {
    locationId: LOC_A,
    timeZone: 'Europe/Amsterdam',
    businessDate: DATE,
    weekday: 2,
    today: '2026-09-20',
    services: [
      {
        serviceId: id(801),
        serviceKey: `${DATE}|${id(801)}`,
        name: 'Diner',
        startTime: '17:00',
        endTime: '22:00',
        crossesMidnight: false,
        startsAt: '2026-09-22T15:00:00.000Z',
        endsAt: '2026-09-22T20:00:00.000Z',
        capacity: { mode: 'inherit' as const },
        channels: { online: dinner, counter: dinner },
        closed: false,
        exceptionIds: [],
      },
      {
        serviceId: id(802),
        serviceKey: `${DATE}|${id(802)}`,
        name: 'Laat',
        startTime: '21:30',
        endTime: '01:00',
        crossesMidnight: true,
        startsAt: '2026-09-22T19:30:00.000Z',
        endsAt: '2026-09-22T23:00:00.000Z',
        capacity: { mode: 'own' as const, value: 100 },
        channels: { online: late, counter: late },
        closed: false,
        exceptionIds: [],
      },
    ],
  };
}

/** A confirmed reservation; `time` is local (Europe/Amsterdam, UTC+2 in September). */
export function reservation(n: number, overrides: Partial<Reservation> = {}): Reservation {
  const time = overrides.time ?? '19:00';
  const date = overrides.date ?? DATE;
  const [h, m] = time.split(':').map(Number) as [number, number];
  const start = new Date(`${date}T00:00:00.000Z`);
  start.setUTCHours(h - 2, m);
  // A table means an active assignment (block B18): final and chosen by staff unless the test says otherwise.
  const seatId = overrides.seatId === undefined ? K1 : overrides.seatId;
  const assignment =
    overrides.assignment !== undefined
      ? overrides.assignment
      : seatId
        ? { id: id(5000 + n), state: 'final' as const, locked: false, origin: 'staff' as const }
        : null;
  return {
    id: id(n),
    locationId: LOC_A,
    date,
    time,
    startAt: start.toISOString(),
    businessDate: DATE,
    timeZone: 'Europe/Amsterdam',
    durationMinutes: 105,
    partySize: 2,
    zoneId: ZONE_KAMER,
    requiredAttributes: [],
    preferredAttributes: [],
    bookingStatus: 'confirmed',
    visitStatus: 'expected',
    arrivedAt: null,
    seatedAt: null,
    leftAt: null,
    channel: 'counter',
    source: 'phone',
    sourceDetail: null,
    transferred: false,
    guestBlocked: false,
    guestId: null,
    guest: { name: `Gast ${n}`, email: null, phone: '+31612345678' },
    language: 'nl',
    occasion: null,
    note: null,
    tags: [],
    reservationTypeId: null,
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
    createdAt: NOW,
    updatedAt: NOW,
    cancelledAt: null,
    ...overrides,
    ...{ seatId, assignment },
  };
}

export function waitlistEntry(n: number, overrides: Partial<WaitlistEntry> = {}): WaitlistEntry {
  return {
    id: id(n),
    locationId: LOC_A,
    businessDate: DATE,
    name: `Wachter ${n}`,
    phone: '+31612345678',
    email: null,
    language: 'nl',
    partySize: 2,
    wantedTime: '19:30',
    quotedMinutes: null,
    priority: 'normal',
    note: null,
    status: 'waiting',
    offer: null,
    reservationId: null,
    version: 1,
    createdAt: '2026-09-22T17:00:00.000Z',
    closedAt: null,
    ...overrides,
  };
}

export const ALL_PERMISSIONS = [
  'location.read',
  'reservation.read',
  'reservation.create',
  'reservation.modify',
  'reservation.cancel',
  'reservation.service',
  'reservation.overbook',
  'table.assign',
  'table.lock',
  'audit.read',
  'settings.modify',
];
export const FLOOR_STAFF = ['location.read', 'reservation.read', 'reservation.service', 'guest.read'];

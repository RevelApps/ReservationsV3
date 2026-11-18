import { Floor, Me, OperationalDay, Reservation, WaitlistEntry } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { LOC_A, me, ORG } from '../../test/harness';
import {
  DATE,
  DUO,
  floor,
  K1,
  K2,
  operationalDay,
  reservation,
  S1,
  waitlistEntry,
  ZONE_KAMER,
  ZONE_SERRE,
} from '../../test/reservation-fixtures';
import { permissionsAt } from '../../lib/session/permissions';
import {
  activeFilterCount,
  filterReservations,
  isNextDay,
  matrixWindow,
  NO_FILTERS,
  nextVisit,
  packLanes,
  seatChoices,
  seatIndex,
  serviceIndexOf,
  snap,
  timeOptions,
  totals,
  wallClock,
} from './model';

// Block B17: the pure part of the reservation screens.

describe('the fixtures match the contracts', () => {
  it('parse with the Zod schemas the app uses', () => {
    expect(() => Floor.parse(floor())).not.toThrow();
    expect(() => OperationalDay.parse(operationalDay())).not.toThrow();
    expect(() => Reservation.parse(reservation(1))).not.toThrow();
    expect(() => WaitlistEntry.parse(waitlistEntry(1))).not.toThrow();
    expect(reservation(1, { time: '20:30' }).startAt).toBe('2026-09-22T18:30:00.000Z');
  });
});

describe('services and the day after (acceptance 4)', () => {
  const day = operationalDay();

  it('an arrival belongs to the first service that holds it; after midnight is still the late service', () => {
    expect(serviceIndexOf(reservation(1, { time: '19:00' }), day)).toBe(0);
    expect(serviceIndexOf(reservation(2, { time: '21:45' }), day)).toBe(0);
    const late = reservation(3, { date: '2026-09-23', time: '00:30' });
    expect(serviceIndexOf(late, day)).toBe(1);
    expect(isNextDay(late)).toBe(true);
    expect(isNextDay(reservation(4))).toBe(false);
    expect(serviceIndexOf(reservation(5, { time: '15:00' }), day)).toBe(-1);
  });

  it('time options run through both services, past midnight on the next calendar date, every 15 minutes', () => {
    const options = timeOptions(day, DATE);
    expect(options[0]).toEqual({ date: DATE, time: '17:00', nextDay: false });
    expect(options.at(-1)).toEqual({ date: '2026-09-23', time: '01:00', nextDay: true });
    expect(options.filter((o) => o.time === '21:45')).toHaveLength(1);
    expect(options.find((o) => o.time === '00:15')).toEqual({ date: '2026-09-23', time: '00:15', nextDay: true });
  });

  it('keeps the current value even outside every service, so editing never moves a booking by itself', () => {
    const options = timeOptions(day, DATE, { date: DATE, time: '15:10', nextDay: false });
    expect(options[0]).toEqual({ date: DATE, time: '15:10', nextDay: false });
  });
});

describe('search and filters', () => {
  const seats = seatIndex(floor());
  const rows = [
    reservation(1, {
      time: '20:00',
      guest: { name: 'De Vries', email: 'devries@example.test', phone: '+31611112222' },
    }),
    reservation(2, { time: '18:00', seatId: null, zoneId: ZONE_SERRE }),
    reservation(3, { time: '19:00', seatId: K2, bookingStatus: 'cancelled' }),
    reservation(4, { time: '19:30', seatId: DUO, zoneId: ZONE_SERRE, occasion: 'Verjaardag' }),
    reservation(5, { date: '2026-09-23', time: '00:30', seatId: S1, zoneId: ZONE_SERRE }),
  ];
  const day = operationalDay();
  const ids = (filters: Partial<typeof NO_FILTERS>) =>
    filterReservations(rows, { ...NO_FILTERS, ...filters }, seats, day).map((r) => Number(r.id.slice(-3)));

  it('orders by arrival instant: 00:30 the next day comes after the evening', () => {
    expect(ids({})).toEqual([2, 3, 4, 1, 5]);
  });

  it('finds a guest by name, email, table, occasion or phone digits', () => {
    expect(ids({ q: 'vries' })).toEqual([1]);
    expect(ids({ q: 'devries@' })).toEqual([1]);
    expect(ids({ q: 'S1+S2' })).toEqual([4]);
    expect(ids({ q: 'verjaardag' })).toEqual([4]);
    expect(ids({ q: '1111 2222' })).toEqual([1]);
  });

  it('block B31: finds the invoice name and description, and filters on invoice details (FEAT-006 P8)', () => {
    const invoiced = [
      ...rows,
      reservation(6, {
        time: '21:00',
        hasInvoiceDetails: true,
        invoiceDetails: {
          name: 'Panningenevents',
          address: null,
          email: null,
          attn: null,
          vatNumber: 'NL123456789B01',
          kvkNumber: null,
          description: 'Kerstborrel Haton',
        },
      }),
    ];
    const find = (filters: Partial<typeof NO_FILTERS>) =>
      filterReservations(invoiced, { ...NO_FILTERS, ...filters }, seats, day).map((r) => Number(r.id.slice(-3)));
    expect(find({ q: 'panningen' })).toEqual([6]);
    expect(find({ q: 'haton' })).toEqual([6]);
    // Only the name and the description are searched, not the VAT number.
    expect(find({ q: 'NL123456789' })).toEqual([]);
    expect(find({ invoice: true })).toEqual([6]);
    expect(activeFilterCount({ ...NO_FILTERS, invoice: true })).toBe(1);
  });

  it('filters by zone, status, visit, without a table and service', () => {
    expect(ids({ zone: ZONE_SERRE })).toEqual([2, 4, 5]);
    expect(ids({ status: 'cancelled' })).toEqual([3]);
    expect(ids({ unassigned: true })).toEqual([2]);
    expect(ids({ visit: 'expected' })).toEqual([2, 4, 1, 5]);
    expect(ids({ service: 1 })).toEqual([5]);
    expect(ids({ service: 0 })).toEqual([2, 3, 4, 1]);
  });

  it('counts live bookings, their guests and those without a table', () => {
    expect(totals(rows)).toEqual({ reservations: 4, guests: 8, unassigned: 1 });
  });
});

describe('seats', () => {
  it('offers the tables and combinations that fit, smallest first, a table before a combination', () => {
    expect(seatChoices(floor(), 2).map((s) => s.label)).toEqual(['S1', 'S2', 'K1', 'K2', 'S1+S2']);
    expect(seatChoices(floor(), 3).map((s) => s.label)).toEqual(['K1', 'K2', 'S1+S2']);
    expect(seatIndex(floor()).get(DUO)?.tableIds).toEqual([S1, expect.any(String)]);
  });
});

describe('visit steps (RES-006)', () => {
  it('expected → arrived → seated → done; nothing for a request or after leaving', () => {
    expect(nextVisit(reservation(1))).toBe('arrived');
    expect(nextVisit(reservation(1, { visitStatus: 'arrived' }))).toBe('seated');
    expect(nextVisit(reservation(1, { visitStatus: 'seated' }))).toBe('done');
    expect(nextVisit(reservation(1, { visitStatus: 'done' }))).toBeNull();
    expect(nextVisit(reservation(1, { bookingStatus: 'request' }))).toBeNull();
  });
});

describe('the time matrix', () => {
  it('spans the services and every booking in whole hours, in 15-minute columns', () => {
    const window = matrixWindow(operationalDay(), [reservation(1)], { start: 0, end: 0 });
    expect(new Date(window.start).toISOString()).toBe('2026-09-22T15:00:00.000Z');
    expect(new Date(window.end).toISOString()).toBe('2026-09-23T01:00:00.000Z');
    expect(window.columns).toHaveLength(40);
    expect(new Date(snap(window, Date.parse('2026-09-22T17:08:00Z'))).toISOString()).toBe('2026-09-22T17:15:00.000Z');
  });

  it('reads the wall clock of an instant; on the autumn night it says which occurrence it is (ADR 0016)', () => {
    expect(wallClock(Date.parse('2026-09-22T17:30:00Z'), 'Europe/Amsterdam')).toEqual({ date: DATE, time: '19:30' });
    expect(wallClock(Date.parse('2026-10-25T00:30:00Z'), 'Europe/Amsterdam')).toEqual({
      date: '2026-10-25',
      time: '02:30',
      occurrence: 'first',
    });
    expect(wallClock(Date.parse('2026-10-25T01:30:00Z'), 'Europe/Amsterdam')).toEqual({
      date: '2026-10-25',
      time: '02:30',
      occurrence: 'second',
    });
  });

  it('packs blocks without a table into as few lanes as possible', () => {
    const lanes = packLanes([
      reservation(1, { time: '18:00', durationMinutes: 60 }),
      reservation(2, { time: '18:30', durationMinutes: 60 }),
      reservation(3, { time: '19:00', durationMinutes: 60 }),
    ]);
    expect(lanes.map((lane) => lane.map((r) => r.time))).toEqual([['18:00', '19:00'], ['18:30']]);
  });
});

describe('permissions at a location', () => {
  it('location memberships count there only; organisation memberships everywhere in the organisation', () => {
    const atA = Me.parse(me({ locationId: LOC_A, permissions: ['reservation.read', 'reservation.service'] }));
    expect([...permissionsAt(atA, { id: LOC_A, organisationId: ORG })].sort()).toEqual([
      'reservation.read',
      'reservation.service',
    ]);
    expect(permissionsAt(atA, { id: K1, organisationId: ORG }).size).toBe(0);
    // Block B22c (register DR-75 a): a reservation write through HQ also needs reservation.group_manage.
    const orgWide = Me.parse(me({ permissions: ['reservation.create', 'reservation.group_manage'] }));
    expect(permissionsAt(orgWide, { id: ZONE_KAMER, organisationId: ORG }).has('reservation.create')).toBe(true);
  });

  it('an organisation membership without reservation.group_manage reads everywhere but writes nowhere (DR-75 a)', () => {
    const viewer = Me.parse(me({ permissions: ['reservation.read', 'reservation.create', 'table.assign'] }));
    const at = permissionsAt(viewer, { id: LOC_A, organisationId: ORG });
    expect([...at]).toEqual(['reservation.read']);
    // A location membership keeps its own writes.
    const both = Me.parse({
      ...me({ permissions: ['reservation.read'] }),
      memberships: [
        ...me({ permissions: ['reservation.read'] }).memberships,
        ...me({ locationId: LOC_A, permissions: ['reservation.create'] }).memberships,
      ],
    });
    expect(permissionsAt(both, { id: LOC_A, organisationId: ORG }).has('reservation.create')).toBe(true);
  });
});

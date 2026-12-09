import type { ChannelPolicy } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import type { WeekService } from '../services/service-rules';
import { computeLocation, emptyAccumulator, figuresOf, merge, type ReportRow } from './report-rules';

// Block B21a: the report definitions (register DR-88 b, the prototype's
// RAPPORTAGE — definities) on a fixed dataset. A location of 20 seats with
// dinner 17:00–22:00 on Tuesday (2026-09-22) and Wednesday (2026-09-23);
// default stay 120 minutes, so each service offers 20 × (5 h + 2 h) = 140
// seat-hours. "Now" is Wednesday 18:30 local (16:30 UTC).

const inherit: ChannelPolicy = { mode: 'inherit' };
const dinner = (weekday: number, id: string): WeekService => ({
  id,
  weekday,
  name: 'Diner',
  startTime: '17:00',
  endTime: '22:00',
  capacity: { mode: 'inherit' },
  channels: { online: inherit, counter: inherit },
  sortOrder: 0,
  active: true,
  archived: false,
});
const TUE_ID = '00000000-0000-7000-8000-000000000002';
const WED_ID = '00000000-0000-7000-8000-000000000003';
const setup = { services: [dinner(2, TUE_ID), dinner(3, WED_ID)], exceptions: [], seats: 20, defaultStayMinutes: 120 };
const NOW = new Date('2026-09-23T16:30:00.000Z');

const at = (date: string, time: string) => new Date(`${date}T${time}:00+02:00`);
function row(date: string, time: string, extra: Partial<ReportRow> = {}): ReportRow {
  return {
    businessDate: date,
    localDate: date,
    localTime: time,
    startAt: at(date, time),
    partySize: 2,
    durationMinutes: 90,
    bookingStatus: 'confirmed',
    visitStatus: 'expected',
    seatedAt: null,
    leftAt: null,
    source: 'phone',
    guestId: null,
    tableIds: [],
    ...extra,
  };
}

const TUE = '2026-09-22';
const WED = '2026-09-23';
const rows: ReportRow[] = [
  // Tuesday: two visits done on tables T1 and T2 (measured 100 and 80 minutes), the same guest A twice.
  row(TUE, '18:00', {
    visitStatus: 'done',
    guestId: 'A',
    tableIds: ['T1'],
    seatedAt: at(TUE, '18:00'),
    leftAt: at(TUE, '19:40'),
    source: 'widget',
  }),
  row(TUE, '20:00', {
    partySize: 4,
    visitStatus: 'done',
    guestId: 'A',
    tableIds: ['T1'],
    seatedAt: at(TUE, '20:00'),
    leftAt: at(TUE, '21:20'),
  }),
  // Tuesday: a no-show and a cancellation (neither counts for occupancy).
  row(TUE, '19:00', { bookingStatus: 'no_show', guestId: 'B' }),
  row(TUE, '19:30', { bookingStatus: 'cancelled', partySize: 6 }),
  // Wednesday: one seated now with guest B (a profile seen once), one expected later without a table.
  row(WED, '18:00', { visitStatus: 'seated', guestId: 'B', tableIds: ['T2', 'T3'], seatedAt: at(WED, '18:00') }),
  row(WED, '21:00', { partySize: 3 }),
];

describe('the report definitions (DR-88 b)', () => {
  const computed = computeLocation(rows, setup, TUE, WED, NOW);
  const figures = figuresOf(computed.acc);

  it('counts every booking; arrived and guests only for arrived visits', () => {
    expect(figures).toMatchObject({ booked: 6, arrived: 3, guests: 8, averagePartySize: 2.67, withoutTable: 1 });
  });

  it('no-shows over settled bookings only; cancellations over all bookings', () => {
    // Settled: the four Tuesday bookings and Wednesday 18:00; Wednesday 21:00 is still to come.
    expect(figures.noShows).toEqual({ count: 1, of: 5, rate: 0.2 });
    expect(figures.cancellations).toEqual({ count: 1, of: 6, rate: 0.1667 });
  });

  it('stay is measured where seated and left exist, otherwise an estimate on the planned duration', () => {
    expect(figures.stay).toEqual({ minutes: 90, source: 'measured', measuredVisits: 2 });
    const planned = figuresOf(
      computeLocation([row(TUE, '18:00', { visitStatus: 'arrived' })], setup, TUE, TUE, NOW).acc,
    );
    expect(planned.stay).toEqual({ minutes: 90, source: 'planned', measuredVisits: 0 });
  });

  it('planned occupancy: cancelled and no-show bookings do not count (acceptance 1)', () => {
    // Live seat-hours: 2×1.5 + 4×1.5 + 2×1.5 + 3×1.5 = 16.5 of 2 × 140.
    expect(figures.occupancy).toEqual({ plannedSeatHours: 16.5, availableSeatHours: 280, rate: 0.0589 });
    const tuesday = computed.days.find((day) => day.date === TUE)!;
    expect(tuesday).toMatchObject({ booked: 4, guests: 6, expectedGuests: 6, noShows: 1, cancellations: 1 });
    expect(tuesday.occupancy).toEqual({ plannedSeatHours: 9, availableSeatHours: 140, rate: 0.0643 });
  });

  it('turns per service: reservations with a table over tables used, averaged', () => {
    const [tuesday, wednesday] = computed.days;
    expect(tuesday!.services[0]).toMatchObject({ serviceId: TUE_ID, reservations: 2, guests: 6, turns: 2 });
    // Wednesday: one reservation on a combination of two tables; the other has no table.
    expect(wednesday!.services[0]).toMatchObject({ serviceId: WED_ID, reservations: 2, guests: 5, turns: 0.5 });
    expect(figures.turns).toEqual({ value: 1.25, services: 2 });
  });

  it('repeat visits over guests with a profile who arrived', () => {
    // A arrived twice; B arrived once (the no-show does not count as a visit).
    expect(figures.repeat).toEqual({ count: 1, of: 2, rate: 0.5 });
  });

  it('weekdays, arrival slots and sources', () => {
    expect(computed.guestsPerWeekday).toEqual([0, 6, 5, 0, 0, 0, 0]);
    expect(computed.arrivals).toEqual([
      { time: '18:00', guests: 4 },
      { time: '20:00', guests: 4 },
      { time: '21:00', guests: 3 },
    ]);
    // FEAT-024 P12: with the guests of those arrivals (phone 4 + 2, widget 2) and the no-show party of 2.
    expect(computed.sources).toEqual([
      { source: 'phone', reservations: 2, guests: 6 },
      { source: 'widget', reservations: 1, guests: 2 },
    ]);
    expect(computed.noShowGuests).toBe(2);
  });

  it('an empty period has no rates rather than zero', () => {
    const empty = figuresOf(emptyAccumulator());
    expect(empty.noShows.rate).toBeNull();
    expect(empty.occupancy.rate).toBeNull();
    expect(empty.stay).toEqual({ minutes: null, source: null, measuredVisits: 0 });
    expect(empty.turns.value).toBeNull();
  });

  it('locations add up before rates are taken; a guest counts across locations', () => {
    const other = computeLocation([row(TUE, '19:00', { visitStatus: 'done', guestId: 'B' })], setup, TUE, WED, NOW);
    const total = figuresOf(merge([computed.acc, other.acc]));
    expect(total.booked).toBe(7);
    expect(total.repeat).toEqual({ count: 2, of: 2, rate: 1 });
    expect(total.occupancy.availableSeatHours).toBe(560);
  });
});

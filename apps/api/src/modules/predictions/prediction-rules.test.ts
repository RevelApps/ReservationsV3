import type { ChannelPolicy } from '@guestit/contracts';
import { addDays } from '@guestit/backend';
import { describe, expect, it } from 'vitest';
import type { ReportRow } from '../reporting/report-rules';
import type { WeekService } from '../services/service-rules';
import {
  bandOf,
  buildBaselines,
  demandFor,
  emptyBaselines,
  expectedCount,
  historyWindow,
  median,
  MIN_STAYS,
  predictReservation,
} from './prediction-rules';

// Block B21b: the prediction baselines (register DR-88 c, DR-89) on a fixed
// history. A location with dinner 17:00–22:00 every day; "today" is Thursday
// 2026-10-01, so the history is 2026-07-03 … 2026-09-30.

const inherit: ChannelPolicy = { mode: 'inherit' };
const DINNER = '00000000-0000-7000-8000-0000000000d1';
const dinners: WeekService[] = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  id: weekday === 4 ? DINNER : `00000000-0000-7000-8000-00000000000${weekday}`,
  weekday,
  name: 'Diner',
  startTime: '17:00',
  endTime: '22:00',
  capacity: { mode: 'inherit' },
  channels: { online: inherit, counter: inherit },
  sortOrder: 0,
  active: true,
  archived: false,
}));
const setup = { services: dinners, exceptions: [], seats: 40, defaultStayMinutes: 120 };
const TODAY = '2026-10-01';
const NOW = new Date('2026-10-01T10:00:00.000Z');
const at = (date: string, time: string) => new Date(`${date}T${time}:00+02:00`);

function row(date: string, time: string, extra: Partial<ReportRow> = {}): ReportRow {
  return {
    businessDate: date,
    localDate: date,
    localTime: time,
    startAt: at(date, time),
    partySize: 2,
    durationMinutes: 120,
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

/** A visit seated at 19:00 and gone after `minutes`. */
const stay = (date: string, minutes: number, partySize = 2) =>
  row(date, '19:00', {
    partySize,
    visitStatus: 'done',
    seatedAt: at(date, '19:00'),
    leftAt: new Date(at(date, '19:00').getTime() + minutes * 60_000),
  });

/** Thursdays before today, newest first. */
const thursdays = (n: number) => Array.from({ length: n }, (_, i) => addDays(TODAY, -7 * (i + 1)));

describe('prediction baselines (DR-88 c)', () => {
  it('bands and median', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 20].map(bandOf)).toEqual(['1-2', '1-2', '3-4', '3-4', '5-6', '5-6', '7+', '7+']);
    expect(median([])).toBeNull();
    expect(median([90, 30, 60])).toBe(60);
    expect(median([30, 60, 90, 100])).toBe(75);
    expect(historyWindow(TODAY)).toEqual({ from: '2026-07-03', to: '2026-09-30' });
  });

  it('the stay is the median of a service and party band from 20 stays; with fewer it is the planned duration', () => {
    // 12 Thursdays × 2 stays of 2 guests = 24 stays (median 100); 19 stays of 4 guests (below the minimum).
    const history = [
      ...thursdays(12).flatMap((date) => [stay(date, 90), stay(date, 110)]),
      ...thursdays(12)
        .slice(0, 10)
        .flatMap((date) => [stay(date, 150, 4), stay(date, 150, 4)])
        .slice(0, MIN_STAYS - 1),
    ];
    const baselines = buildBaselines(history, setup, TODAY, NOW);
    const couple = predictReservation(baselines, {
      reservationId: 'r1',
      partySize: 2,
      serviceId: DINNER,
      plannedMinutes: 120,
    });
    expect(couple.duration).toEqual({ minutes: 100, source: 'baseline', samples: 24, plannedMinutes: 120 });
    const four = predictReservation(baselines, {
      reservationId: 'r2',
      partySize: 4,
      serviceId: DINNER,
      plannedMinutes: 135,
    });
    expect(four.duration).toEqual({ minutes: 135, source: 'default', samples: 0, plannedMinutes: 135 });
    // Another service (Friday) has no history of its own: the planned duration.
    const friday = predictReservation(baselines, {
      reservationId: 'r3',
      partySize: 2,
      serviceId: dinners[4]!.id,
      plannedMinutes: 120,
    });
    expect(friday.duration.source).toBe('default');
  });

  it('a stay without both times, or before the window, never counts', () => {
    const old = addDays(TODAY, -91);
    const history = [
      ...Array.from({ length: 25 }, () => stay(old, 60)),
      ...Array.from({ length: 25 }, () => row(thursdays(1)[0]!, '19:00', { visitStatus: 'done' })),
    ];
    expect(buildBaselines(history, setup, TODAY, NOW).durations.size).toBe(0);
  });

  it('no-show and cancellation rates follow the report definitions over 90 days', () => {
    const date = thursdays(1)[0]!;
    const history = [
      ...Array.from({ length: 8 }, () => row(date, '19:00', { visitStatus: 'done' })),
      row(date, '19:00', { bookingStatus: 'no_show' }),
      row(date, '19:00', { bookingStatus: 'cancelled' }),
    ];
    const baselines = buildBaselines(history, setup, TODAY, NOW);
    // Settled: every booking whose arrival has passed, the cancelled one included (as the report counts it).
    expect(baselines.noShow.settled).toBeGreaterThan(0);
    const prediction = predictReservation(baselines, {
      reservationId: 'r',
      partySize: 2,
      serviceId: null,
      plannedMinutes: 90,
    });
    expect(prediction.noShow.source).toBe('baseline');
    expect(prediction.noShow.probability).toBe(baselines.noShow.rate);
    expect(prediction.cancellation.probability).toBe(0.1);
  });

  it('without history: the planned duration, and no probability (acceptance 3)', () => {
    const baselines = emptyBaselines(TODAY);
    const prediction = predictReservation(baselines, {
      reservationId: 'r',
      partySize: 3,
      serviceId: DINNER,
      plannedMinutes: 105,
    });
    expect(prediction).toMatchObject({
      duration: { minutes: 105, source: 'default', samples: 0 },
      noShow: { probability: null, source: 'default' },
      cancellation: { probability: null, source: 'default' },
    });
    expect(expectedCount([prediction], (p) => p.noShow.probability)).toBeNull();
    expect(expectedCount([], (p) => p.noShow.probability)).toBe(0);
    expect(buildBaselines([], setup, TODAY, NOW)).toMatchObject({
      noShow: { rate: null },
      cancellation: { rate: null },
    });
  });

  it('demand: mean guests per weekday and 30-minute slot over 8 weeks, cancelled bookings left out', () => {
    const history = [
      ...thursdays(8).map((date) => row(date, '19:10', { partySize: 4 })),
      ...thursdays(8).map((date) => row(date, '19:20', { partySize: 2, bookingStatus: 'no_show' })),
      row(thursdays(1)[0]!, '20:00', { partySize: 8, bookingStatus: 'cancelled' }),
      // Older than 8 weeks: not part of demand.
      row(thursdays(9)[8]!, '18:00', { partySize: 10 }),
    ];
    const baselines = buildBaselines(history, setup, TODAY, NOW);
    expect(demandFor(baselines, TODAY)).toEqual([{ time: '19:00', guests: 6 }]);
    expect(demandFor(baselines, addDays(TODAY, 1))).toEqual([]);
  });

  it('expected counts add the probabilities', () => {
    const baselines = {
      ...emptyBaselines(TODAY),
      noShow: { rate: 0.1, settled: 50 },
      cancellation: { rate: 0.05, booked: 60 },
    };
    const predictions = ['a', 'b', 'c'].map((id) =>
      predictReservation(baselines, { reservationId: id, partySize: 2, serviceId: null, plannedMinutes: 90 }),
    );
    expect(expectedCount(predictions, (p) => p.noShow.probability)).toBe(0.3);
    expect(expectedCount(predictions, (p) => p.cancellation.probability)).toBe(0.2);
  });
});

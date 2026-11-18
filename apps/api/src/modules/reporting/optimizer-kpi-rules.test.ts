import type { ChannelPolicy } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import type { WeekService } from '../services/service-rules';
import { calibrate, computeKpis, type KpiInput } from './optimizer-kpi-rules';
import type { ReportRow } from './report-rules';

// Block B21b: the optimizer KPI definitions (register DR-88 c) on a fixed
// dataset. Tuesday 2026-09-22, dinner 17:00–21:00; tables T1 (2 seats), T2
// (4) and T3 (6); every stay rule 90 minutes, turn time 15, so the shortest
// stay is 90 and a gap shorter than 105 minutes is fragmented. The service
// window runs 17:00 → 21:00 + 90 = 22:30 (330 minutes).

const inherit: ChannelPolicy = { mode: 'inherit' };
const SERVICE = '00000000-0000-7000-8000-0000000000d2';
const dinner: WeekService = {
  id: SERVICE,
  weekday: 2,
  name: 'Diner',
  startTime: '17:00',
  endTime: '21:00',
  capacity: { mode: 'inherit' },
  channels: { online: inherit, counter: inherit },
  sortOrder: 0,
  active: true,
  archived: false,
};
const DAY = '2026-09-22';
const at = (time: string) => new Date(`${DAY}T${time}:00+02:00`);
const NOW = new Date('2026-09-23T10:00:00.000Z');

function row(time: string, extra: Partial<ReportRow> = {}): ReportRow {
  return {
    businessDate: DAY,
    localDate: DAY,
    localTime: time,
    startAt: at(time),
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

const base = (extra: Partial<KpiInput> = {}): KpiInput => ({
  rows: [],
  setup: {
    services: [dinner],
    exceptions: [],
    seats: 12,
    defaultStayMinutes: 90,
    stay: { defaultStayMinutes: 90, turnMinutes: 15, partySizeRules: [], customRules: [] },
    tables: [
      { id: 'T1', seats: 2, archived: false },
      { id: 'T2', seats: 4, archived: false },
      { id: 'T3', seats: 6, archived: false },
    ],
  },
  from: DAY,
  to: DAY,
  now: NOW,
  decisions: { applied: 0, ignored: 0, staff: 0, overridden: 0, unlockedSeats: 0, unlockMoves: 0 },
  demand: { requests: 0, rejected: 0 },
  durationError: { absoluteMinutes: 0, stays: 0 },
  calibration: [],
  modelVersions: [],
  ...extra,
});

describe('optimizer KPIs (DR-88 c)', () => {
  it('seat utilization and turn efficiency over seated stays', () => {
    const kpis = computeKpis(
      base({
        rows: [
          // 2 guests on the 4-top for 100 measured minutes (planned 90).
          row('17:00', { tableIds: ['T2'], visitStatus: 'done', seatedAt: at('17:00'), leftAt: at('18:40') }),
          // 5 guests on the 6-top, seated, not yet left.
          row('19:00', { partySize: 5, tableIds: ['T3'], visitStatus: 'seated', seatedAt: at('19:00') }),
          // Booked with a table but not seated: neither counts.
          row('20:00', { tableIds: ['T1'] }),
        ],
      }),
    );
    expect(kpis.seatUtilization).toEqual({ guests: 7, seats: 10, rate: 0.7, stays: 2 });
    expect(kpis.turnEfficiency).toEqual({ measuredMinutes: 100, plannedMinutes: 90, ratio: 1.1111, stays: 1 });
  });

  it('fragmentation: idle gaps shorter than the shortest stay plus turn time, inside the service window', () => {
    // T1: 17:00–18:45 (90 + 15) and 20:00–21:45: gaps 18:45–20:00 (75 min, fragmented) and 21:45–22:30 (45, fragmented).
    // T2 and T3 are free all evening (one usable gap each): nothing fragmented. A cancelled booking does not count.
    const kpis = computeKpis(
      base({
        rows: [
          row('17:00', { tableIds: ['T1'] }),
          row('20:00', { tableIds: ['T1'] }),
          row('18:00', { tableIds: ['T2'], bookingStatus: 'cancelled' }),
        ],
      }),
    );
    expect(kpis.fragmentation).toEqual({ hours: 2, services: 1, perService: 2 });
  });

  it('acceptance and override rates from the decision counts (the counting itself: predictions.integration)', () => {
    const kpis = computeKpis(
      base({ decisions: { applied: 2, ignored: 2, staff: 2, overridden: 1, unlockedSeats: 4, unlockMoves: 2 } }),
    );
    expect(kpis.acceptance).toEqual({ count: 2, of: 4, rate: 0.5 });
    expect(kpis.overrides).toEqual({ count: 1, of: 2, rate: 0.5 });
    expect(kpis.capacityUnlocked).toEqual({ seats: 4, moves: 2 });
  });

  it('rejected demand, duration error and model versions', () => {
    const kpis = computeKpis(
      base({
        demand: { requests: 40, rejected: 6 },
        // |100 − 90| + |90 − 120| over two stays.
        durationError: { absoluteMinutes: 40, stays: 2 },
        modelVersions: ['baseline-1', 'baseline-1'],
      }),
    );
    expect(kpis.rejectedDemand).toEqual({ count: 6, of: 40, rate: 0.15 });
    expect(kpis.durationError).toEqual({ meanAbsoluteMinutes: 20, stays: 2 });
    expect(kpis.modelVersions).toEqual(['baseline-1']);
  });

  it('calibration per 10 % bucket: mean predicted against what happened', () => {
    // Predictions 0.05, 0.05 and 0.08 (one became a no-show) and one of 1.0 (it did).
    const buckets = calibrate([
      { bucket: 0, predictions: 3, predictedSum: 0.18, actualSum: 1 },
      { bucket: 9, predictions: 1, predictedSum: 1, actualSum: 1 },
    ]);
    expect(buckets).toHaveLength(10);
    expect(buckets[0]).toEqual({ from: 0, to: 0.1, predictions: 3, predicted: 0.06, actual: 0.3333 });
    expect(buckets[9]).toMatchObject({ predictions: 1, predicted: 1, actual: 1 });
    expect(buckets[4]).toMatchObject({ predictions: 0, predicted: null, actual: null });
  });

  it('without data every ratio is null, never 0 %', () => {
    const kpis = computeKpis(base());
    expect(kpis.seatUtilization.rate).toBeNull();
    expect(kpis.turnEfficiency.ratio).toBeNull();
    expect(kpis.fragmentation.perService).toBeNull();
    expect(kpis.rejectedDemand.rate).toBeNull();
    expect(kpis.durationError.meanAbsoluteMinutes).toBeNull();
    expect(kpis.acceptance.rate).toBeNull();
    expect(kpis.overrides.rate).toBeNull();
    expect(kpis.noShowCalibration.predictions).toBe(0);
    expect(kpis).not.toHaveProperty('revPash');
  });
});

import { describe, expect, it } from 'vitest';
import { floor, K1, operationalDay, reservation } from '../../test/reservation-fixtures';
import { seatIndex } from './model';
import { hourOf, tableTiles, tileMoments } from './phone-tables';

// DR-206: the table tiles on a phone.
const at = (r: { startAt: string }, minutes = 0) => Date.parse(r.startAt) + minutes * 60_000;
const k1 = (rows: ReturnType<typeof reservation>[], moment: number, live = false) => {
  const f = floor();
  const zone = f.tables.find((x) => x.id === K1)!.zoneId;
  return tableTiles(f, zone, rows, seatIndex(f), moment, live).find((x) => x.table.id === K1)!;
};

describe('tableTiles', () => {
  const r = reservation(1, { time: '19:00', seatId: K1, durationMinutes: 90 });

  it('takes the table from the start until the end, not at the end itself', () => {
    expect(k1([r], at(r, -1))).toMatchObject({ party: null, next: { id: r.id } });
    expect(k1([r], at(r)).party?.id).toBe(r.id);
    expect(k1([r], at(r, 89)).party?.id).toBe(r.id);
    expect(k1([r], at(r, 90))).toMatchObject({ party: null, next: null });
  });

  it('now: a party still at the table keeps it after its planned end; at a later hour it does not', () => {
    const seated = { ...r, visitStatus: 'seated' as const };
    expect(k1([seated], at(r, 120), true).party?.id).toBe(r.id);
    expect(k1([seated], at(r, 120)).party).toBeNull();
  });

  it('who left or cancelled takes no table', () => {
    expect(k1([{ ...r, visitStatus: 'done' }], at(r), true).party).toBeNull();
    expect(k1([{ ...r, bookingStatus: 'cancelled' }], at(r)).party).toBeNull();
  });
});

describe('tileMoments', () => {
  it('gives the whole hours inside the services, also past midnight and from a half hour', () => {
    const day = operationalDay();
    const service = day.services[0]!;
    const moments = tileMoments({
      ...day,
      services: [
        {
          ...service,
          startTime: '21:30',
          endTime: '01:00',
          crossesMidnight: true,
          startsAt: '2026-11-13T20:30:00.000Z',
          endsAt: '2026-11-14T00:00:00.000Z',
        },
      ],
    });
    expect(moments.map((m) => m.time)).toEqual(['22:00', '23:00', '00:00']);
    expect(new Date(moments[2]!.instant).toISOString()).toBe('2026-11-13T23:00:00.000Z');
    expect(moments[2]!.nextDay).toBe(true);
  });

  it('gives the quarters inside the services when asked, the first and last included, midnight too', () => {
    const quarters = tileMoments(operationalDay(), [], 15);
    const times = quarters.map((m) => m.time);
    // Dinner 17:00-22:00 and the late service 21:30-01:00 overlap: every quarter once.
    expect(times).toHaveLength(32);
    expect(times.slice(0, 5)).toEqual(['17:00', '17:15', '17:30', '17:45', '18:00']);
    expect(times.slice(-2)).toEqual(['00:30', '00:45']);
    expect(quarters.at(-1)).toMatchObject({ nextDay: true, date: '2026-09-23' });
    expect(new Date(quarters[1]!.instant).toISOString()).toBe('2026-09-22T15:15:00.000Z');
  });

  it('without services, the times of the live bookings', () => {
    const day = { ...operationalDay(), services: [] };
    const rows = [
      reservation(1, { time: '19:15' }),
      reservation(2, { time: '18:30' }),
      reservation(3, { time: '17:00', bookingStatus: 'cancelled' }),
    ];
    expect(tileMoments(day, rows).map((m) => m.time)).toEqual(['18:30', '19:15']);
    expect(tileMoments(day)).toEqual([]);
  });
});

describe('hourOf', () => {
  const moments = tileMoments(operationalDay());

  it('is the whole hour during the booking, and now while it runs', () => {
    const r = reservation(1, { time: '19:15', durationMinutes: 90 });
    expect(hourOf(moments, r, null)).toBe('20:00');
    expect(hourOf(moments, reservation(2, { time: '19:00' }), null)).toBe('19:00');
    expect(hourOf(moments, r, at(r, 10))).toBeNull();
    expect(hourOf(moments, reservation(3, { time: '19:15', durationMinutes: 30 }), null)).toBeNull();
  });
});

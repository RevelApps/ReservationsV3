import type { Reservation } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { DUO, floor, K1, reservation, S1, S2, ZONE_KAMER } from '../../test/reservation-fixtures';
import { seatIndex } from '../reservations/model';
import { planStates } from './plan-state';

// FEAT-041 (DR-208): the product owner's own example — 15:00 and 17:00 on one
// table; set the time past 16:00 and the guest of 17:00 is the one you pick up.

const model = floor();
const seats = seatIndex(model);
const early = reservation(1, { time: '15:00', durationMinutes: 120, seatId: S1 });
const late = reservation(2, { time: '17:00', durationMinutes: 120, seatId: S1 });
const minutesAfter = (r: Reservation, minutes: number) => Date.parse(r.startAt) + minutes * 60_000;

/** What table S1 shows, `minutes` after the 15:00 booking starts. */
const at = (minutes: number, rows: Reservation[] = [early, late], live = false) => {
  const state = planStates(model, rows, seats, minutesAfter(early, minutes), live).get(S1)!;
  return { shown: state.shown?.id ?? null, leaving: state.leaving?.id ?? null, next: state.next?.id ?? null };
};

describe('15:00 and 17:00 on one table', () => {
  it('up to 16:00 it is the guest of 15:00, with the next booking beside it', () => {
    for (const minutes of [0, 45, 60]) {
      expect(at(minutes), `${minutes}`).toEqual({ shown: early.id, leaving: null, next: late.id });
    }
  });

  it('from 16:15 it is the guest of 17:00, and who is leaving stays named', () => {
    for (const minutes of [75, 90, 105]) {
      expect(at(minutes), `${minutes}`).toEqual({ shown: late.id, leaving: early.id, next: late.id });
    }
  });

  it('from 17:00 it is simply the guest of 17:00', () => {
    expect(at(120)).toEqual({ shown: late.id, leaving: null, next: null });
  });

  it('"now" shows who is at the table, however soon the next one comes', () => {
    const seated = { ...early, visitStatus: 'seated' as const };
    expect(at(110, [seated, late], true)).toEqual({ shown: early.id, leaving: null, next: late.id });
  });
});

describe('the hour before', () => {
  it('a long stay is not hidden by a booking that is more than an hour away', () => {
    const long = { ...early, durationMinutes: 240 };
    const evening = reservation(3, { time: '19:00', seatId: S1 });
    // 17:45: 2 h 45 min after its start, and 19:00 is 1 h 15 min away.
    expect(at(165, [long, evening])).toEqual({ shown: long.id, leaving: null, next: evening.id });
    expect(at(195, [long, evening]).shown).toBe(evening.id);
  });

  it('a free table stays free: the coming booking is only named', () => {
    expect(at(90, [late])).toEqual({ shown: null, leaving: null, next: late.id });
  });
});

describe('the whole room', () => {
  it('covers the tables of every zone, and a combination on each of its tables', () => {
    const pair = reservation(4, { time: '15:00', durationMinutes: 120, seatId: DUO });
    const states = planStates(model, [pair], seats, minutesAfter(early, 30), false);
    expect(states.get(K1)!.table.zoneId).toBe(ZONE_KAMER);
    expect(states.get(S1)!.shown?.id).toBe(pair.id);
    expect(states.get(S2)!.shown?.id).toBe(pair.id);
    expect(states.size).toBe(model.tables.filter((table) => !table.archived).length);
  });

  it('is empty while the floor is not read yet', () => {
    expect(planStates(undefined, [early], seats, 0, false).size).toBe(0);
  });
});

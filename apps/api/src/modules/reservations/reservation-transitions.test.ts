import { describe, expect, it } from 'vitest';
import {
  BOOKING_STATUSES,
  type BookingCommand,
  bookingTransition,
  VISIT_STATUSES,
  visitMoments,
  visitTransition,
} from './reservation-transitions';

// Block B13: the status machine (RES-004..006), every pair.

describe('booking status transitions', () => {
  const expected: Record<BookingCommand, Record<string, string>> = {
    confirm: { request: 'apply', confirmed: 'noop', cancelled: 'invalid', no_show: 'invalid' },
    cancel: { request: 'apply', confirmed: 'apply', cancelled: 'noop', no_show: 'invalid' },
    no_show: { request: 'invalid', confirmed: 'apply', cancelled: 'invalid', no_show: 'noop' },
    restore: { request: 'invalid', confirmed: 'noop', cancelled: 'apply', no_show: 'apply' },
  };
  for (const command of Object.keys(expected) as BookingCommand[]) {
    for (const from of BOOKING_STATUSES) {
      it(`${command} from ${from} → ${expected[command][from]}`, () => {
        expect(bookingTransition(from, 'expected', command).kind).toBe(expected[command][from]);
      });
    }
  }

  it('names an invalid transition by its statuses', () => {
    expect(bookingTransition('no_show', 'expected', 'cancel')).toEqual({ kind: 'invalid', code: 'no_show->cancelled' });
  });

  it('a guest who arrived, sits or left cannot be cancelled or marked a no-show', () => {
    for (const visit of ['arrived', 'seated', 'done'] as const) {
      expect(bookingTransition('confirmed', visit, 'cancel')).toEqual({ kind: 'invalid', code: 'visit-in-progress' });
      expect(bookingTransition('confirmed', visit, 'no_show')).toEqual({ kind: 'invalid', code: 'visit-in-progress' });
    }
  });
});

describe('visit status transitions (two axes)', () => {
  it('move freely while confirmed; the same status is a no-op', () => {
    for (const from of VISIT_STATUSES) {
      for (const to of VISIT_STATUSES) {
        expect(visitTransition('confirmed', from, to).kind).toBe(from === to ? 'noop' : 'apply');
      }
    }
  });

  it('a request, cancellation or no-show is never visited', () => {
    for (const booking of ['request', 'cancelled', 'no_show'] as const) {
      expect(visitTransition(booking, 'expected', 'arrived').kind).toBe('invalid');
    }
  });

  it('records the moments like the prototype: earlier moments stay, later ones are cleared', () => {
    const t1 = new Date('2026-09-22T17:00:00Z');
    const t2 = new Date('2026-09-22T17:10:00Z');
    expect(visitMoments('arrived', { arrivedAt: null, seatedAt: null }, t1)).toEqual({
      arrivedAt: t1,
      seatedAt: null,
      leftAt: null,
    });
    expect(visitMoments('seated', { arrivedAt: t1, seatedAt: null }, t2)).toEqual({
      arrivedAt: t1,
      seatedAt: t2,
      leftAt: null,
    });
    expect(visitMoments('done', { arrivedAt: t1, seatedAt: t1 }, t2)).toEqual({
      arrivedAt: t1,
      seatedAt: t1,
      leftAt: t2,
    });
    expect(visitMoments('seated', { arrivedAt: t1, seatedAt: t1 }, t2).leftAt).toBeNull();
    expect(visitMoments('expected', { arrivedAt: t1, seatedAt: t1 }, t2)).toEqual({
      arrivedAt: null,
      seatedAt: null,
      leftAt: null,
    });
  });
});

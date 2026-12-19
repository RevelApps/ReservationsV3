import { describe, expect, it } from 'vitest';
import { changesOf, idsOf, kindsOf, type Lookups, viaOf } from './activity-rules';

// FEAT-016: how one audit event reads in the activity log.

const lookups: Lookups = {
  seats: new Map([
    ['t4', 'T4'],
    ['t7', 'T7'],
  ]),
  zones: new Map([['z1', 'Serre']]),
  types: new Map([['ty', 'Diner']]),
  phases: new Map(),
  offers: new Map(),
  guests: new Map([['g1', null]]),
};

describe('kinds', () => {
  it('an action is one kind; a save is every kind it touches, the main one first', () => {
    expect(kindsOf('reservation.create', null)).toEqual(['new']);
    expect(kindsOf('reservation.cancel', null)).toEqual(['status']);
    expect(kindsOf('capacity.override', null)).toEqual(['other']);
    expect(kindsOf('reservation.update', { startAt: 'x', seatId: 'y', basis: 'manual' })).toEqual(['table', 'time']);
    expect(kindsOf('reservation.update', { tags: [] })).toEqual(['other']);
    expect(kindsOf('reservation.update', { planId: 'p' })).toEqual(['other']);
  });
});

describe('changes', () => {
  it('a table change reads the tables’ names; a time reads the local time', () => {
    expect(
      changesOf('reservation.update', { seatId: 't4' }, { seatId: 't7', planId: 'p' }, lookups, 'Europe/Amsterdam'),
    ).toEqual([{ field: 'table', from: 'T4', to: 'T7' }]);
    expect(
      changesOf(
        'reservation.update',
        { startAt: '2026-10-01T17:00:00.000Z' },
        { startAt: '2026-10-01T17:30:00.000Z' },
        lookups,
        'Europe/Amsterdam',
      ),
    ).toEqual([{ field: 'time', from: '19:00', to: '19:30' }]);
  });

  it('free text and an anonymised guest show no value, only that they changed', () => {
    expect(
      changesOf(
        'reservation.update',
        { hasNote: false, guestId: null },
        { hasNote: true, guestId: 'g1' },
        lookups,
        'UTC',
      ),
    ).toEqual([
      { field: 'note', from: null, to: null },
      { field: 'guest', from: null, to: null },
    ]);
  });

  it('an override names the rules, never the reason; a lock reads locked', () => {
    expect(
      changesOf('capacity.override', null, { codes: ['service-cap'], reason: 'VIP Smith' }, lookups, 'UTC'),
    ).toEqual([{ field: 'override', from: null, to: ['service-cap'] }]);
    expect(
      changesOf('reservation.lock', { seatId: 't4', locked: false }, { seatId: 't4', locked: true }, lookups, 'UTC'),
    ).toEqual([{ field: 'locked', from: false, to: true }]);
    expect(changesOf('reservation.experience_kept', null, { experienceId: 'x' }, lookups, 'UTC')).toEqual([]);
  });

  it('an option reads its deadline on the local wall clock, and whether it was set or lifted (ZC item 2)', () => {
    expect(kindsOf('reservation.option_set', null)).toEqual(['status']);
    expect(kindsOf('reservation.option_cleared', null)).toEqual(['status']);
    expect(
      changesOf(
        'reservation.option_set',
        { optionUntil: null },
        { optionUntil: '2026-09-22T12:00:00.000Z' },
        lookups,
        'Europe/Amsterdam',
      ),
    ).toEqual([{ field: 'option', from: null, to: '2026-09-22 14:00' }]);
    expect(
      changesOf(
        'reservation.option_cleared',
        { optionUntil: '2026-09-22T12:00:00.000Z' },
        { optionUntil: null },
        lookups,
        'Europe/Amsterdam',
      ),
    ).toEqual([{ field: 'option', from: '2026-09-22 14:00', to: null }]);
    // A move that brought the option back to the arrival: part of the same update entry.
    expect(kindsOf('reservation.update', { startAt: 'x', optionUntil: 'y' })).toEqual(['time', 'status']);
  });

  it('collects every id of a page for one lookup per table', () => {
    const ids = idsOf([{ before: { seatId: 't4' }, after: { seatId: 't7', reservationTypeId: 'ty' } }]);
    expect([...ids.seats]).toEqual(['t4', 't7']);
    expect([...ids.types]).toEqual(['ty']);
  });
});

describe('via', () => {
  it('a guest books through the website or Google and cancels through the confirmation e-mail', () => {
    expect(viaOf('guest', 'reservation.create', { source: 'widget' })).toBe('website');
    expect(viaOf('guest', 'reservation.create', { source: 'google' })).toBe('google');
    expect(viaOf('guest', 'reservation.cancel', null)).toBe('email');
    expect(viaOf('staff', 'reservation.cancel', null)).toBeNull();
  });
});

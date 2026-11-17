import { describe, expect, it } from 'vitest';
import { isoWeekday, offerCurrent, offerRefusal, type OfferRule } from './offer-rules.ts';

// Block B22a (SET-004): when an offer applies, translated from the prototype's t_aanbod cases.

const offer = (extra: Partial<OfferRule> = {}): OfferRule => ({
  weekdays: [],
  fromTime: null,
  toTime: null,
  minParty: 1,
  maxParty: null,
  validFrom: null,
  validTo: null,
  active: true,
  online: true,
  archived: false,
  ...extra,
});
// 2026-12-01 is a Tuesday.
const booking = (
  extra: Partial<{ date: string; time: string; partySize: number; channel: 'online' | 'counter' }> = {},
) => ({
  date: '2026-12-01',
  time: '18:00',
  partySize: 2,
  channel: 'online' as const,
  ...extra,
});

describe('offer validity', () => {
  it('an open offer applies to everything', () => {
    expect(offerRefusal(offer(), booking())).toBeNull();
  });

  it('inactive or archived never; online bookings need an online offer, staff may book an offline one', () => {
    expect(offerRefusal(offer({ active: false }), booking())).toBe('inactive');
    expect(offerRefusal(offer({ archived: true }), booking())).toBe('inactive');
    expect(offerRefusal(offer({ online: false }), booking())).toBe('not-online');
    expect(offerRefusal(offer({ online: false }), booking({ channel: 'counter' }))).toBeNull();
  });

  it('the prototype early bird: Tue–Thu 17:30–18:30, up to 8 guests, both ends inclusive', () => {
    const early = offer({ weekdays: [2, 3, 4], fromTime: '17:30', toTime: '18:30', maxParty: 8 });
    expect(offerRefusal(early, booking({ time: '17:30' }))).toBeNull();
    expect(offerRefusal(early, booking({ time: '18:30' }))).toBeNull();
    expect(offerRefusal(early, booking({ time: '18:45' }))).toBe('time');
    expect(offerRefusal(early, booking({ time: '17:15' }))).toBe('time');
    expect(offerRefusal(early, booking({ date: '2026-12-05' }))).toBe('weekday');
    expect(offerRefusal(early, booking({ partySize: 9 }))).toBe('party');
    expect(offerRefusal(offer({ minParty: 4 }), booking({ partySize: 3 }))).toBe('party');
  });

  it('a window past midnight: 22:00–01:00 covers 00:30, counted on the evening’s weekday and date', () => {
    const late = offer({ weekdays: [2], fromTime: '22:00', toTime: '01:00', validTo: '2026-12-01' });
    expect(offerRefusal(late, booking({ time: '23:00' }))).toBeNull();
    // Wednesday 00:30 belongs to Tuesday evening, inside the date range that ends on Tuesday.
    expect(offerRefusal(late, booking({ date: '2026-12-02', time: '00:30' }))).toBeNull();
    expect(offerRefusal(late, booking({ date: '2026-12-02', time: '01:30' }))).toBe('time');
    expect(offerRefusal(late, booking({ time: '21:59' }))).toBe('time');
  });

  it('the date range, both ends inclusive', () => {
    const december = offer({ validFrom: '2026-12-01', validTo: '2026-12-31' });
    expect(offerRefusal(december, booking())).toBeNull();
    expect(offerRefusal(december, booking({ date: '2026-12-31' }))).toBeNull();
    expect(offerRefusal(december, booking({ date: '2026-11-30' }))).toBe('dates');
    expect(offerRefusal(december, booking({ date: '2027-01-01' }))).toBe('dates');
  });

  it('current: active, not archived and not ended before today', () => {
    expect(offerCurrent(offer({ validTo: '2026-12-01' }), '2026-12-01')).toBe(true);
    expect(offerCurrent(offer({ validTo: '2026-11-30' }), '2026-12-01')).toBe(false);
    expect(offerCurrent(offer({ archived: true }), '2026-12-01')).toBe(false);
  });

  it('ISO weekdays', () => {
    expect([isoWeekday('2026-11-30'), isoWeekday('2026-12-06')]).toEqual([1, 7]);
  });
});

import { describe, expect, it } from 'vitest';
import {
  activationGaps,
  CreateBookingExperienceRequest,
  ExperienceReportQuery,
  fillGuestText,
  rewardCount,
  rewardPhrase,
  rewardTotal,
} from './experiences.ts';

// Block B32 (FEAT-007 P4, P6, P7, P15, P16): the pure rules every side shares.

const valid = {
  name: 'Vroege vogels',
  internalDescription: null,
  guestTitle: 'Kom iets eerder',
  guestText: 'Kies {alternative} in plaats van {chosen} en krijg {reward}.',
  mode: 'manual',
  weekdays: [5, 6],
  validFrom: '2026-10-01',
  validUntil: '2026-12-31',
  windowStart: '17:00',
  windowEnd: '18:00',
  excludedDates: [],
  serviceName: 'Diner',
  minParty: 2,
  maxParty: 6,
  fixedTimes: ['17:30'],
  shiftEarlier: [60],
  shiftLater: [],
  dailyCap: 8,
  totalCap: null,
  durationMinutes: 90,
  minLeadMinutes: 60,
  rewardKind: 'welcome_drink',
  rewardLabel: 'een gratis welkomstdrankje',
  rewardBasis: 'per_person',
  rewardQuantity: 1,
  rewardUnitCost: '4.50',
  guestConditions: null,
};

const issues = (body: object) =>
  CreateBookingExperienceRequest.safeParse(body).error?.issues.map((issue) => issue.path.join('.')) ?? [];

describe('settings validation (P16: refused, never silently corrected)', () => {
  it('accepts a complete experience', () => {
    expect(issues(valid)).toEqual([]);
  });

  it('refuses a party range, window or validity that runs backwards', () => {
    expect(issues({ ...valid, minParty: 7 })).toEqual(['maxParty']);
    expect(issues({ ...valid, windowStart: '18:30' })).toContain('windowEnd');
    expect(issues({ ...valid, validFrom: '2027-01-01' })).toEqual(['validUntil']);
  });

  it('refuses a fixed time outside the window, a repeated weekday or time, and values off the allowlists', () => {
    expect(issues({ ...valid, fixedTimes: ['18:30'] })).toEqual(['fixedTimes.0']);
    expect(issues({ ...valid, weekdays: [5, 5] })).toEqual(['weekdays']);
    expect(issues({ ...valid, fixedTimes: ['17:30', '17:30'] })).toEqual(['fixedTimes']);
    expect(issues({ ...valid, shiftEarlier: [45] })).toEqual(['shiftEarlier.0']);
    expect(issues({ ...valid, durationMinutes: 80 })).toEqual(['durationMinutes']);
    expect(issues({ ...valid, minLeadMinutes: 15 })).toEqual(['minLeadMinutes']);
    expect(issues({ ...valid, dailyCap: 0 })).toEqual(['dailyCap']);
  });

  it('a report covers at most 92 days, forwards', () => {
    expect(ExperienceReportQuery.safeParse({ from: '2026-10-01', to: '2026-12-31' }).success).toBe(true);
    expect(ExperienceReportQuery.safeParse({ from: '2026-10-01', to: '2027-01-01' }).success).toBe(false);
    expect(ExperienceReportQuery.safeParse({ from: '2026-10-02', to: '2026-10-01' }).success).toBe(false);
  });
});

describe('the reward (P7)', () => {
  it('per person counts the party, per reservation counts once', () => {
    expect(rewardTotal({ basis: 'per_person', quantity: 1 }, 4, 0)).toBe(4);
    expect(rewardTotal({ basis: 'per_person', quantity: 2 }, 3, 0)).toBe(6);
    expect(rewardTotal({ basis: 'per_reservation', quantity: 1 }, 6, 0)).toBe(1);
  });

  it('never below what was already issued, so a smaller party later cannot make it negative', () => {
    expect(rewardTotal({ basis: 'per_person', quantity: 1 }, 2, 4)).toBe(4);
  });

  it('reads as the guest sees it', () => {
    const perPerson = { perPerson: 'per persoon' };
    expect(rewardPhrase({ label: 'een gratis welkomstdrankje', basis: 'per_person', quantity: 1 }, perPerson)).toBe(
      'een gratis welkomstdrankje per persoon',
    );
    expect(rewardPhrase({ label: 'een dessert', basis: 'per_reservation', quantity: 2 }, perPerson)).toBe(
      '2× een dessert',
    );
    expect(rewardCount('een gratis welkomstdrankje', 4)).toBe('4× gratis welkomstdrankje');
    expect(rewardCount('a free drink', 2)).toBe('2× free drink');
  });

  it('fills every placeholder of the guest text', () => {
    expect(
      fillGuestText('{alternative} i.p.v. {chosen}: {reward}. Nogmaals {alternative}.', {
        alternative: '17:30',
        chosen: '19:00',
        reward: 'een drankje',
      }),
    ).toBe('17:30 i.p.v. 19:00: een drankje. Nogmaals 17:30.');
  });
});

describe('publication (P15)', () => {
  it('needs a name and at least one alternative time', () => {
    expect(activationGaps({ name: 'X', fixedTimes: [], shiftEarlier: [30], shiftLater: [] })).toEqual([]);
    expect(activationGaps({ name: ' ', fixedTimes: [], shiftEarlier: [], shiftLater: [] })).toEqual([
      'name',
      'alternatives',
    ]);
  });
});

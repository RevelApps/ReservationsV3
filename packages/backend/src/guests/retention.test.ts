import { describe, expect, it } from 'vitest';
import { DEFAULT_GUEST_RETENTION, guestRetentionFromEnv } from './retention.ts';

describe('guest retention configuration (block B08; DR-09, DR-52)', () => {
  it('defaults to 60 months from the last activity, with anonymisation off', () => {
    expect(guestRetentionFromEnv({})).toEqual(DEFAULT_GUEST_RETENTION);
    expect(DEFAULT_GUEST_RETENTION).toEqual({ months: 60, start: 'last_activity', anonymise: false });
  });

  it('switches anonymisation on only for the exact value "on"', () => {
    expect(guestRetentionFromEnv({ RETENTION_GUEST_ANONYMISE: 'on' }).anonymise).toBe(true);
    expect(guestRetentionFromEnv({ RETENTION_GUEST_ANONYMISE: 'off' }).anonymise).toBe(false);
    expect(guestRetentionFromEnv({ RETENTION_GUEST_ANONYMISE: '' }).anonymise).toBe(false);
    for (const value of ['true', '1', 'ON', 'yes']) {
      expect(() => guestRetentionFromEnv({ RETENTION_GUEST_ANONYMISE: value }), value).toThrow(/on or off/);
    }
  });

  it('reads the period and the start point, and refuses nonsense', () => {
    expect(guestRetentionFromEnv({ RETENTION_GUEST_MONTHS: '24', RETENTION_GUEST_START: 'created' })).toMatchObject({
      months: 24,
      start: 'created',
    });
    for (const months of ['0', '241', '1.5', 'sixty']) {
      expect(() => guestRetentionFromEnv({ RETENTION_GUEST_MONTHS: months }), months).toThrow(/RETENTION_GUEST_MONTHS/);
    }
    expect(() => guestRetentionFromEnv({ RETENTION_GUEST_START: 'booking' })).toThrow(/RETENTION_GUEST_START/);
  });
});

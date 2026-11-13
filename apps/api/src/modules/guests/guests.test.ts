import { describe, expect, it } from 'vitest';
import { GuestSettings } from './guest-settings';
import { emailKey, normalisePhone } from './identity-keys';

describe('identity keys (block B08)', () => {
  it('normalises an email to trimmed lower case', () => {
    expect(emailKey('  Jan.De.Vries@Example.NL ')).toBe('jan.de.vries@example.nl');
  });

  it('reads a number without country code in the organisation’s country (DR-52)', () => {
    expect(normalisePhone('06 12 34 56 78', 'NL')).toEqual({ ok: true, e164: '+31612345678' });
    expect(normalisePhone('(020) 123 4567', 'NL')).toEqual({ ok: true, e164: '+31201234567' });
    // The same digits are a Belgian number for a Belgian organisation.
    expect(normalisePhone('0470 12 34 56', 'BE')).toEqual({ ok: true, e164: '+32470123456' });
  });

  it('keeps an explicit country code whatever the organisation’s country', () => {
    expect(normalisePhone('+32 470 12 34 56', 'NL')).toEqual({ ok: true, e164: '+32470123456' });
    expect(normalisePhone('0032 470 12 34 56', 'NL')).toEqual({ ok: true, e164: '+32470123456' });
  });

  it('refuses numbers that are not valid', () => {
    for (const raw of ['12', '0612', 'not a number', '+31 6 1234', '06123456789012']) {
      expect(normalisePhone(raw, 'NL'), raw).toEqual({ ok: false });
    }
  });
});

describe('guest settings', () => {
  it('a phone counts as shared above 3 live guests by default; configurable', () => {
    expect(new GuestSettings({}).sharedPhoneThreshold).toBe(3);
    expect(new GuestSettings({ GUEST_SHARED_PHONE_THRESHOLD: '5' }).sharedPhoneThreshold).toBe(5);
    for (const raw of ['0', '-1', '2.5', 'many']) {
      expect(() => new GuestSettings({ GUEST_SHARED_PHONE_THRESHOLD: raw }), raw).toThrow();
    }
  });
});

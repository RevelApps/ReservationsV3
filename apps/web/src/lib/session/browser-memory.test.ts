import { beforeEach, describe, expect, it } from 'vitest';
import { lastLocation, safeNext, trustedDevice, uiLocale } from './browser-memory';

beforeEach(() => localStorage.clear());

describe('browser memory (public ids only; register DR-51)', () => {
  it('keeps only valid UUIDs', () => {
    trustedDevice.set('0192f0a0-0000-7000-8000-0000000000f1');
    expect(trustedDevice.get()).toBe('0192f0a0-0000-7000-8000-0000000000f1');
    localStorage.setItem('guestit.lastLocationId', '<script>');
    expect(lastLocation.get()).toBeNull();
    trustedDevice.set(null);
    expect(trustedDevice.get()).toBeNull();
  });

  it('remembers only a supported interface language', () => {
    expect(uiLocale.get()).toBeNull();
    uiLocale.set('en');
    expect(uiLocale.get()).toBe('en');
    uiLocale.set('fr');
    expect(uiLocale.get()).toBe('fr');
    localStorage.setItem('guestit.locale', 'es');
    expect(uiLocale.get()).toBeNull();
  });

  it.each([
    ['/l/x/reservations?date=2026-11-14', '/l/x/reservations?date=2026-11-14'],
    ['//evil.example/x', null],
    ['https://evil.example', null],
    ['/\\evil.example', null],
    ['/login', null],
    ['/reset-password', null],
    [null, null],
  ])('safeNext(%s) = %s', (input, expected) => {
    expect(safeNext(input)).toBe(expected);
  });
});

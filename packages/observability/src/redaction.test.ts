import { describe, expect, it } from 'vitest';
import { acceptCorrelationId, newCorrelationId } from './correlation.ts';
import {
  assertErrorMonitoringConfig,
  InvalidErrorMonitoringDsnError,
  parseErrorMonitoringDsn,
  scrubMonitoringEvent,
} from './error-reporter.ts';
import { isRedactedKey, redact, REDACTED, scrubText } from './redaction.ts';

// Assembled at run time so the repository's secret scanner does not flag the fixture.
const FAKE_JWT = ['eyJhbGciOiJub25lIn0', 'eyJzdWIiOiJ0ZXN0In0', 'ZmFrZXNpZ25hdHVyZQ'].join('.');

describe('redaction list (acceptance B02-5)', () => {
  it('covers passwords, PINs, tokens, cookies, email addresses and phone numbers', () => {
    for (const key of [
      'password',
      'newPassword',
      'pin',
      'pinHash',
      'token',
      'accessToken',
      'refresh_token',
      'cookie',
      'Set-Cookie',
      'authorization',
      'sessionId',
      'csrfToken',
      'email',
      'guestEmail',
      'phone',
      'phone_number',
      'contactPhone',
      'apiKey',
      'clientSecret',
    ]) {
      expect(isRedactedKey(key), key).toBe(true);
    }
  });

  it('keeps ordinary fields', () => {
    for (const key of [
      'status',
      'code',
      'operation',
      'durationMs',
      'correlationId',
      'partySize',
      'shipping',
      'pinned',
    ]) {
      expect(isRedactedKey(key), key).toBe(false);
    }
  });

  it('redacts by key at any depth, whatever the value type', () => {
    const out = redact({
      user: { email: 'anna@example.nl', profile: { phone: '+31 6 1234 5678', pin: 123456 } },
      headers: { cookie: 'sid=abc', authorization: 'Bearer abc.def.ghi' },
      list: [{ password: 'hunter2' }],
      partySize: 4,
    });
    expect(out).toEqual({
      user: { email: REDACTED, profile: { phone: REDACTED, pin: REDACTED } },
      headers: { cookie: REDACTED, authorization: REDACTED },
      list: [{ password: REDACTED }],
      partySize: 4,
    });
  });

  it('masks identifiers and credentials inside free text', () => {
    const text = scrubText(
      'guest anna.devries+test@example.co.uk called from +31 6 1234 5678, 0612345678 and 020 123 4567 ' +
        `with Authorization: Bearer fake-token-aaaa and ${FAKE_JWT}`,
    );
    expect(text).not.toMatch(/anna|example|1234 5678|0612345678|123 4567|fake-token-aaaa|eyJhbGci/);
    expect(text).toContain('[email]');
    expect(text).toContain('[phone]');
    expect(text).toContain(`Bearer ${REDACTED}`);
  });

  it('removes credentials from connection strings', () => {
    const text = scrubText('connect failed: postgres://app_user:pw-aaaaaaaa@db.internal:5432/guestit');
    expect(text).not.toMatch(/app_user|pw-aaaaaaaa/);
    expect(text).toContain(`postgres://${REDACTED}@db.internal:5432/guestit`);
  });

  it('leaves dates, times, durations and ids readable', () => {
    const text = 'at 2026-11-12T18:30:00.000Z took 1234567 ms id 0f8fad5b-d9cb-469f-a165-70867728950e v0.1.0';
    expect(scrubText(text)).toBe(text);
  });

  it('turns errors into scrubbed records and survives cycles', () => {
    const error = new Error('login failed for jan@example.nl');
    const cyclic: Record<string, unknown> = { name: 'loop' };
    cyclic.self = cyclic;
    const out = redact({ err: error, cyclic }) as { err: { type: string; message: string; stack: string } };
    expect(out.err.type).toBe('Error');
    expect(out.err.message).toBe('login failed for [email]');
    expect(out.err.stack).not.toContain('jan@example.nl');
    expect(JSON.stringify(out)).toContain('[circular]');
  });
});

describe('correlation ids', () => {
  it('keeps a valid incoming id and replaces an invalid one', () => {
    expect(acceptCorrelationId('0f8fad5b-d9cb-469f-a165-70867728950e')).toBe('0f8fad5b-d9cb-469f-a165-70867728950e');
    for (const bad of [undefined, '', 'x', 'evil\nline injected here', 'a'.repeat(200)]) {
      const id = acceptCorrelationId(bad);
      expect(id).not.toBe(bad);
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it('generates unique ids', () => {
    expect(newCorrelationId()).not.toBe(newCorrelationId());
  });
});

describe('error-monitoring configuration (register DR-08; block B26, DR-107 c)', () => {
  it('a Sentry-protocol DSN switches monitoring on; unset or empty leaves it off', () => {
    expect(parseErrorMonitoringDsn('https://key@monitoring.example.eu/1')).toBe('https://key@monitoring.example.eu/1');
    expect(parseErrorMonitoringDsn('https://key@glitchtip.example.eu/errors/42')).not.toBeNull();
    expect(parseErrorMonitoringDsn(undefined)).toBeNull();
    expect(parseErrorMonitoringDsn('  ')).toBeNull();
    expect(() => assertErrorMonitoringConfig(undefined)).not.toThrow();
  });

  it('fails loudly on a DSN that is not one, and never echoes it', () => {
    for (const dsn of [
      'not a url',
      'ftp://key@host.example/1',
      'https://host.example/1',
      'https://key@host.example/abc',
    ]) {
      expect(() => assertErrorMonitoringConfig(dsn), dsn).toThrow(InvalidErrorMonitoringDsnError);
      try {
        parseErrorMonitoringDsn(dsn);
      } catch (error) {
        expect((error as Error).message).not.toContain(dsn);
      }
    }
  });
});

describe('what is sent to error monitoring (block B26, DR-107 c)', () => {
  it('scrubs messages, redacts extra data and drops request, user, breadcrumbs and host name', () => {
    const event = scrubMonitoringEvent({
      message: 'mail to ann@example.nl failed',
      exception: { values: [{ type: 'Error', value: 'guest +31 6 1234 5678 not found' }] },
      request: { url: '/manage/abc', cookies: { session: 'x' } },
      user: { email: 'ann@example.nl' },
      breadcrumbs: [{ message: 'GET /guests?q=ann' }],
      server_name: 'api-7f9c',
      extra: { guestEmail: 'ann@example.nl', attempts: 3 },
      tags: { operation: 'job notification.send', correlationId: 'c-1' },
    });
    expect(event.message).toBe('mail to [email] failed');
    expect(event.exception?.values?.[0]?.value).toBe('guest [phone] not found');
    expect(event).not.toHaveProperty('request');
    expect(event).not.toHaveProperty('user');
    expect(event).not.toHaveProperty('breadcrumbs');
    expect(event).not.toHaveProperty('server_name');
    expect(event.extra).toEqual({ guestEmail: REDACTED, attempts: 3 });
    expect(event.tags).toEqual({ operation: 'job notification.send', correlationId: 'c-1' });
  });
});

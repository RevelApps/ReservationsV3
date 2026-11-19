import { describe, expect, it } from 'vitest';
import { isOptOut, lastClosedMonth, MessagingWebhookEvent, smsSegments, usageMonthOf } from './messaging.ts';

// Block B36 — the normalised provider events, opt-out words, SMS segments and
// the usage months (DR-100).

describe('MessagingWebhookEvent', () => {
  it('accepts a delivery report and an inbound SMS; refuses the rest', () => {
    expect(
      MessagingWebhookEvent.safeParse({
        id: 'ev-1',
        type: 'delivery',
        channel: 'sms',
        messageId: 'sim-1',
        status: 'delivered',
        occurredAt: '2026-11-19T10:00:00Z',
        segments: 2,
      }).success,
    ).toBe(true);
    expect(
      MessagingWebhookEvent.safeParse({
        id: 'ev-2',
        type: 'inbound',
        channel: 'sms',
        from: '+31612345678',
        text: 'STOP',
        occurredAt: '2026-11-19T10:00:00Z',
      }).success,
    ).toBe(true);
    for (const bad of [
      {
        id: 'x',
        type: 'delivery',
        channel: 'sms',
        messageId: 'm',
        status: 'opened',
        occurredAt: '2026-11-19T10:00:00Z',
      },
      {
        id: 'x',
        type: 'inbound',
        channel: 'sms',
        from: '0612345678',
        text: 'STOP',
        occurredAt: '2026-11-19T10:00:00Z',
      },
      {
        id: '',
        type: 'delivery',
        channel: 'email',
        messageId: 'm',
        status: 'delivered',
        occurredAt: '2026-11-19T10:00:00Z',
      },
      {
        id: 'x',
        type: 'delivery',
        channel: 'email',
        messageId: 'm',
        status: 'failed',
        occurredAt: '2026-11-19T10:00:00Z',
        errorCode: 'Mailbox of jan@example.nl full',
      },
    ]) {
      expect(MessagingWebhookEvent.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('isOptOut', () => {
  it('knows STOP and the Dutch words, case- and space-insensitive; nothing else', () => {
    for (const text of ['STOP', ' stop ', 'Stop.', 'AFMELDEN', 'uitschrijven!', 'unsubscribe']) {
      expect(isOptOut(text), text).toBe(true);
    }
    for (const text of ['stop sending me this', 'ok', 'Bedankt', '']) expect(isOptOut(text), text).toBe(false);
  });
});

describe('smsSegments', () => {
  it('GSM-7: 160 in one, 153 per part; extension characters count twice', () => {
    expect(smsSegments('a'.repeat(160))).toBe(1);
    expect(smsSegments('a'.repeat(161))).toBe(2);
    expect(smsSegments('a'.repeat(306))).toBe(2);
    expect(smsSegments('a'.repeat(307))).toBe(3);
    expect(smsSegments('€'.repeat(80))).toBe(1);
    expect(smsSegments('€'.repeat(81))).toBe(2);
  });

  it('UCS-2 for other characters: 70 in one, 67 per part', () => {
    expect(smsSegments('ł'.repeat(70))).toBe(1);
    expect(smsSegments('ł'.repeat(71))).toBe(2);
    expect(smsSegments(`${'a'.repeat(100)}🙂`)).toBe(2);
  });
});

describe('usage months (DR-100 c)', () => {
  it('a month is in UTC; the previous month closes on the 5th', () => {
    expect(usageMonthOf(new Date('2026-11-30T23:30:00Z'))).toBe('2026-11');
    expect(lastClosedMonth(new Date('2026-12-04T23:59:59Z'))).toBe('2026-10');
    expect(lastClosedMonth(new Date('2026-12-05T00:00:00Z'))).toBe('2026-11');
    expect(lastClosedMonth(new Date('2027-01-05T00:00:00Z'))).toBe('2026-12');
    expect(lastClosedMonth(new Date('2027-01-02T00:00:00Z'))).toBe('2026-11');
  });
});

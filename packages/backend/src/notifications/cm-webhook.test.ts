import { CmInboundMessage, CmStatusReport, MessagingDeliveryEvent, MessagingInboundEvent } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import {
  cmInboundEvent,
  cmIpAllowed,
  cmLocalInstant,
  cmNumberToE164,
  cmStatusEvents,
  cmTokenMatches,
  cmWebhookFromEnv,
  sameNumber,
} from './cm-webhook.ts';

// FEAT-026 P3 part B (DR-177): CM.com's callbacks mapped onto the normalised
// webhook events. Fake payloads in the documented shapes only; CM.com is never called.

const NOW = new Date('2027-05-12T10:00:00.000Z');
const REFERENCE = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const SENDER = '+3197010203040';

const status = (code: number | string, extra: Record<string, unknown> = {}) =>
  CmStatusReport.parse({
    messages: {
      msg: {
        received: '2027-05-12T12:01:30',
        to: '0031612345678',
        reference: REFERENCE,
        status: { code, errorCode: null, errorDescription: null },
        operator: '20408',
        ...extra,
      },
    },
  });

describe('CM.com status reports', () => {
  it('delivered (2): a delivery event for our reference, at CM.com’s local time read in Amsterdam', () => {
    const [event] = cmStatusEvents(status(2), NOW);
    expect(MessagingDeliveryEvent.parse(event)).toEqual({
      id: `cm:${REFERENCE}:2`,
      type: 'delivery',
      channel: 'sms',
      messageId: REFERENCE,
      status: 'delivered',
      // 12:01:30 CEST is 10:01:30 UTC.
      occurredAt: '2027-05-12T10:01:30.000Z',
    });
  });

  it('failed (3) and rejected (1): failed, with a short error class and never CM.com’s free text', () => {
    const failed = cmStatusEvents(
      status(3, { status: { code: 3, errorCode: 12, errorDescription: 'Handset error' } }),
      NOW,
    );
    expect(failed[0]).toMatchObject({ status: 'failed', errorCode: 'cm_12' });
    expect(JSON.stringify(failed)).not.toContain('Handset');
    const rejected = cmStatusEvents(status(1), NOW);
    expect(rejected[0]).toMatchObject({ id: `cm:${REFERENCE}:1`, status: 'failed', errorCode: 'cm_rejected' });
    expect(cmStatusEvents(status(3), NOW)[0]!.errorCode).toBe('cm_failed');
  });

  it('accepted (0) and read (4) change nothing; a message without our reference is left out', () => {
    expect(cmStatusEvents(status(0), NOW)).toEqual([]);
    expect(cmStatusEvents(status(4), NOW)).toEqual([]);
    expect(cmStatusEvents(status(2, { reference: undefined }), NOW)).toEqual([]);
    expect(cmStatusEvents(status(2, { reference: '  ' }), NOW)).toEqual([]);
  });

  it('accepts the code as a string and several messages in one report (unconfirmed shapes)', () => {
    expect(cmStatusEvents(status('2'), NOW)).toHaveLength(1);
    const many = CmStatusReport.parse({
      messages: {
        msg: [
          { reference: 'a', status: { code: 2 } },
          { reference: 'b', status: { code: 3 } },
          { reference: 'c', status: { code: 0 } },
        ],
      },
    });
    expect(cmStatusEvents(many, NOW).map((event) => event.id)).toEqual(['cm:a:2', 'cm:b:3']);
  });

  it('the same report twice gives the same event id (a duplicate for the webhook path)', () => {
    expect(cmStatusEvents(status(2), NOW)[0]!.id).toBe(cmStatusEvents(status(2), NOW)[0]!.id);
  });

  it('an unreadable or non-existent local time falls back to the time of receipt', () => {
    expect(cmStatusEvents(status(2, { received: 'yesterday' }), NOW)[0]!.occurredAt).toBe(NOW.toISOString());
    // 02:30 on the last Sunday of March does not exist in Amsterdam.
    expect(cmLocalInstant('2027-03-28T02:30:00')).toBeNull();
    // 02:30 on the last Sunday of October occurs twice.
    expect(cmLocalInstant('2027-10-31T02:30:00')).toBeNull();
    expect(cmLocalInstant('2027-01-15 09:00:05')?.toISOString()).toBe('2027-01-15T08:00:05.000Z');
  });

  it('refuses a body that is not a status report', () => {
    expect(CmStatusReport.safeParse({ messages: {} }).success).toBe(false);
    expect(CmStatusReport.safeParse({ type: 'delivery' }).success).toBe(false);
  });
});

const reply = (text: string, extra: Record<string, unknown> = {}) =>
  CmInboundMessage.parse({
    from: { number: '0031612345678', name: null },
    to: { number: '00' + SENDER.slice(1) },
    message: { text, media: null, custom: null },
    reference: null,
    groupings: null,
    timeUtc: '2027-05-12T09:59:00',
    channel: 'SMS',
    ...extra,
  });

describe('CM.com incoming SMS', () => {
  it('a reply to the shared number: an inbound event from the guest’s number in E.164', () => {
    const event = cmInboundEvent(reply('STOP'), SENDER, NOW);
    expect(MessagingInboundEvent.parse(event)).toMatchObject({
      type: 'inbound',
      channel: 'sms',
      from: '+31612345678',
      text: 'STOP',
      occurredAt: '2027-05-12T09:59:00.000Z',
    });
    expect(event!.id).toMatch(/^cm:in:[0-9a-f]{64}$/);
  });

  it('CM.com’s retry of the same reply has the same id; another reply another', () => {
    const first = cmInboundEvent(reply('STOP'), SENDER, NOW)!;
    expect(cmInboundEvent(reply('STOP'), SENDER, new Date('2027-05-12T11:00:00Z'))!.id).toBe(first.id);
    expect(cmInboundEvent(reply('STOP', { timeUtc: '2027-05-13T09:00:00' }), SENDER, NOW)!.id).not.toBe(first.id);
  });

  it('is ignored when sent to another number, from no phone number, or empty', () => {
    expect(cmInboundEvent(reply('STOP', { to: { number: '+3197099999999' } }), SENDER, NOW)).toBeNull();
    expect(cmInboundEvent(reply('STOP', { to: undefined }), SENDER, NOW)).toBeNull();
    expect(cmInboundEvent(reply('STOP', { from: { number: 'Guestit' } }), SENDER, NOW)).toBeNull();
    expect(cmInboundEvent(reply('   '), SENDER, NOW)).toBeNull();
  });

  it('numbers as CM.com may send them', () => {
    expect(cmNumberToE164('0031612345678')).toBe('+31612345678');
    expect(cmNumberToE164('31612345678')).toBe('+31612345678');
    expect(cmNumberToE164('+31 6 1234 5678')).toBe('+31612345678');
    expect(cmNumberToE164('0612345678')).toBeNull();
    expect(sameNumber('+3197010203040', '003197010203040')).toBe(true);
    expect(sameNumber('+3197010203040', '+3197010203041')).toBe(false);
    expect(sameNumber('1234', '1234')).toBe(true);
    expect(sameNumber('1234', '01234')).toBe(false);
  });
});

describe('protecting the CM.com route', () => {
  const TOKEN = 'abcdefghijklmnopqrstuvwxyz012345';

  it('the token is compared in constant time and must match exactly', () => {
    expect(cmTokenMatches(TOKEN, TOKEN)).toBe(true);
    expect(cmTokenMatches(TOKEN, `${TOKEN}x`)).toBe(false);
    expect(cmTokenMatches(TOKEN, TOKEN.slice(1))).toBe(false);
    expect(cmTokenMatches(TOKEN, undefined)).toBe(false);
    expect(cmTokenMatches(TOKEN, 'x'.repeat(300))).toBe(false);
  });

  it('reads the token and the allowlist from the environment; a short token or a bad range stops the start', () => {
    expect(cmWebhookFromEnv({})).toEqual({ token: null, allowedIps: null });
    expect(cmWebhookFromEnv({ CM_WEBHOOK_TOKEN: TOKEN }).token).toBe(TOKEN);
    expect(() => cmWebhookFromEnv({ CM_WEBHOOK_TOKEN: 'short' })).toThrow(/CM_WEBHOOK_TOKEN/);
    expect(() => cmWebhookFromEnv({ CM_WEBHOOK_ALLOWED_IPS: 'not-an-ip' })).toThrow(/CM_WEBHOOK_ALLOWED_IPS/);
    expect(() => cmWebhookFromEnv({ CM_WEBHOOK_ALLOWED_IPS: '10.0.0.0/40' })).toThrow(/CM_WEBHOOK_ALLOWED_IPS/);
  });

  it('the allowlist takes CM.com’s published ranges; no allowlist lets every address through', () => {
    const { allowedIps } = cmWebhookFromEnv({
      CM_WEBHOOK_ALLOWED_IPS: '31.169.56.0/21, 85.119.48.0/21, 188.94.184.0/22',
    });
    expect(cmIpAllowed(allowedIps, '31.169.60.12')).toBe(true);
    expect(cmIpAllowed(allowedIps, '::ffff:85.119.55.1')).toBe(true);
    expect(cmIpAllowed(allowedIps, '188.94.188.1')).toBe(false);
    expect(cmIpAllowed(allowedIps, '203.0.113.9')).toBe(false);
    expect(cmIpAllowed(allowedIps, null)).toBe(false);
    expect(cmIpAllowed(null, '203.0.113.9')).toBe(true);
  });
});

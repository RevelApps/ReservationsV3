import { createHash, timingSafeEqual } from 'node:crypto';
import { BlockList, isIPv4, isIPv6 } from 'node:net';
import {
  CM_STATUS,
  type CmInboundMessage,
  type CmStatusMessage,
  type CmStatusReport,
  type MessagingDeliveryEvent,
  type MessagingInboundEvent,
} from '@guestit/contracts';
import { resolveLocal } from '../time/time.ts';

/**
 * CM.com's status reports and replies mapped onto the normalised webhook
 * events of block B36 (FEAT-026 P3, part B; DR-177), so the one webhook path
 * (MessagingWebhookService) applies them: the message status, the usage
 * ledger and the STOP handling exist once.
 *
 * CM.com signs nothing. The route is protected by a secret path token
 * (`CM_WEBHOOK_TOKEN`, at least 32 characters, compared in constant time), an
 * optional IP allowlist (`CM_WEBHOOK_ALLOWED_IPS`, comma-separated CIDRs) and
 * the public rate limit. The body is a hint: a status changes only a message
 * Guestit sent with that `reference` (our notification id), and only to a
 * status newer than the one known; a reply only acts as an opt-out word.
 */

export interface CmWebhookSetup {
  token: string | null;
  allowedIps: BlockList | null;
}

/** Reads the token and the allowlist; an invalid allowlist or a short token stops the api at start. */
export function cmWebhookFromEnv(env: Record<string, string | undefined>): CmWebhookSetup {
  const token = env.CM_WEBHOOK_TOKEN?.trim() ?? '';
  if (token !== '' && !/^[A-Za-z0-9_-]{32,128}$/.test(token)) {
    throw new Error('CM_WEBHOOK_TOKEN must be 32-128 characters of A-Z, a-z, 0-9, _ or -');
  }
  const ranges = (env.CM_WEBHOOK_ALLOWED_IPS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  let allowedIps: BlockList | null = null;
  if (ranges.length > 0) {
    allowedIps = new BlockList();
    for (const range of ranges) {
      const [address, bits] = range.split('/');
      const family = address && isIPv4(address) ? 'ipv4' : address && isIPv6(address) ? 'ipv6' : null;
      if (!family) throw new Error(`CM_WEBHOOK_ALLOWED_IPS: not an IP range: ${range}`);
      if (bits === undefined) allowedIps.addAddress(address!, family);
      else {
        const prefix = Number(bits);
        if (!Number.isInteger(prefix) || prefix < 0 || prefix > (family === 'ipv4' ? 32 : 128)) {
          throw new Error(`CM_WEBHOOK_ALLOWED_IPS: not an IP range: ${range}`);
        }
        allowedIps.addSubnet(address!, prefix, family);
      }
    }
  }
  return { token: token === '' ? null : token, allowedIps };
}

/** Constant-time comparison of the path token: both sides are hashed first, so their lengths never leak. */
export function cmTokenMatches(expected: string, received: string | undefined): boolean {
  if (!received || received.length > 256) return false;
  const a = createHash('sha256').update(expected).digest();
  const b = createHash('sha256').update(received).digest();
  return timingSafeEqual(a, b);
}

/** Is the caller inside the allowlist (no allowlist: everyone; an IPv4-mapped IPv6 address counts as IPv4)? */
export function cmIpAllowed(allowed: BlockList | null, ip: string | null | undefined): boolean {
  if (!allowed) return true;
  if (!ip) return false;
  const plain = ip.startsWith('::ffff:') && isIPv4(ip.slice(7)) ? ip.slice(7) : ip;
  if (isIPv4(plain)) return allowed.check(plain, 'ipv4');
  if (isIPv6(plain)) return allowed.check(plain, 'ipv6');
  return false;
}

/** A phone number as CM.com may send it (`0031…`, `31…`, `+31…`) in E.164, or null. */
export function cmNumberToE164(value: string): string | null {
  const compact = value.replace(/[\s()-]/g, '');
  const digits = compact.startsWith('+') ? compact.slice(1) : compact.startsWith('00') ? compact.slice(2) : compact;
  if (!/^[1-9]\d{6,14}$/.test(digits)) return null;
  return `+${digits}`;
}

/** Do two numbers name the same line? Compared on their last nine digits (a shortcode needs an exact match). */
export function sameNumber(a: string, b: string): boolean {
  const left = a.replace(/\D/g, '').replace(/^00/, '');
  const right = b.replace(/\D/g, '').replace(/^00/, '');
  if (left === '' || right === '') return false;
  if (left.length < 9 || right.length < 9) return left === right;
  return left.slice(-9) === right.slice(-9);
}

/**
 * CM.com's `received` (local time in the Netherlands, no offset, ADR 0016:
 * read in Europe/Amsterdam). A time that does not exist or occurs twice, or
 * any other shape, gives null: the caller then uses the time of receipt.
 */
export function cmLocalInstant(value: string | undefined): Date | null {
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(value ?? '');
  if (!match) return null;
  const [, date, hours, minutes, seconds] = match;
  const resolved = resolveLocal(date!, `${hours}:${minutes}`, 'Europe/Amsterdam');
  if (resolved.kind !== 'ok') return null;
  return new Date(resolved.instant.getTime() + Number(seconds ?? 0) * 1000);
}

/**
 * The delivery events of a status report: 2 delivered; 1 rejected and 3
 * failed (error class `cm_<errorCode>`); 0 accepted and 4 read change nothing
 * and are left out. A message without our reference is left out. The event
 * id is `cm:<reference>:<code>`, so a repeated report is a duplicate.
 */
export function cmStatusEvents(report: CmStatusReport, receivedAt: Date): MessagingDeliveryEvent[] {
  const messages: CmStatusMessage[] = Array.isArray(report.messages.msg) ? report.messages.msg : [report.messages.msg];
  const events: MessagingDeliveryEvent[] = [];
  for (const message of messages) {
    const reference = message.reference?.trim();
    if (!reference) continue;
    const code = message.status.code;
    if (code !== CM_STATUS.delivered && code !== CM_STATUS.failed && code !== CM_STATUS.rejected) continue;
    const failed = code !== CM_STATUS.delivered;
    const errorCode = failed ? cmErrorCode(code, message.status.errorCode) : undefined;
    events.push({
      id: `cm:${reference}:${code}`.slice(0, 200),
      type: 'delivery',
      channel: 'sms',
      messageId: reference.slice(0, 300),
      status: failed ? 'failed' : 'delivered',
      occurredAt: (cmLocalInstant(message.received) ?? receivedAt).toISOString(),
      ...(errorCode ? { errorCode } : {}),
    });
  }
  return events;
}

function cmErrorCode(code: number, errorCode: number | string | null | undefined): string {
  const detail = errorCode === null || errorCode === undefined ? '' : String(errorCode).trim();
  if (/^\d{1,6}$/.test(detail)) return `cm_${detail}`;
  return code === CM_STATUS.rejected ? 'cm_rejected' : 'cm_failed';
}

/**
 * The reply as a normalised inbound event, or null when it is not for us:
 * sent to another number than Guestit's shared sender (`to` must match
 * `SMS_SENDER_ID`), from a number that is not a phone number, or empty. CM.com
 * sends no event id: it is derived from the sender, the receiver, the time and
 * the text, so CM.com's retries are duplicates.
 */
export function cmInboundEvent(
  message: CmInboundMessage,
  sender: string,
  receivedAt: Date,
): MessagingInboundEvent | null {
  if (!message.to || !sameNumber(message.to.number, sender)) return null;
  const from = cmNumberToE164(message.from.number);
  const text = (message.message.text ?? '').trim();
  if (!from || text === '') return null;
  const parsed = message.timeUtc
    ? new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(message.timeUtc) ? message.timeUtc : `${message.timeUtc}Z`)
    : null;
  const occurredAt = parsed && !Number.isNaN(parsed.getTime()) ? parsed : receivedAt;
  // Without CM.com's time a retry cannot be told from a new reply: the minute of receipt stands in (a STOP is
  // harmless to repeat by its state; another reply could then be stored twice).
  const moment = message.timeUtc ?? receivedAt.toISOString().slice(0, 16);
  const id = createHash('sha256').update([from, message.to.number, moment, text].join('|')).digest('hex');
  return { id: `cm:in:${id}`, type: 'inbound', channel: 'sms', from, text, occurredAt: occurredAt.toISOString() };
}

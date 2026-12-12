import type { SmsMessage, SmsSent, SmsTransport } from '../email/transport.ts';

/**
 * The CM.com SMS adapter (FEAT-026 P2; registers DR-06, DR-166, DR-176),
 * written against CM.com's public Business Messaging API as documented on
 * developers.cm.com (checked 2026-12-12):
 *
 * Confirmed in the documentation:
 * - `POST https://gw.messaging.cm.com/v1.0/message`, JSON, the product token
 *   in the `X-CM-PRODUCTTOKEN` header (the token in the body is deprecated);
 * - the body `{ messages: { msg: [{ from, to: [{ number }], body: { type,
 *   content }, reference, allowedChannels, minimumNumberOfMessageParts,
 *   maximumNumberOfMessageParts }] } }`, `body.type: "auto"` lets the gateway
 *   choose GSM-7 or Unicode, at most 8 parts advised;
 * - the answer `{ details, errorCode, messages: [{ to, status: "Accepted" |
 *   "Rejected", reference, parts, messageDetails, messageErrorCode }] }`;
 *   HTTP 200 may still hold a rejected message; 400 = the whole request failed
 *   (authentication, balance, product token, malformed); errorCode 0 = OK;
 * - acceptance is not delivery: delivery comes from status reports, which
 *   carry our `reference` but no part count and no signature (IP ranges only).
 *
 * Not confirmed (to verify on the test account, DR-07):
 * - whether `to.number` accepts `+31…`; the documentation's examples use the
 *   `0031…` form, which is what this adapter sends;
 * - the maximum length of `reference` (we send the notification id, a UUID);
 * - whether the shared 097 number as `from` makes replies arrive at our
 *   inbound webhook (the inbound and status-report mapping is not built:
 *   with CM.com there are no delivered statuses and no STOP until it is).
 *
 * No number and no text is ever logged or put in an error message.
 */

export const CM_ENDPOINT = 'https://gw.messaging.cm.com/v1.0/message';
/** CM.com's advice: at most 8 parts; our campaign texts never need more (SMS_LIMITS.maxSegments). */
export const CM_MAX_PARTS = 8;
const TIMEOUT_MS = 15_000;

export interface CmConfig {
  productToken: string;
  /** The default sender: Guestit's shared 097 number (reply-capable) or an alphanumeric name. */
  sender: string;
  endpoint?: string;
}

/** A request CM.com refused: retrying the same message does not help (`provider_rejected`). */
export class CmRejectedError extends Error {
  constructor(readonly code: string) {
    super(`cm.com rejected the message (${code})`);
    this.name = 'CmRejectedError';
  }
}

/** CM.com's examples write numbers as 00 + country code; an E.164 number is turned into that form. */
export function cmNumber(e164: string): string {
  const digits = e164.replace(/[\s-]/g, '');
  return digits.startsWith('+') ? `00${digits.slice(1)}` : digits;
}

/** A number sender (digits, optionally with +) can receive replies; an alphanumeric name cannot. */
export function isNumberSender(sender: string): boolean {
  return /^\+?\d{3,16}$/.test(sender.replace(/\s/g, ''));
}

interface CmAnswer {
  details?: unknown;
  errorCode?: unknown;
  messages?: { status?: unknown; reference?: unknown; parts?: unknown; messageErrorCode?: unknown }[];
}

export function cmSmsTransport(config: CmConfig, fetchImpl: typeof fetch = fetch): SmsTransport {
  const endpoint = config.endpoint ?? CM_ENDPOINT;
  return {
    available: true,
    provider: 'cm',
    replyCapable: isNumberSender(config.sender),
    async send(message: SmsMessage): Promise<SmsSent> {
      if (!message.reference) throw new Error('cm.com: a message needs our reference (the notification id)');
      const body = {
        messages: {
          msg: [
            {
              allowedChannels: ['SMS'],
              from: message.from ?? config.sender,
              to: [{ number: cmNumber(message.to) }],
              body: { type: 'auto', content: message.text },
              reference: message.reference,
              minimumNumberOfMessageParts: 1,
              maximumNumberOfMessageParts: CM_MAX_PARTS,
            },
          ],
        },
      };
      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'X-CM-PRODUCTTOKEN': config.productToken,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        // A network failure or timeout: the outcome is unknown; the job retries (at least once, DR-74).
        throw new Error('cm.com unavailable');
      }
      if (response.status >= 500) throw new Error('cm.com unavailable');
      // An answer that is not JSON reads as a rejection below.
      const answer: CmAnswer = await response.json().then(
        (value: unknown) => (value && typeof value === 'object' ? (value as CmAnswer) : {}),
        () => ({}),
      );
      const code = typeof answer.errorCode === 'number' ? answer.errorCode : null;
      const first = Array.isArray(answer.messages) ? answer.messages[0] : undefined;
      if (response.status === 400 || code !== 0 || !first || first.status !== 'Accepted') {
        const messageCode = typeof first?.messageErrorCode === 'number' ? first.messageErrorCode : null;
        throw new CmRejectedError(`http_${response.status}_error_${code ?? 'none'}_message_${messageCode ?? 'none'}`);
      }
      const parts = typeof first.parts === 'number' && first.parts > 0 ? first.parts : undefined;
      // The answer has no message id of CM.com's own: its status reports match on our reference.
      return { messageId: message.reference, ...(parts ? { parts } : {}) };
    },
  };
}

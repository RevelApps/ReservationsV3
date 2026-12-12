import { randomUUID } from 'node:crypto';
import { createTransport } from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Guest messages (block B22b): the HTML part, rendered by the server in a fixed layout. */
  html?: string;
  /** The sender's display name (`<restaurant> via Guestit`, DR-74 h); the address stays EMAIL_FROM_ADDRESS. */
  fromName?: string;
  replyTo?: string;
  /**
   * FEAT-026 (DR-175): a campaign's sender address — MARKETING_FROM_ADDRESS, or the organisation's own
   * verified address; absent = EMAIL_FROM_ADDRESS.
   */
  fromAddress?: string;
  /** FEAT-026 (RFC 8058): extra headers, only `List-Unsubscribe` and `List-Unsubscribe-Post`. */
  headers?: Record<string, string>;
  /** FEAT-026 (O5): the provider's stream; `marketing` keeps campaigns apart from booking e-mails. */
  stream?: 'transactional' | 'marketing';
}

/** What the provider answered: its message id, matched later by its delivery webhook (block B36). */
export interface SentMessage {
  messageId: string | null;
}

/** Where emails go: SMTP locally (the mail catcher); the production provider follows DR-06. */
export interface MailTransport {
  /** The name recorded on the message (`notification.provider`), e.g. `smtp`. */
  readonly provider?: string;
  send(message: MailMessage): Promise<SentMessage | void>;
}

/** SMTP_URL, e.g. smtp://localhost:1025 for the docker compose mail catcher. */
export function smtpTransport(url: string, from: string): MailTransport {
  const transporter = createTransport(url);
  return {
    provider: 'smtp',
    async send(message) {
      const address = message.fromAddress ?? from;
      // SMTP (the local mail catcher) has no streams: the stream is a header, so it can be seen in the catcher.
      const headers = {
        ...(message.headers ?? {}),
        ...(message.stream === 'marketing' ? { 'X-Guestit-Stream': 'marketing' } : {}),
      };
      const info = (await transporter.sendMail({
        from: message.fromName ? { name: message.fromName, address } : address,
        to: message.to,
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
        ...(message.replyTo ? { replyTo: message.replyTo } : {}),
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
      })) as { messageId?: string };
      return { messageId: info.messageId ?? null };
    },
  };
}

/** Delivery is not configured: every job fails, retries and finally raises an alert; rows stay pending. */
export class EmailDeliveryOffError extends Error {
  constructor() {
    super('email delivery is not configured (EMAIL_PROVIDER=smtp with SMTP_URL; provider in block B22)');
    this.name = 'EmailDeliveryOffError';
  }
}

/**
 * SMS to guests (block B22b; DR-74 d; block B36; DR-100). While a location's
 * switch is off no SMS is queued; without a provider (`noSmsTransport`) no
 * SMS is ever sent. The simulated provider (`simulatedSmsTransport`) stands in
 * for the real one until DR-06 chooses it, and is refused in production.
 */
export interface SmsMessage {
  to: string;
  text: string;
}

export interface SmsTransport {
  readonly available: boolean;
  /** The name recorded on the message and expected on its delivery webhook. */
  readonly provider: string;
  send(message: SmsMessage): Promise<{ messageId: string }>;
}

export const noSmsTransport: SmsTransport = {
  available: false,
  provider: 'none',
  send: () => Promise.reject(new Error('SMS sending is not configured (MESSAGING_PROVIDER)')),
};

/**
 * The simulated SMS provider: accepts every message and answers a message id;
 * its delivery reports arrive through the signed webhook like a real
 * provider's (in tests and the end-to-end suite they are posted by the test).
 * Nothing leaves the machine, and neither the number nor the text is logged.
 */
export function simulatedSmsTransport(): SmsTransport {
  return {
    available: true,
    provider: 'simulated',
    send: () => Promise.resolve({ messageId: `sim-sms-${randomUUID()}` }),
  };
}

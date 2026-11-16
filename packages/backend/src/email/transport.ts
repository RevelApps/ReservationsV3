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
}

/** Where emails go: SMTP locally (the mail catcher); the production provider follows DR-06 (block B36). */
export interface MailTransport {
  send(message: MailMessage): Promise<void>;
}

/** SMTP_URL, e.g. smtp://localhost:1025 for the docker compose mail catcher. */
export function smtpTransport(url: string, from: string): MailTransport {
  const transporter = createTransport(url);
  return {
    async send(message) {
      await transporter.sendMail({
        from: message.fromName ? { name: message.fromName, address: from } : from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
        ...(message.replyTo ? { replyTo: message.replyTo } : {}),
      });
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
 * SMS to guests (block B22b; DR-74 d): the interface only. Sending, opt-out,
 * delivery webhooks and the usage ledger arrive with block B36; until then no
 * SMS is ever sent (`noSmsTransport`), and while a location's switch is off
 * no SMS is even queued.
 */
export interface SmsMessage {
  to: string;
  text: string;
}

export interface SmsTransport {
  readonly available: boolean;
  send(message: SmsMessage): Promise<void>;
}

export const noSmsTransport: SmsTransport = {
  available: false,
  send: () => Promise.reject(new Error('SMS sending is not available before block B36')),
};

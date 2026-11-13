import { createTransport } from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/** Where emails go: SMTP locally (the mail catcher), the provider of block B22 in production. */
export interface MailTransport {
  send(message: MailMessage): Promise<void>;
}

/** SMTP_URL, e.g. smtp://localhost:1025 for the docker compose mail catcher. */
export function smtpTransport(url: string, from: string): MailTransport {
  const transporter = createTransport(url);
  return {
    async send(message) {
      await transporter.sendMail({ from, to: message.to, subject: message.subject, text: message.text });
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

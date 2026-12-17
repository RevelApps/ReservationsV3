import { noSmsTransport, simulatedSmsTransport, type SmsTransport } from '../email/transport.ts';
import { type CmConfig, cmSmsTransport } from './cm-sms.ts';

/**
 * Configuration of the messaging providers (block B36; decisions B18, T15;
 * registers DR-06, DR-100, DR-166), read by the api and the worker.
 *
 * - `MESSAGING_PROVIDER=simulated` selects the simulated email/SMS provider:
 *   SMS go to the simulated transport and its webhook is accepted. Refused
 *   when NODE_ENV=production (DR-100 a). Unset: no SMS is sent and the webhook
 *   answers 503.
 * - `MESSAGING_PROVIDER=cm` (FEAT-026 P2; DR-166) sends SMS through CM.com:
 *   `SMS_PROVIDER_API_KEY` is the CM.com product token and `SMS_SENDER_ID`
 *   the default sender (Guestit's shared 097 number, so STOP replies can
 *   arrive); both are required. CM.com's status reports and replies arrive at
 *   `/integrations/cm/<CM_WEBHOOK_TOKEN>/status` and `/inbound` (FEAT-026 P3;
 *   DR-177, cm-webhook.ts); the signed `/integrations/messaging/…` webhook
 *   stays the simulated provider's.
 * - `MESSAGING_WEBHOOK_SECRET` (≥ 32 characters) signs the provider's
 *   webhooks; the webhook answers 503 without it.
 */
export type MessagingProvider = 'simulated' | 'cm';

export interface MessagingSetup {
  provider: MessagingProvider | null;
  webhookSecret: string | null;
  /** FEAT-026 P2: CM.com's product token and default sender (only with MESSAGING_PROVIDER=cm). */
  cm?: CmConfig | null;
}

export function messagingFromEnv(env: Record<string, string | undefined>): MessagingSetup {
  let provider: MessagingProvider | null = null;
  let cm: CmConfig | null = null;
  if (env.MESSAGING_PROVIDER === 'simulated') {
    if (env.NODE_ENV === 'production') throw new Error('MESSAGING_PROVIDER=simulated is not allowed in production');
    provider = 'simulated';
  } else if (env.MESSAGING_PROVIDER === 'cm') {
    const productToken = env.SMS_PROVIDER_API_KEY?.trim();
    const sender = env.SMS_SENDER_ID?.trim();
    if (!productToken) throw new Error('MESSAGING_PROVIDER=cm needs SMS_PROVIDER_API_KEY (the CM.com product token)');
    if (!sender) throw new Error('MESSAGING_PROVIDER=cm needs SMS_SENDER_ID (the default sender)');
    provider = 'cm';
    cm = { productToken, sender };
  }
  const secret = env.MESSAGING_WEBHOOK_SECRET;
  if (secret !== undefined && secret !== '' && secret.length < 32) {
    throw new Error('MESSAGING_WEBHOOK_SECRET must be at least 32 characters');
  }
  return { provider, webhookSecret: secret ? secret : null, ...(cm ? { cm } : {}) };
}

/** The SMS transport of the configured provider (none: nothing is sent). */
export function smsTransportFor(setup: MessagingSetup): SmsTransport {
  if (setup.provider === 'simulated') return simulatedSmsTransport();
  if (setup.provider === 'cm' && setup.cm) return cmSmsTransport(setup.cm);
  return noSmsTransport;
}

/**
 * The `notification.provider` values whose delivery reports this webhook
 * provider sends. The simulated provider also reports on the e-mails sent
 * through the local SMTP transport, which has no webhooks of its own.
 */
export function reportedProviders(provider: MessagingProvider, channel: 'email' | 'sms'): string[] {
  return channel === 'sms' ? [provider] : [provider, 'smtp'];
}

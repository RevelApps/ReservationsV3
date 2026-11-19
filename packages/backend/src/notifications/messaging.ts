import { noSmsTransport, simulatedSmsTransport, type SmsTransport } from '../email/transport.ts';

/**
 * Configuration of the messaging providers (block B36; decisions B18, T15;
 * registers DR-06, DR-100), read by the api and the worker.
 *
 * - `MESSAGING_PROVIDER=simulated` selects the simulated email/SMS provider:
 *   SMS go to the simulated transport and its webhook is accepted. Refused
 *   when NODE_ENV=production (DR-100 a); a real provider is added once DR-06
 *   chooses it. Unset: no SMS is sent and the webhook answers 503.
 * - `MESSAGING_WEBHOOK_SECRET` (≥ 32 characters) signs the provider's
 *   webhooks; the webhook answers 503 without it.
 */
export type MessagingProvider = 'simulated';

export interface MessagingSetup {
  provider: MessagingProvider | null;
  webhookSecret: string | null;
}

export function messagingFromEnv(env: Record<string, string | undefined>): MessagingSetup {
  let provider: MessagingProvider | null = null;
  if (env.MESSAGING_PROVIDER === 'simulated') {
    if (env.NODE_ENV === 'production') throw new Error('MESSAGING_PROVIDER=simulated is not allowed in production');
    provider = 'simulated';
  }
  const secret = env.MESSAGING_WEBHOOK_SECRET;
  if (secret !== undefined && secret !== '' && secret.length < 32) {
    throw new Error('MESSAGING_WEBHOOK_SECRET must be at least 32 characters');
  }
  return { provider, webhookSecret: secret ? secret : null };
}

/** The SMS transport of the configured provider (none: nothing is sent). */
export function smsTransportFor(setup: MessagingSetup): SmsTransport {
  return setup.provider === 'simulated' ? simulatedSmsTransport() : noSmsTransport;
}

/**
 * The `notification.provider` values whose delivery reports this webhook
 * provider sends. The simulated provider also reports on the e-mails sent
 * through the local SMTP transport, which has no webhooks of its own.
 */
export function reportedProviders(provider: MessagingProvider, channel: 'email' | 'sms'): string[] {
  return channel === 'sms' ? [provider] : [provider, 'smtp'];
}

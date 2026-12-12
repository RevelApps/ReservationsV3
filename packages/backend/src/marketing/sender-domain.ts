import type { MarketingDnsRecord } from '@guestit/contracts';
import type { MessagingSetup } from '../notifications/messaging.ts';

/**
 * The e-mail adapter's port for a restaurant's own sender address (DR-175;
 * provider per DR-06). The adapter names the DNS records the restaurant adds
 * at its domain — SPF include, DKIM keys, the return path for bounces and
 * DMARC advice — and checks whether they are in place. Records carry a token
 * of the organisation and domain, so one organisation cannot claim a domain
 * another organisation connected.
 *
 * Until DR-06 chooses the provider only the simulated adapter exists
 * (MESSAGING_PROVIDER=simulated, refused in production); without it the
 * records are not shown and Verify answers 503. Tests never call a provider.
 */
export type DomainCheck = 'verified' | 'pending' | 'failed';

export interface SenderDomainVerifier {
  readonly provider: string;
  readonly available: boolean;
  records(domain: string, token: string): MarketingDnsRecord[];
  check(domain: string, token: string): Promise<DomainCheck>;
}

export const noSenderDomainVerifier: SenderDomainVerifier = {
  provider: 'none',
  available: false,
  records: () => [],
  check: () => Promise.reject(new Error('sender domain verification is not configured (MESSAGING_PROVIDER)')),
};

/**
 * The simulated adapter: provider-agnostic placeholder records under the
 * `.invalid` top-level domain (they resolve nowhere), and a check that needs no
 * network — a domain ending in `.invalid` fails, one containing `pending.` is
 * still pending, every other is verified.
 */
export function simulatedSenderDomainVerifier(): SenderDomainVerifier {
  return {
    provider: 'simulated',
    available: true,
    records(domain, token) {
      return [
        {
          purpose: 'spf',
          type: 'TXT',
          host: domain,
          value: 'v=spf1 include:spf.mail-provider.invalid ~all',
          required: true,
        },
        {
          purpose: 'dkim',
          type: 'CNAME',
          host: `gm1._domainkey.${domain}`,
          value: `gm1.${token}.dkim.mail-provider.invalid`,
          required: true,
        },
        {
          purpose: 'dkim',
          type: 'CNAME',
          host: `gm2._domainkey.${domain}`,
          value: `gm2.${token}.dkim.mail-provider.invalid`,
          required: true,
        },
        {
          purpose: 'return_path',
          type: 'CNAME',
          host: `bounce.${domain}`,
          value: `${token}.bounce.mail-provider.invalid`,
          required: true,
        },
        {
          purpose: 'dmarc',
          type: 'TXT',
          host: `_dmarc.${domain}`,
          value: `v=DMARC1; p=none; rua=mailto:dmarc@${domain}`,
          required: false,
        },
      ];
    },
    check(domain) {
      if (domain.endsWith('.invalid')) return Promise.resolve('failed');
      if (domain.includes('pending.')) return Promise.resolve('pending');
      return Promise.resolve('verified');
    },
  };
}

export function senderDomainVerifierFor(setup: MessagingSetup): SenderDomainVerifier {
  return setup.provider === 'simulated' ? simulatedSenderDomainVerifier() : noSenderDomainVerifier;
}

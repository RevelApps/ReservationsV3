import { HttpStatus } from '@nestjs/common';
import { ApiError } from '../../common/api-error';

/**
 * FEAT-026 (DR-175): the default sender of campaign e-mails
 * (MARKETING_FROM_ADDRESS, default book@guestit.nl, a no-reply address) and
 * the e-mail adapter's sender-domain port. Read once from the environment.
 */
export const MARKETING_FROM = Symbol('MARKETING_FROM');
export const SENDER_DOMAIN = Symbol('SENDER_DOMAIN');

export interface MarketingSenderConfig {
  fromAddress: string;
}

/**
 * FEAT-026 P2 (DR-166, DR-176): what the API needs to know about SMS — whether
 * a provider is configured (MESSAGING_PROVIDER), whether its default sender
 * can receive replies (STOP), the default price per segment
 * (MARKETING_SMS_PRICE_MILLIS) and the public base of the opt-out link.
 */
export const MARKETING_SMS = Symbol('MARKETING_SMS');

export interface MarketingSmsConfig {
  available: boolean;
  replyCapable: boolean;
  priceMillis: number;
  publicBaseUrl: string;
}

export function verificationUnavailable(): ApiError {
  return new ApiError(
    HttpStatus.SERVICE_UNAVAILABLE,
    'server',
    'MARKETING_VERIFICATION_UNAVAILABLE',
    'Checking a sender domain is not available: no e-mail provider is configured.',
  );
}

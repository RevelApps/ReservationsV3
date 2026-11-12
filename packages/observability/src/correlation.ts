import { RequestId } from '@guestit/contracts';

/** A new correlation id (UUID v4, from the platform's crypto). */
export function newCorrelationId(): string {
  return globalThis.crypto.randomUUID();
}

/**
 * The correlation id for an incoming request: the client's value when it is a
 * valid RequestId (so a proxy or the web app can follow a request end to end),
 * otherwise a new one. An invalid value is never echoed back or logged.
 */
export function acceptCorrelationId(incoming: unknown): string {
  const candidate = Array.isArray(incoming) ? incoming[0] : incoming;
  return RequestId.safeParse(candidate).success ? (candidate as string) : newCorrelationId();
}

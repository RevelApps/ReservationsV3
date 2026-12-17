import type { NextFunction, Request, Response } from 'express';
import { REQUEST_ID_HEADER } from '@guestit/contracts';
import { acceptCorrelationId, runWithCorrelationId, type Logger } from '@guestit/observability/node';

/**
 * Correlation id for every request (block B02): taken from a valid incoming
 * X-Request-Id or generated, set on the response before any handler runs (so
 * 404s and errors carry it too), and bound to every log line of the request.
 * One access line per request: method, path without the query string (it may
 * hold personal data), status, outcome and duration. A path that carries a
 * secret — the guest's manage token (block B15), a voucher token or a shop
 * order token (FEAT-025), a campaign's unsubscribe or click token (FEAT-026),
 * CM.com's webhook token — is logged with the secret replaced (`loggablePath`).
 */
export function loggablePath(path: string): string {
  // FEAT-025: the voucher page token (/public/vouchers/<token>[/image|/qr…]) and the
  // shop's order token (/public/shop/<slug>/orders/<token>[/simulate]) are secrets too.
  // FEAT-026 P3 part B (DR-177): CM.com's callback path carries the webhook's secret token.
  // FEAT-026: a campaign's unsubscribe token (e-mail link, one-click POST and the SMS
  // opt-out page /u/<token>, which calls the same route) and its click token.
  return path
    .replace(/^\/manage\/[^/]*/, '/manage/:token')
    .replace(/\/public\/vouchers\/[^/]*/, '/public/vouchers/:token')
    .replace(/(\/public\/shop\/[^/]*\/orders)\/[^/]+/, '$1/:token')
    .replace(/\/integrations\/cm\/[^/]*/, '/integrations/cm/:token')
    .replace(/\/public\/unsubscribe\/[^/]*/, '/public/unsubscribe/:token')
    .replace(/\/public\/marketing\/click\/[^/]*/, '/public/marketing/click/:token');
}

export function correlationMiddleware(logger: Logger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const correlationId = acceptCorrelationId(req.headers[REQUEST_ID_HEADER.toLowerCase()]);
    res.setHeader(REQUEST_ID_HEADER, correlationId);
    res.locals.correlationId = correlationId;
    const started = process.hrtime.bigint();

    res.on('finish', () => {
      const status = res.statusCode;
      const fields = {
        correlationId,
        operation: 'http.request',
        method: req.method,
        path: loggablePath(req.path),
        statusCode: status,
        outcome: status >= 500 ? 'server_error' : status >= 400 ? 'client_error' : 'ok',
        durationMs: Number((process.hrtime.bigint() - started) / 1_000_000n),
      };
      // Health probes run every few seconds; keep them out of info-level logs.
      if (req.path.startsWith('/health')) logger.debug('request', fields);
      else logger.info('request', fields);
    });

    runWithCorrelationId(correlationId, next);
  };
}

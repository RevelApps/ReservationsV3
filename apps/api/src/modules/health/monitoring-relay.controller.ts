import { Controller, HttpCode, HttpStatus, Inject, Injectable, Post, Req } from '@nestjs/common';
import { MONITORING_ENVELOPE_MAX_BYTES, type MonitoringRelayResponse } from '@guestit/contracts';
import { parseErrorMonitoringDsn } from '@guestit/observability';
import type { Request } from 'express';
import { ApiError } from '../../common/api-error';
import { readBody } from '../files/raw-upload.guard';
import { Public } from '../tenancy/access';

/** Sends the envelope on; answers the upstream HTTP status. A seam for the tests. */
@Injectable()
export class EnvelopeForwarder {
  async forward(url: string, envelope: Buffer): Promise<number> {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-sentry-envelope' },
      body: envelope,
      signal: AbortSignal.timeout(5_000),
    });
    await response.body?.cancel();
    return response.status;
  }
}

const ENVELOPE_TYPES = new Set(['text/plain', 'application/x-sentry-envelope']);

const relayError = (status: HttpStatus, type: 'validation' | 'rate_limit' | 'server', code: string, message: string) =>
  new ApiError(status, type, code, message);

/** The Sentry envelope endpoint of a DSN: <scheme>://<host>[/<path>]/api/<project>/envelope/. */
export function envelopeUrl(dsn: string): string {
  const url = new URL(dsn);
  const segments = url.pathname.split('/').filter(Boolean);
  const project = segments.pop()!;
  const prefix = segments.length ? `/${segments.join('/')}` : '';
  return `${url.protocol}//${url.host}${prefix}/api/${project}/envelope/`;
}

/**
 * Relays the browser apps' error reports to the configured error monitoring
 * (block B26; register DR-108 c): the pages' Content-Security-Policy keeps
 * `connect-src 'self'`, and the web image needs no vendor address. Public —
 * the DSN is public by design and anyone holding it can send to the service
 * directly — but bounded: at most 256 kB, only to the configured DSN (never an
 * address named by the caller), never logged. It changes no data, so it takes
 * no Idempotency-Key and writes no audit record. Reports are scrubbed in the
 * browser before they leave (`scrubMonitoringEvent`).
 */
@Controller('monitoring')
@Public()
export class MonitoringRelayController {
  constructor(@Inject(EnvelopeForwarder) private readonly forwarder: EnvelopeForwarder) {}

  @Post('envelope')
  @HttpCode(HttpStatus.OK)
  async relay(@Req() request: Request): Promise<MonitoringRelayResponse> {
    const dsn = parseErrorMonitoringDsn(process.env.ERROR_MONITORING_DSN);
    if (!dsn) throw ApiError.notFound();
    const declared = (request.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (!ENVELOPE_TYPES.has(declared)) {
      throw relayError(HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'validation', 'MONITORING_ENVELOPE_TYPE', 'Not an envelope.');
    }
    const envelope = await readBody(request, MONITORING_ENVELOPE_MAX_BYTES, () =>
      relayError(HttpStatus.PAYLOAD_TOO_LARGE, 'validation', 'MONITORING_ENVELOPE_TOO_LARGE', 'Envelope too large.'),
    );
    if (envelopeDsn(envelope) !== dsn) {
      throw relayError(
        HttpStatus.BAD_REQUEST,
        'validation',
        'MONITORING_ENVELOPE_DSN',
        'Not an envelope for this service.',
      );
    }
    let status: number;
    try {
      status = await this.forwarder.forward(envelopeUrl(dsn), envelope);
    } catch {
      status = 0;
    }
    if (status === 429) {
      throw relayError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limit', 'MONITORING_RATE_LIMITED', 'Try again later.');
    }
    if (status < 200 || status >= 300) {
      throw relayError(
        HttpStatus.BAD_GATEWAY,
        'server',
        'MONITORING_UNAVAILABLE',
        'Error monitoring did not accept it.',
      );
    }
    return { status: 'accepted' };
  }
}

/** The DSN in the envelope's first line (a JSON header), or null. */
function envelopeDsn(envelope: Buffer): string | null {
  const end = envelope.indexOf(0x0a);
  const first = envelope.subarray(0, end === -1 ? envelope.length : end).toString('utf8');
  try {
    const header = JSON.parse(first) as unknown;
    return header && typeof header === 'object' && typeof (header as { dsn?: unknown }).dsn === 'string'
      ? (header as { dsn: string }).dsn
      : null;
  } catch {
    return null;
  }
}

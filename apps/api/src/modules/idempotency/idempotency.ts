import { HttpStatus, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import { ScopedRepository } from '../tenancy/scoped-repository';

/**
 * Stored answers of mutations (block B15; API contract § Common; register
 * DR-35). One record per organisation, caller and Idempotency-Key, for 24
 * hours. The caller is the signed-in user (`user:<id>`), a public booking page
 * (`public:<locationId>`) or a manage link (`manage:<reservationId>`), so a key
 * names the same request of the same caller only.
 *
 * - first time: the key is claimed (an in-progress record), the request runs;
 *   a 2xx answer is stored with its status, any failure releases the claim so
 *   the client may try again (a refusal can change: capacity comes back);
 * - the same key and the same request again: the stored answer, unchanged,
 *   without running anything (header Idempotent-Replayed: true);
 * - the same key with another request: 409 IDEMPOTENCY_MISMATCH;
 * - the same key while the first still runs: 409 IDEMPOTENCY_IN_PROGRESS (a
 *   claim older than five minutes counts as abandoned and is taken over).
 */

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60_000;
const ABANDONED_MS = 5 * 60_000;

export interface IdempotencyCaller {
  organisationId: string;
  caller: string;
}

const CALLER = Symbol('guestit.idempotencyCaller');
type WithCaller = Request & { [CALLER]?: IdempotencyCaller };

/** Public and manage routes name their caller (their guard knows the scope); staff routes use the user. */
export function attachIdempotencyCaller(request: Request, caller: IdempotencyCaller): void {
  (request as WithCaller)[CALLER] = Object.freeze({ ...caller });
}

export function attachedIdempotencyCaller(request: Request): IdempotencyCaller | undefined {
  return (request as WithCaller)[CALLER];
}

/**
 * A route whose answer carries a secret that must not rest in the store (the
 * guest's manage link, register DR-40): the replayer strips it before storing
 * and recreates it on a replay.
 */
export interface IdempotencyReplayer {
  strip(body: unknown): unknown;
  replay(body: unknown, caller: IdempotencyCaller): Promise<unknown>;
}

export const IDEMPOTENT_REPLAY = 'guestit:idempotent-replay';
export const IdempotentReplay = (name: string) => SetMetadata(IDEMPOTENT_REPLAY, name);

@Injectable()
export class IdempotencyReplayers {
  private readonly replayers = new Map<string, IdempotencyReplayer>();

  register(name: string, replayer: IdempotencyReplayer): void {
    this.replayers.set(name, replayer);
  }

  get(name: string): IdempotencyReplayer {
    const replayer = this.replayers.get(name);
    if (!replayer) throw new Error(`no idempotency replayer registered as ${name}`);
    return replayer;
  }
}

/** The fingerprint of a request: method, path and the body with sorted keys. */
export function requestHash(method: string, path: string, body: unknown): Buffer {
  return createHash('sha256')
    .update(JSON.stringify([method.toUpperCase(), path, canonical(body ?? null)]), 'utf8')
    .digest();
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

export type Claim = { kind: 'claimed' } | { kind: 'replay'; status: number; body: unknown };

@Injectable()
export class IdempotencyStore extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  claim(caller: IdempotencyCaller, key: string, hash: Buffer): Promise<Claim> {
    return this.inScope({ organisationId: caller.organisationId }, async (trx) => {
      const now = this.clock.now();
      const fresh = {
        request_hash: hash,
        status_code: null,
        response_body: null,
        created_at: now,
        expires_at: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
      };
      const inserted = await trx
        .insertInto('idempotency_record')
        .values({ organisation_id: caller.organisationId, caller: caller.caller, key, ...fresh })
        .onConflict((conflict) => conflict.columns(['organisation_id', 'caller', 'key']).doNothing())
        .returning('key')
        .executeTakeFirst();
      if (inserted) return { kind: 'claimed' };
      const row = await trx
        .selectFrom('idempotency_record')
        .selectAll()
        .where('organisation_id', '=', caller.organisationId)
        .where('caller', '=', caller.caller)
        .where('key', '=', key)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const expired = new Date(row.expires_at).getTime() <= now.getTime();
      const abandoned = row.status_code === null && now.getTime() - new Date(row.created_at).getTime() > ABANDONED_MS;
      if (expired || (abandoned && Buffer.from(row.request_hash).equals(hash))) {
        await trx
          .updateTable('idempotency_record')
          .set(fresh)
          .where('organisation_id', '=', caller.organisationId)
          .where('caller', '=', caller.caller)
          .where('key', '=', key)
          .execute();
        return { kind: 'claimed' };
      }
      if (!Buffer.from(row.request_hash).equals(hash)) {
        throw ApiError.conflict(
          'IDEMPOTENCY_MISMATCH',
          'This Idempotency-Key was already used for a different request; use a new key.',
        );
      }
      if (row.status_code === null) {
        throw ApiError.conflict(
          'IDEMPOTENCY_IN_PROGRESS',
          'The first request with this Idempotency-Key is still running; try again shortly.',
        );
      }
      return { kind: 'replay', status: row.status_code, body: row.response_body };
    });
  }

  complete(caller: IdempotencyCaller, key: string, status: number, body: unknown): Promise<void> {
    return this.inScope({ organisationId: caller.organisationId }, async (trx) => {
      await trx
        .updateTable('idempotency_record')
        .set({ status_code: status, response_body: body === undefined ? null : JSON.stringify(body) })
        .where('organisation_id', '=', caller.organisationId)
        .where('caller', '=', caller.caller)
        .where('key', '=', key)
        .execute();
    });
  }

  /** A failed request gives its key back (only its own in-progress claim). */
  release(caller: IdempotencyCaller, key: string): Promise<void> {
    return this.inScope({ organisationId: caller.organisationId }, async (trx) => {
      await trx
        .deleteFrom('idempotency_record')
        .where('organisation_id', '=', caller.organisationId)
        .where('caller', '=', caller.caller)
        .where('key', '=', key)
        .where('status_code', 'is', null)
        .execute();
    });
  }
}

export function idempotencyKeyRequired(): ApiError {
  return new ApiError(
    HttpStatus.BAD_REQUEST,
    'validation',
    'IDEMPOTENCY_KEY_REQUIRED',
    'Send an Idempotency-Key header (8–128 characters) with every change.',
  );
}

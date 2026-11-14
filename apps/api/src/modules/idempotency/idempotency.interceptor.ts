import { type CallHandler, type ExecutionContext, Inject, Injectable, type NestInterceptor } from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { IdempotencyKey, IDEMPOTENCY_KEY_HEADER, IDEMPOTENT_REPLAYED_HEADER } from '@guestit/contracts';
import type { Request, Response } from 'express';
import { catchError, from, mergeMap, type Observable, of, switchMap, throwError } from 'rxjs';
import { optionalRequestContext } from '../tenancy/request-context';
import {
  attachedIdempotencyCaller,
  IDEMPOTENT_REPLAY,
  type IdempotencyCaller,
  IdempotencyReplayers,
  IdempotencyStore,
  idempotencyKeyRequired,
  requestHash,
} from './idempotency';

const MUTATIONS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Global interceptor (block B15): every tenant mutation — staff permission
 * routes, the public booking routes and the manage routes — stores its first
 * successful answer under its Idempotency-Key and replays it for a repeat.
 * Auth routes have no tenant and take no key (register DR-42); they pass by.
 * Runs after the guards, so the caller and the scope are already decided.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(IdempotencyStore) private readonly store: IdempotencyStore,
    @Inject(IdempotencyReplayers) private readonly replayers: IdempotencyReplayers,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const request = context.switchToHttp().getRequest<Request>();
    if (!MUTATIONS.has(request.method)) return next.handle();
    const caller = callerOf(request);
    if (!caller) return next.handle();
    const parsed = IdempotencyKey.safeParse(request.header(IDEMPOTENCY_KEY_HEADER));
    if (!parsed.success) return throwError(() => idempotencyKeyRequired());
    const key = parsed.data;
    const response = context.switchToHttp().getResponse<Response>();
    const replayName = this.reflector.get<string | undefined>(IDEMPOTENT_REPLAY, context.getHandler());
    const replayer = replayName ? this.replayers.get(replayName) : undefined;
    const declared = this.reflector.get<number | undefined>(HTTP_CODE_METADATA, context.getHandler());
    const status = declared ?? (request.method === 'POST' ? 201 : 200);
    const hash = requestHash(request.method, request.originalUrl.split('?')[0]!, request.body);

    return from(this.store.claim(caller, key, hash)).pipe(
      switchMap((claim) => {
        if (claim.kind === 'replay') {
          response.status(claim.status);
          response.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true');
          return replayer ? from(replayer.replay(claim.body, caller)) : of(claim.body ?? undefined);
        }
        return next.handle().pipe(
          mergeMap(async (body: unknown) => {
            await this.store.complete(caller, key, status, replayer ? replayer.strip(body) : body);
            return body;
          }),
          catchError((error: unknown) =>
            from(this.store.release(caller, key)).pipe(switchMap(() => throwError(() => error))),
          ),
        );
      }),
    );
  }
}

function callerOf(request: Request): IdempotencyCaller | undefined {
  const attached = attachedIdempotencyCaller(request);
  if (attached) return attached;
  const ctx = optionalRequestContext(request);
  return ctx ? { organisationId: ctx.scope.organisationId, caller: `user:${ctx.userId}` } : undefined;
}

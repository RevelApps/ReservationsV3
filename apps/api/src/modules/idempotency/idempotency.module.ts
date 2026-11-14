import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { IdempotencyReplayers, IdempotencyStore } from './idempotency';
import { IdempotencyInterceptor } from './idempotency.interceptor';

/**
 * Stored answers of mutations (block B15): the global interceptor, its store
 * and the replayers of routes whose answer carries a secret.
 */
@Global()
@Module({
  providers: [IdempotencyStore, IdempotencyReplayers, { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor }],
  exports: [IdempotencyReplayers],
})
export class IdempotencyModule {}

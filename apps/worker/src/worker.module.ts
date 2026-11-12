import { Module } from '@nestjs/common';
import { WorkerLifecycle } from './worker-lifecycle';

/** Job modules (apps/worker/src/jobs/<job>/) are registered here from block B07. */
@Module({
  providers: [WorkerLifecycle],
})
export class WorkerModule {}

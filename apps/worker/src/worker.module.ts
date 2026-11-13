import { Module } from '@nestjs/common';
import { JobRunner } from './jobs/job-runner';
import { WorkerLifecycle } from './worker-lifecycle';

/** The worker: the job runtime of @guestit/backend (block B07) and the process lifecycle. */
@Module({
  providers: [WorkerLifecycle, JobRunner],
})
export class WorkerModule {}

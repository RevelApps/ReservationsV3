import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { WorkerLifecycle } from './worker-lifecycle';
import { WorkerModule } from './worker.module';

describe('worker smoke', () => {
  it('boots the application context and stops cleanly', async () => {
    // A compiled TestingModule is itself a Nest application context.
    const app = await Test.createTestingModule({ imports: [WorkerModule] }).compile();
    await app.init();
    const lifecycle = app.get(WorkerLifecycle);
    expect(lifecycle.running).toBe(true);
    await app.close();
    expect(lifecycle.running).toBe(false);
  });
});

import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

/**
 * Keeps the worker process alive until it is told to stop. Until pg-boss
 * consumers exist (block B07) nothing else holds the event loop open.
 */
@Injectable()
export class WorkerLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Worker');
  private keepAlive: NodeJS.Timeout | undefined;

  onApplicationBootstrap(): void {
    this.keepAlive = setInterval(() => undefined, 60_000);
    this.logger.log('worker started; no job consumers registered yet (block B07)');
  }

  onApplicationShutdown(signal?: string): void {
    if (this.keepAlive) clearInterval(this.keepAlive);
    this.keepAlive = undefined;
    this.logger.log(`worker stopped${signal ? ` (${signal})` : ''}`);
  }

  get running(): boolean {
    return this.keepAlive !== undefined;
  }
}

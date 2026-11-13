import { Global, Module } from '@nestjs/common';

/**
 * The current instant for security logic (session expiry, locks, step-up,
 * link lifetimes). Injected so tests control time (block B05 acceptance 3).
 * Never used for restaurant logic: that runs on the location's IANA zone and
 * business date (ADR 0016).
 */
export abstract class Clock {
  abstract now(): Date;
}

export class SystemClock extends Clock {
  now(): Date {
    return new Date();
  }
}

@Global()
@Module({
  providers: [{ provide: Clock, useClass: SystemClock }],
  exports: [Clock],
})
export class ClockModule {}

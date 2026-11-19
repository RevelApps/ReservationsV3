import { Module } from '@nestjs/common';
import { GuestLinker } from './guest-linker';
import { GuestMatcher } from './guest-matcher';
import { GuestMergeService } from './guest-merge.service';
import { GuestSettings } from './guest-settings';
import { GuestService } from './guest.service';
import { GuestsController } from './guests.controller';

/**
 * Guests (block B08). GuestMatcher is the one matching logic; reservations
 * (block B13) and import (block B24) use it through this module's exports;
 * GuestLinker (block B15) links a booking's contact through it.
 */
@Module({
  controllers: [GuestsController],
  providers: [
    { provide: GuestSettings, useFactory: () => new GuestSettings() },
    GuestMatcher,
    GuestLinker,
    GuestService,
    GuestMergeService,
  ],
  exports: [GuestMatcher, GuestLinker, GuestService, GuestMergeService],
})
export class GuestsModule {}

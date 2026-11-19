import { Injectable } from '@nestjs/common';
import { sharedPhoneThresholdFromEnv } from '@guestit/backend';

/**
 * Guest configuration (block B08). GUEST_SHARED_PHONE_THRESHOLD: a phone on
 * more than this many live guests counts as shared (default 3; DR-26). The
 * parsing is shared with the worker since block B24.
 */
@Injectable()
export class GuestSettings {
  readonly sharedPhoneThreshold: number;

  constructor(env: Record<string, string | undefined> = process.env) {
    this.sharedPhoneThreshold = sharedPhoneThresholdFromEnv(env);
  }
}

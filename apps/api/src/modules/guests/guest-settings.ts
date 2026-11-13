import { Injectable } from '@nestjs/common';

/**
 * Guest configuration (block B08). GUEST_SHARED_PHONE_THRESHOLD: a phone on
 * more than this many live guests counts as shared (default 3; DR-26).
 */
@Injectable()
export class GuestSettings {
  readonly sharedPhoneThreshold: number;

  constructor(env: Record<string, string | undefined> = process.env) {
    const raw = env.GUEST_SHARED_PHONE_THRESHOLD;
    const value = raw === undefined || raw === '' ? 3 : Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > 100) {
      throw new Error('GUEST_SHARED_PHONE_THRESHOLD must be a whole number between 1 and 100');
    }
    this.sharedPhoneThreshold = value;
  }
}

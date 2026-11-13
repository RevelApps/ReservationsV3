import { Clock, SystemClock } from '../../common/clock';
import type { Database } from '../../database/database';
import { AuditWriter } from '../audit/audit-writer';
import { MembershipWriter } from '../authorization/membership-writer';
import { EmailOutbox } from '../notifications/email-outbox';
import { LocationRepository } from '../tenancy/location.repository';
import {
  type DuplicateSignalSource,
  NameAndTownSource,
  PendingExternalRecordSource,
  PendingOwnerEmailSource,
} from './duplicate-detection';
import { OnboardingService } from './onboarding.service';

/**
 * The onboarding service wired without Nest, the same way OnboardingModule
 * wires it: for the demo seed and for tests that need their own pool.
 */
export function onboardingWithoutNest(
  db: Database,
  options: { sources?: DuplicateSignalSource[]; clock?: Clock } = {},
): OnboardingService {
  return new OnboardingService(
    db,
    new LocationRepository(db),
    options.sources ?? [new NameAndTownSource(), new PendingOwnerEmailSource(), new PendingExternalRecordSource()],
    new MembershipWriter(new AuditWriter(), new EmailOutbox()),
    options.clock ?? new SystemClock(),
  );
}

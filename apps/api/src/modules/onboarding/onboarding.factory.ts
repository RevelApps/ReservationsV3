import type { JobQueue } from '@guestit/backend';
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
  options: { jobs: JobQueue; sources?: DuplicateSignalSource[]; clock?: Clock },
): OnboardingService {
  const clock = options.clock ?? new SystemClock();
  const audit = new AuditWriter();
  return new OnboardingService(
    db,
    new LocationRepository(db, audit, clock),
    options.sources ?? [new NameAndTownSource(), new PendingOwnerEmailSource(), new PendingExternalRecordSource()],
    new MembershipWriter(audit, new EmailOutbox(options.jobs)),
    clock,
    audit,
  );
}

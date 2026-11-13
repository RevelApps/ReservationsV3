import 'reflect-metadata';
import { createLogger } from '@guestit/observability/node';
import { SystemClock } from '../common/clock';
import { createDatabase } from '../database/database';
import { SecretHasher } from '../modules/identity/secrets';
import { UserService } from '../modules/identity/user.service';
import {
  NameAndTownSource,
  PendingExternalRecordSource,
  PendingOwnerEmailSource,
} from '../modules/onboarding/duplicate-detection';
import { OnboardingService } from '../modules/onboarding/onboarding.service';
import { LocationRepository } from '../modules/tenancy/location.repository';
import { DEMO_STAFF, seedDemoStaff } from './demo-staff';
import { seedDemoTenants } from './demo-tenants';

/**
 * npm run db:seed — demo tenants (block B04) and a demo staff user (block B05)
 * for local development. Connects with DATABASE_URL (the application login).
 * Refuses to run in production.
 */
const logger = createLogger({ service: 'seed' });

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error('db:seed never runs with NODE_ENV=production');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const db = createDatabase(url, { maxConnections: 2 });
  try {
    const locations = new LocationRepository(db);
    const onboarding = new OnboardingService(db, locations, [
      new NameAndTownSource(),
      new PendingOwnerEmailSource(),
      new PendingExternalRecordSource(),
    ]);
    for (const outcome of await seedDemoTenants(onboarding, locations)) {
      logger.info('demo tenant', { operation: 'seed', organisation: outcome.name, result: outcome.result });
    }
    const staff = await seedDemoStaff(new UserService(db, new SecretHasher(), new SystemClock()));
    logger.info('demo staff user', { operation: 'seed', result: staff.result });
    if (staff.result === 'created') {
      // Shown once on the terminal, never through the logger (no secrets in logs).
      process.stdout.write(
        `\nDemo staff sign-in (shown once): ${DEMO_STAFF.email} / ${staff.password}\n` +
          'Memberships arrive with block B06; until then this user can sign in but has no location.\n\n',
      );
    }
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  logger.error((error as Error).message, { operation: 'seed', outcome: 'error', errorName: (error as Error).name });
  process.exit(1);
});

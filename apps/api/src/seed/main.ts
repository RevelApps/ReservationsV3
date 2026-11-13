import 'reflect-metadata';
import { createLogger } from '@guestit/observability/node';
import { createDatabase } from '../database/database';
import {
  NameAndTownSource,
  PendingExternalRecordSource,
  PendingOwnerEmailSource,
} from '../modules/onboarding/duplicate-detection';
import { OnboardingService } from '../modules/onboarding/onboarding.service';
import { LocationRepository } from '../modules/tenancy/location.repository';
import { seedDemoTenants } from './demo-tenants';

/**
 * npm run db:seed — demo tenants for local development (block B04). Connects
 * with DATABASE_URL (the application login). Refuses to run in production.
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
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  logger.error((error as Error).message, { operation: 'seed', outcome: 'error', errorName: (error as Error).name });
  process.exit(1);
});

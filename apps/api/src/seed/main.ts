import 'reflect-metadata';
import { createBoss, ensureQueues, JobQueue } from '@guestit/backend';
import { createLogger } from '@guestit/observability/node';
import { SystemClock } from '../common/clock';
import { createDatabase } from '../database/database';
import { SecretHasher } from '../modules/identity/secrets';
import { UserService } from '../modules/identity/user.service';
import { AuditWriter } from '../modules/audit/audit-writer';
import { MembershipWriter } from '../modules/authorization/membership-writer';
import { EmailOutbox } from '../modules/notifications/email-outbox';
import { onboardingWithoutNest } from '../modules/onboarding/onboarding.factory';
import { LocationRepository } from '../modules/tenancy/location.repository';
import { DEMO_STAFF, seedDemoStaff, seedDemoStaffMembership } from './demo-staff';
import { seedDemoTenants } from './demo-tenants';

/**
 * npm run db:seed — demo tenants (block B04; their owners are invited, block
 * B06) and a demo staff user (block B05) who administers the first demo
 * tenant (block B06), for local development. Connects with DATABASE_URL (the application login).
 * Refuses to run in production.
 */
const logger = createLogger({ service: 'seed' });

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error('db:seed never runs with NODE_ENV=production');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const db = createDatabase(url, { maxConnections: 2 });
  // Owner invitations queue their emails (block B07); the worker sends them to the mail catcher.
  const boss = createBoss({ connectionString: url, role: 'producer', max: 1 });
  try {
    await boss.start();
    await ensureQueues(boss);
    const jobs = new JobQueue(boss);
    const clock = new SystemClock();
    const audit = new AuditWriter();
    const tenants = await seedDemoTenants(
      onboardingWithoutNest(db, { clock, jobs }),
      new LocationRepository(db, audit, clock),
    );
    for (const outcome of tenants) {
      logger.info('demo tenant', { operation: 'seed', organisation: outcome.name, result: outcome.result });
    }
    const users = new UserService(db, new SecretHasher(), clock);
    const staff = await seedDemoStaff(users);
    logger.info('demo staff user', { operation: 'seed', result: staff.result });
    const home = tenants[0]?.organisationId;
    if (home) {
      const membership = await seedDemoStaffMembership(
        db,
        new MembershipWriter(audit, new EmailOutbox(jobs)),
        users,
        home,
        clock.now(),
      );
      logger.info('demo staff membership', { operation: 'seed', result: membership });
    }
    if (staff.result === 'created') {
      // Shown once on the terminal, never through the logger (no secrets in logs).
      process.stdout.write(
        `\nDemo staff sign-in (shown once): ${DEMO_STAFF.email} / ${staff.password}\n` +
          'Organisation administrator of the first demo tenant.\n\n',
      );
    }
  } finally {
    await boss.stop({ graceful: false, timeout: 5_000 });
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  logger.error((error as Error).message, { operation: 'seed', outcome: 'error', errorName: (error as Error).name });
  process.exit(1);
});

import { randomBytes } from 'node:crypto';
import type { Database } from '../database/database';
import { withTenantContext } from '../database/tenant-context';
import type { MembershipWriter } from '../modules/authorization/membership-writer';
import type { UserService } from '../modules/identity/user.service';

/**
 * A demo staff user for local development (block B05; register DR-41). There
 * is no public route that creates users before invitations (block B06), so the
 * seed creates one. Its password is generated at seed time and shown once; it
 * is never stored in the repository or written to a log. Running the seed
 * again leaves an existing user and its password unchanged.
 */
export const DEMO_STAFF = { email: 'staff@haven.demo.invalid', name: 'Demo Medewerker' } as const;

export type DemoStaffOutcome = { result: 'created'; password: string } | { result: 'already present' };

export async function seedDemoStaff(users: UserService): Promise<DemoStaffOutcome> {
  if (await users.findIdByEmail(DEMO_STAFF.email)) return { result: 'already present' };
  const password = randomBytes(18).toString('base64url');
  await users.create({ ...DEMO_STAFF, password, emailVerified: true, locale: 'nl' });
  return { result: 'created', password };
}

/**
 * The demo staff user administers the first demo tenant (block B06): an
 * active organisation_admin membership, added directly (register DR-41).
 * Running it again changes nothing.
 */
export async function seedDemoStaffMembership(
  db: Database,
  writer: MembershipWriter,
  users: UserService,
  organisationId: string,
  now: Date,
): Promise<'created' | 'already present'> {
  const userId = await users.findIdByEmail(DEMO_STAFF.email);
  if (!userId) throw new Error('the demo staff user is missing');
  return withTenantContext(db, { organisationId }, async (trx) => {
    const existing = await trx
      .selectFrom('membership')
      .select('id')
      .where('user_id', '=', userId)
      .where('status', '<>', 'revoked')
      .executeTakeFirst();
    if (existing) return 'already present';
    const role = await writer.findRole(trx, organisationId, 'organisation_admin');
    if (!role) throw new Error('the standard role organisation_admin is missing');
    await writer.addActive(trx, { userId, organisationId, locationId: null, role }, now);
    return 'created';
  });
}

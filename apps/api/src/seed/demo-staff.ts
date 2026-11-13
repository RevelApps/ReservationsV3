import { randomBytes } from 'node:crypto';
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

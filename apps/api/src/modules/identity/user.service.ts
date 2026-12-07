import { Inject, Injectable } from '@nestjs/common';
import { Email, type Locale } from '@guestit/contracts';
import { Clock } from '../../common/clock';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import { requireDatabase } from './database-access';
import { passwordViolations } from './password-policy';
import { SecretHasher } from './secrets';

export interface NewUser {
  email: string;
  name: string;
  locale?: Locale;
  password: string;
  /** Seed and test users are created verified; real addresses are confirmed by link. */
  emailVerified: boolean;
  pin?: string;
}

/**
 * Creating users (block B05; register DR-41). There is no public route: users
 * come from the demo seed and the tests until invitations (block B06) and
 * self-registration (FEAT-002) exist. The password policy applies here too.
 */
@Injectable()
export class UserService {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(SecretHasher) private readonly hasher: SecretHasher,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  async create(user: NewUser): Promise<{ id: string }> {
    const email = Email.parse(user.email.trim());
    const violations = passwordViolations(user.password, email);
    if (violations.length > 0) throw new Error(`password policy: ${violations.join(', ')}`);
    if (user.pin !== undefined && !/^\d{6}$/.test(user.pin)) throw new Error('pin: exactly six digits');
    const now = this.clock.now();
    const passwordHash = await this.hasher.hash(user.password);
    const pinHash = user.pin === undefined ? null : await this.hasher.hash(user.pin);
    return requireDatabase(this.database)
      .transaction()
      .execute(async (trx) => {
        const row = await trx
          .insertInto('user_')
          .values({
            email,
            name: user.name.trim(),
            locale: user.locale ?? 'nl',
            email_verified_at: user.emailVerified ? now : null,
          })
          .returning('id')
          .executeTakeFirstOrThrow();
        await trx
          .insertInto('password_credential')
          .values({ user_id: row.id, password_hash: passwordHash, changed_at: now })
          .execute();
        if (pinHash)
          await trx.insertInto('staff_pin').values({ user_id: row.id, pin_hash: pinHash, set_at: now }).execute();
        return row;
      });
  }

  async findIdByEmail(email: string): Promise<string | null> {
    const row = await requireDatabase(this.database)
      .selectFrom('user_')
      .select('id')
      .where('email', '=', email.trim())
      .executeTakeFirst();
    return row?.id ?? null;
  }
}

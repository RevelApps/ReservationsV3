import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Locale } from '@guestit/contracts';
import {
  type CreateRegistrationRequest,
  REGISTRATION_TIME_ZONES,
  type RegistrationCountry,
  type RegistrationMatch,
} from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import type { DB } from '../../database/db.generated';
import { applyTenantContext } from '../../database/tenant-context';
import { AuditWriter } from '../audit/audit-writer';
import type { ClientMeta } from '../identity/cookies';
import { passwordViolations } from '../identity/password-policy';
import { matchesHash, SecretHasher } from '../identity/secrets';
import { type IssuedSession, SessionService } from '../identity/session.service';
import { EmailOutbox } from '../notifications/email-outbox';
import { PossibleDuplicateOrganisationError } from './duplicate-detection';
import { OnboardingService } from './onboarding.service';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * The numbers of self-registration (block B28a; ONB-007; register DR-81,
 * interpretations). Each can change without a product decision.
 */
export const REGISTRATION_LIMITS = {
  /** An emailed link works for 24 hours; a verified registration can be completed until then. */
  linkMs: 24 * HOUR,
  /** Emails per address per hour; more sign-ups are accepted the same way but send nothing. */
  emailsPerAddress: 3,
  emailWindowMs: HOUR,
  /** Restaurants provisioned from one sign-up IP per day. */
  provisionsPerIp: 3,
  provisionWindowMs: 24 * HOUR,
  /** Administrators of a matching restaurant who get an access request. */
  accessRequestRecipients: 5,
} as const;

/** A slug (contracts' Slug) from free text: lower case, a–z and 0–9 with single hyphens, 3–50 characters. */
export function slugFrom(text: string): string {
  const base = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '');
  if (base.length >= 3) return base;
  return base ? `${base}-restaurant` : 'restaurant';
}

export const RegistrationErrors = {
  linkInvalid: () =>
    new ApiError(
      HttpStatus.BAD_REQUEST,
      'validation',
      'REGISTRATION_LINK_INVALID',
      'This link is invalid, used or expired. Sign up again to get a new one.',
    ),
  closed: () => ApiError.conflict('REGISTRATION_CLOSED', 'This sign-up is already completed. Sign in instead.'),
  accountExists: () =>
    ApiError.conflict('REGISTRATION_ACCOUNT_EXISTS', 'This address has an account now. Sign in instead.'),
  provisioningLimit: () =>
    new ApiError(
      HttpStatus.FORBIDDEN,
      'auth',
      'REGISTRATION_PROVISIONING_LIMIT',
      'Too many restaurants were created from this network today. Try again tomorrow or contact Guestit.',
    ),
  passwordPolicy: (violations: string[]) =>
    new ApiError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'validation',
      'PASSWORD_POLICY',
      'The password does not meet the password rules.',
      violations.map((code) => ({ field: 'password', code })),
    ),
};

interface RegistrationRow {
  id: string;
  email: string;
  name: string;
  locale: string;
  password_hash: string | null;
  restaurant_name: string;
  town: string;
  country: string;
  timezone: string;
  status: string;
  token_hash: Buffer | null;
  expires_at: Date;
  verified_at: Date | null;
  matches: string[];
  ip: string | null;
}

export type VerifyResult =
  | { outcome: 'provisioned'; organisationId: string; locationId: string; session: IssuedSession }
  | { outcome: 'duplicate'; restaurantName: string; town: string; matches: RegistrationMatch[] };

/**
 * Self-registration (block B28a; FEAT-002 with its v2.0 update; ONB-001 to
 * ONB-007; decisions B1, B4, B5; register DR-81; ADR 0017).
 *
 * - **No enumeration** (FEAT-002 § 7): `register` answers the same for a new
 *   address and one with an account, with the same password-hashing work; the
 *   difference is the email.
 * - **Nothing before verification**: a sign-up is a `registration` row with
 *   the password hash. Each sign-up has its own row and link, so a later
 *   sign-up for the same address cannot change the password of an earlier one.
 * - **One transaction** at verification: the account, the organisation and
 *   its first location (the one onboarding service, decision B4), the
 *   registrant as organisation_admin, the 30-day trial, the audit events and
 *   the session. A failure leaves nothing behind; a second use of the link
 *   never provisions twice (the row lock and the state).
 * - **Duplicates** (DR-81 c): the onboarding service's check runs inside that
 *   transaction; a match rolls it back and the registrant chooses — ask the
 *   match for access, or provision anyway with a reason.
 */
@Injectable()
export class RegistrationService {
  constructor(
    @Inject(DATABASE) private readonly database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(SecretHasher) private readonly hasher: SecretHasher,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(OnboardingService) private readonly onboarding: OnboardingService,
    @Inject(EmailOutbox) private readonly outbox: EmailOutbox,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {}

  private get db(): Database {
    if (!this.database) throw new Error('DATABASE_URL is not configured');
    return this.database;
  }

  /** ONB-001, ONB-004: one answer whatever the address; the email tells the difference. */
  async register(body: CreateRegistrationRequest, meta: ClientMeta): Promise<void> {
    const email = body.email.trim();
    const violations = body.password ? passwordViolations(body.password, email) : [];
    if (violations.length > 0) throw RegistrationErrors.passwordPolicy(violations);
    // Hashed for every request, so an address with an account answers in the same time.
    const passwordHash = body.password ? await this.hasher.hash(body.password) : null;
    const now = this.clock.now();
    const since = new Date(now.getTime() - REGISTRATION_LIMITS.emailWindowMs);

    await this.db.transaction().execute(async (trx) => {
      const user = await trx
        .selectFrom('user_')
        .select(['id', 'status', 'locale'])
        .where('email', '=', email)
        .executeTakeFirst();
      if (user) {
        // An account or invitation exists: a sign-in email, never a second account.
        const recent = await trx
          .selectFrom('email_outbox')
          .select(sql<string>`count(*)`.as('n'))
          .where('user_id', '=', user.id)
          .where('template', '=', 'registration_exists')
          .where('created_at', '>', since)
          .executeTakeFirstOrThrow();
        if (user.status === 'active' && Number(recent.n) < REGISTRATION_LIMITS.emailsPerAddress) {
          await this.outbox.enqueue(
            trx,
            { userId: user.id, template: 'registration_exists', locale: user.locale as Locale },
            now,
          );
        }
        await this.audit.platform(
          trx,
          {
            action: 'registration.existing_address',
            actorType: 'anonymous',
            entityType: 'user',
            entityId: user.id,
            ip: meta.ip,
          },
          now,
        );
        return;
      }

      const recent = await trx
        .selectFrom('registration')
        .select(sql<string>`count(*)`.as('n'))
        .where('email', '=', email)
        .where('created_at', '>', since)
        .executeTakeFirstOrThrow();
      if (Number(recent.n) >= REGISTRATION_LIMITS.emailsPerAddress) return;

      const row = await trx
        .insertInto('registration')
        .values({
          email,
          name: body.name,
          locale: body.locale,
          password_hash: passwordHash,
          restaurant_name: body.restaurantName,
          town: body.town,
          country: body.country,
          timezone: REGISTRATION_TIME_ZONES[body.country as RegistrationCountry],
          expires_at: new Date(now.getTime() + REGISTRATION_LIMITS.linkMs),
          ip: meta.ip,
          created_at: now,
          updated_at: now,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.outbox.enqueue(
        trx,
        { registrationId: row.id, template: 'registration_verify', locale: body.locale },
        now,
      );
      await this.audit.platform(
        trx,
        {
          action: 'registration.started',
          actorType: 'anonymous',
          entityType: 'registration',
          entityId: row.id,
          after: { restaurantName: body.restaurantName, town: body.town, country: body.country },
          ip: meta.ip,
        },
        now,
      );
    });
  }

  /**
   * The emailed link (ONB-003 as modified by v2.0): provisions the restaurant
   * and signs the registrant in, or answers the restaurants it resembles. A
   * verified registration may use the link again until it expires (a reload);
   * a provisioned one is closed.
   */
  async verify(id: string, token: string, meta: ClientMeta): Promise<VerifyResult> {
    const now = this.clock.now();
    try {
      return await this.db.transaction().execute(async (trx) => {
        const registration = await this.open(trx, id, token, now);
        if (registration.status !== 'pending' && registration.status !== 'verified') throw RegistrationErrors.closed();
        return { outcome: 'provisioned' as const, ...(await this.provision(trx, registration, meta, now)) };
      });
    } catch (error) {
      if (!(error instanceof PossibleDuplicateOrganisationError)) throw error;
      // The provisioning rolled back; record that the address is verified and what it matched.
      return this.db.transaction().execute(async (trx) => {
        const registration = await this.open(trx, id, token, now);
        if (registration.status !== 'pending' && registration.status !== 'verified') throw RegistrationErrors.closed();
        const ids = [...new Set(error.matches.map((match) => match.organisationId))];
        await trx
          .updateTable('registration')
          .set({ status: 'verified', verified_at: registration.verified_at ?? now, matches: ids })
          .where('id', '=', id)
          .execute();
        if (registration.status === 'pending') {
          await this.audit.platform(
            trx,
            {
              action: 'registration.verified',
              actorType: 'anonymous',
              entityType: 'registration',
              entityId: id,
              after: { possibleDuplicateOf: ids },
              ip: meta.ip,
            },
            now,
          );
        }
        return {
          outcome: 'duplicate' as const,
          restaurantName: registration.restaurant_name,
          town: registration.town,
          matches: await this.matches(trx, ids),
        };
      });
    }
  }

  /** "It is that restaurant": its administrators are asked to invite the registrant; nothing is created (DR-81 c). */
  async requestAccess(id: string, token: string, organisationId: string, meta: ClientMeta): Promise<void> {
    const now = this.clock.now();
    await this.db.transaction().execute(async (trx) => {
      const registration = await this.open(trx, id, token, now);
      if (registration.status !== 'verified') throw RegistrationErrors.closed();
      if (!registration.matches.includes(organisationId)) {
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'validation',
          'VALIDATION_FAILED',
          'Not one of the matches.',
          [{ field: 'organisationId', code: 'not_a_match' }],
        );
      }
      await trx
        .updateTable('registration')
        .set({ status: 'access_requested', access_requested_for: organisationId })
        .where('id', '=', id)
        .execute();

      // The organisation's active administrators, read in its own tenant.
      await applyTenantContext(trx, { organisationId });
      const admins = await trx
        .selectFrom('membership as m')
        .innerJoin('role as r', 'r.id', 'm.role_id')
        .innerJoin('user_ as u', 'u.id', 'm.user_id')
        .select(['u.id', 'u.locale'])
        .where('m.organisation_id', '=', organisationId)
        .where('m.status', '=', 'active')
        .where('r.key', '=', 'organisation_admin')
        .where('u.status', '=', 'active')
        .orderBy('m.created_at')
        .limit(REGISTRATION_LIMITS.accessRequestRecipients)
        .execute();
      for (const admin of admins) {
        await this.outbox.enqueue(
          trx,
          {
            userId: admin.id,
            template: 'registration_access_request',
            locale: admin.locale as Locale,
            registrationId: id,
          },
          now,
        );
      }
      await this.audit.platform(
        trx,
        {
          action: 'registration.access_requested',
          actorType: 'anonymous',
          entityType: 'registration',
          entityId: id,
          after: { organisationId, recipients: admins.length },
          ip: meta.ip,
        },
        now,
      );
    });
  }

  /** "It is a different restaurant": provisioned anyway, with the reason audited and shown to Guestit (DR-81 c). */
  async provisionAnyway(
    id: string,
    token: string,
    reason: string,
    meta: ClientMeta,
  ): Promise<{ organisationId: string; locationId: string; session: IssuedSession }> {
    const now = this.clock.now();
    return this.db.transaction().execute(async (trx) => {
      const registration = await this.open(trx, id, token, now);
      if (registration.status !== 'verified') throw RegistrationErrors.closed();
      return this.provision(trx, registration, meta, now, reason.trim());
    });
  }

  /** The registration the link names, locked; a wrong, used or expired link is one answer. */
  private async open(trx: Transaction<DB>, id: string, token: string, now: Date): Promise<RegistrationRow> {
    const row = await trx
      .selectFrom('registration')
      .select([
        'id',
        'email',
        'name',
        'locale',
        'password_hash',
        'restaurant_name',
        'town',
        'country',
        'timezone',
        'status',
        'token_hash',
        'expires_at',
        'verified_at',
        'matches',
        sql<string | null>`host(ip)`.as('ip'),
      ])
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
    if (!row || !row.token_hash || !matchesHash(token, row.token_hash) || row.expires_at <= now) {
      throw RegistrationErrors.linkInvalid();
    }
    return row as RegistrationRow;
  }

  private async provision(
    trx: Transaction<DB>,
    registration: RegistrationRow,
    meta: ClientMeta,
    now: Date,
    duplicateReason?: string,
  ): Promise<{ organisationId: string; locationId: string; session: IssuedSession }> {
    const taken = await trx.selectFrom('user_').select('id').where('email', '=', registration.email).executeTakeFirst();
    if (taken) throw RegistrationErrors.accountExists();
    if (registration.ip) {
      const since = new Date(now.getTime() - REGISTRATION_LIMITS.provisionWindowMs);
      const provisioned = await trx
        .selectFrom('registration')
        .select(sql<string>`count(*)`.as('n'))
        .where(sql<boolean>`ip = ${registration.ip}::inet`)
        .where('provisioned_at', '>', since)
        .executeTakeFirstOrThrow();
      if (Number(provisioned.n) >= REGISTRATION_LIMITS.provisionsPerIp) throw RegistrationErrors.provisioningLimit();
    }

    const user = await trx
      .insertInto('user_')
      .values({
        email: registration.email,
        name: registration.name,
        locale: registration.locale,
        email_verified_at: now,
      })
      .onConflict((oc) => oc.column('email').doNothing())
      .returning('id')
      .executeTakeFirst();
    if (!user) throw RegistrationErrors.accountExists();
    if (registration.password_hash)
      await trx
        .insertInto('password_credential')
        .values({ user_id: user.id, password_hash: registration.password_hash, changed_at: now })
        .execute();

    const country = registration.country;
    const { rows } = await sql<{ organisation: string; public: string }>`
      SELECT app_free_slug('organisation', ${slugFrom(registration.restaurant_name)}) AS organisation,
             app_free_slug('public', ${slugFrom(`${registration.restaurant_name} ${registration.town}`)}) AS public`.execute(
      trx,
    );
    const slugs = rows[0]!;
    const created = await this.onboarding.createOrganisation(
      {
        channel: 'self_registration',
        organisation: { name: registration.restaurant_name, slug: slugs.organisation, country },
        firstLocation: {
          name: registration.restaurant_name,
          slug: 'main',
          publicSlug: slugs.public,
          timezone: registration.timezone,
          address: { line: null, postalCode: null, town: registration.town, country },
        },
        ownerEmail: registration.email,
        ownerUserId: user.id,
        actorUserId: user.id,
        ...(duplicateReason ? { duplicateReason } : {}),
      },
      trx,
    );

    await trx
      .updateTable('registration')
      .set({
        status: 'provisioned',
        verified_at: registration.verified_at ?? now,
        provisioned_at: now,
        organisation_id: created.organisationId,
        user_id: user.id,
        duplicate_reason: duplicateReason ?? null,
      })
      .where('id', '=', registration.id)
      .execute();
    await this.audit.platform(
      trx,
      {
        action: registration.status === 'pending' ? 'registration.verified' : 'registration.provisioned',
        actorType: 'staff',
        actorId: user.id,
        entityType: 'registration',
        entityId: registration.id,
        after: { organisationId: created.organisationId, ...(duplicateReason ? { differentRestaurant: true } : {}) },
        ip: meta.ip,
      },
      now,
    );
    const session = await this.sessions.open(
      trx,
      { userId: user.id, authMethod: registration.password_hash ? 'password' : 'email' },
      meta,
      now,
    );
    return { ...created, session };
  }

  private async matches(trx: Transaction<DB>, ids: string[]): Promise<RegistrationMatch[]> {
    const { rows } = await sql<{ id: string; name: string; town: string | null }>`
      SELECT id, name, town FROM app_registration_matches(${ids}::uuid[])`.execute(trx);
    return rows.map((row) => ({ organisationId: row.id, name: row.name, town: row.town }));
  }
}

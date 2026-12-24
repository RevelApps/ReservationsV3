import { localeTag } from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { randomInt } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import type { Database } from '../database/database.ts';
import type { DB } from '../database/db.generated.ts';
import { applyTenantContext } from '../database/tenant-context.ts';
import { mintLinkToken, newToken, sha256 } from '../links/links.ts';
import { EMAIL_LOCALES, emailText, type EmailLocale, type EmailTemplate } from './texts.ts';
import { renderStaffEmail, type StaffEmailOptions } from './layout.ts';
import { EmailDeliveryOffError, type MailTransport } from './transport.ts';

export interface EmailDeliveryOptions {
  /** APP_BASE_URL: the staff app, where the links lead. */
  appBaseUrl: string;
  now: () => Date;
}

export type DeliveryOutcome = 'sent' | 'discarded' | 'already_done';

/**
 * Sends one email of the outbox (block B07; registers DR-40, DR-48).
 *
 * One transaction: the row is locked, the link is minted, the email is sent
 * and the row is marked sent. If sending fails, everything rolls back — the
 * row stays pending and no token exists — and the job retries. A second run
 * for a sent or discarded row does nothing (idempotent); two workers cannot
 * send the same row at once (row lock). A crash between the SMTP answer and
 * the commit can still send an email twice (at-least-once delivery); the
 * link of the duplicate does not work because its token was rolled back.
 *
 * Tokens travel only in the URL fragment (`#token=`), which browsers never
 * send to a server, so they cannot appear in access logs.
 */
export class EmailDelivery {
  constructor(
    private readonly db: Database,
    private readonly transport: MailTransport | null,
    private readonly options: EmailDeliveryOptions,
  ) {}

  async deliver(outboxId: string): Promise<DeliveryOutcome> {
    if (!this.transport) throw new EmailDeliveryOffError();
    const transport = this.transport;
    const now = this.options.now();
    return this.db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('email_outbox')
        .select([
          'id',
          'user_id',
          'registration_id',
          'organisation_id',
          'template',
          'locale',
          'membership_id',
          'challenge_id',
          'sent_at',
          'discarded_at',
        ])
        .where('id', '=', outboxId)
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw new Error('outbox row not found');
      if (row.sent_at || row.discarded_at) return 'already_done';

      const discard = async (
        reason: 'user_inactive' | 'invitation_not_pending' | 'registration_closed' | 'trial_converted',
      ): Promise<DeliveryOutcome> => {
        await trx
          .updateTable('email_outbox')
          .set({ discarded_at: now, discard_reason: reason })
          .where('id', '=', row.id)
          .execute();
        return 'discarded';
      };

      const locale = row.locale as EmailLocale;
      const template = row.template as EmailTemplate;
      const base = this.options.appBaseUrl.replace(/\/+$/, '');
      let to: string;
      const values: Record<string, string> = {};
      const layout: StaffEmailOptions = { baseUrl: base };

      if (template === 'registration_verify') {
        // A sign-up has no user yet (block B28a): the email goes to the registration's address.
        const registration = await this.registration(trx, row.registration_id);
        if (!registration || registration.status !== 'pending' || registration.expires_at <= now) {
          return discard('registration_closed');
        }
        const token = newToken();
        await trx
          .updateTable('registration')
          .set({ token_hash: sha256(token) })
          .where('id', '=', registration.id)
          .execute();
        to = registration.email;
        values.name = registration.name;
        values.restaurant = registration.restaurant_name;
        values.link = `${base}/signup/verify#id=${registration.id}&token=${token}`;
      } else {
        if (!row.user_id) throw new Error(`outbox row ${row.id} has no user`);
        const user = await trx
          .selectFrom('user_')
          .select(['email', 'name', 'status'])
          .where('id', '=', row.user_id)
          .executeTakeFirstOrThrow();
        if (user.status !== 'active') return discard('user_inactive');
        to = user.email;
        values.name = user.name;

        if (template === 'login_code') {
          const challenge = row.challenge_id
            ? await trx
                .selectFrom('email_code_challenge')
                .selectAll()
                .where('id', '=', row.challenge_id)
                .forUpdate()
                .executeTakeFirst()
            : null;
          if (
            !challenge ||
            challenge.user_id !== row.user_id ||
            challenge.consumed_at ||
            challenge.attempts >= 5 ||
            challenge.expires_at <= now
          )
            return discard('registration_closed');
          const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
          const codeHash = await hash(code, { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
          await trx
            .updateTable('email_code_challenge')
            .set({ code_hash: codeHash })
            .where('id', '=', challenge.id)
            .execute();
          values.code = code;
          // Signing in only: the link carries the code to the sign-in page. It works in the browser that asked for the
          // code (its cookie), so a forwarded or intercepted e-mail opens nothing. A confirmation stays on its screen.
          if (challenge.purpose === 'login') values.link = `${base}/login#id=${challenge.id}&code=${code}`;
          else layout.body = 'body_step_up';
        } else if (template === 'password_reset') {
          const token = await mintLinkToken(trx, { userId: row.user_id, purpose: 'password_reset' }, now);
          values.link = `${base}/reset-password#token=${token}`;
        } else if (template === 'account_locked') {
          values.link = `${base}/forgot-password`;
        } else if (template === 'registration_exists') {
          values.signin = `${base}/login`;
          values.forgot = `${base}/forgot-password`;
        } else if (template.startsWith('trial_')) {
          // Block B28b: a trial notice, with the dates of the trial as it is now.
          const trial = await this.trialNotice(trx, row.organisation_id, locale, now);
          if (!trial) return discard('trial_converted');
          Object.assign(values, trial, { link: `${base}/` });
        } else if (template === 'registration_access_request') {
          const request = await this.accessRequest(trx, row.registration_id);
          if (!request) return discard('registration_closed');
          Object.assign(values, request, { link: `${base}/` });
        } else {
          const invitation = await this.invitation(trx, row.membership_id);
          if (!invitation) return discard('invitation_not_pending');
          const token = await mintLinkToken(
            trx,
            { userId: row.user_id, purpose: 'invitation', membershipId: row.membership_id },
            now,
          );
          values.organisation = invitation.organisation;
          values.restaurant = invitation.location ?? invitation.organisation;
          layout.facts = [
            [emailText(locale, 'invitation', 'fact_restaurant', {}), values.restaurant],
            [emailText(locale, 'invitation', 'fact_role', {}), roleName(locale, invitation.roleKey, invitation.role)],
          ];
          values.link = `${base}/accept-invitation#token=${token}`;
        }
      }

      await transport.send({ to, ...renderStaffEmail(locale, template, values, layout) });
      await trx.updateTable('email_outbox').set({ sent_at: now }).where('id', '=', row.id).execute();
      return 'sent';
    });
  }

  private async registration(trx: Transaction<DB>, registrationId: string | null) {
    if (!registrationId) return null;
    return trx
      .selectFrom('registration')
      .select(['id', 'email', 'name', 'restaurant_name', 'status', 'expires_at'])
      .where('id', '=', registrationId)
      .forUpdate()
      .executeTakeFirst();
  }

  /**
   * The organisation, the date the notice is about and the days left (block
   * B28b; DR-83 b), in the recipient's language and the first location's time
   * zone; null once the trial was converted (the notice is discarded).
   */
  private async trialNotice(
    trx: Transaction<DB>,
    organisationId: string | null,
    locale: EmailLocale,
    now: Date,
  ): Promise<{ organisation: string; ends: string; graceends: string; deletion: string; days: string } | null> {
    if (!organisationId) return null;
    await applyTenantContext(trx, { organisationId });
    const found = await trx
      .selectFrom('organisation as o')
      .innerJoin('trial_state as t', 't.organisation_id', 'o.id')
      .select(['o.name', 't.state', 't.trial_ends_at', 't.grace_ends_at', 't.deletion_due_at'])
      .where('o.id', '=', organisationId)
      .executeTakeFirst();
    if (!found || found.state === 'active' || found.state === 'deleted') return null;
    if (!found.trial_ends_at || !found.grace_ends_at || !found.deletion_due_at) return null;
    const zone = await trx
      .selectFrom('location')
      .select('timezone')
      .where('organisation_id', '=', organisationId)
      .orderBy('created_at')
      .orderBy('id')
      .executeTakeFirst();
    const format = new Intl.DateTimeFormat(localeTag(locale), {
      dateStyle: 'long',
      timeZone: zone?.timezone ?? 'Europe/Amsterdam',
    });
    const deletion = new Date(found.deletion_due_at);
    return {
      organisation: found.name,
      ends: format.format(new Date(found.trial_ends_at)),
      graceends: format.format(new Date(found.grace_ends_at)),
      deletion: format.format(deletion),
      days: String(Math.max(0, Math.ceil((deletion.getTime() - now.getTime()) / 86_400_000))),
    };
  }

  /** Who asks for access to which organisation (block B28a; DR-81 c); null when the request is gone. */
  private async accessRequest(
    trx: Transaction<DB>,
    registrationId: string | null,
  ): Promise<{ requester: string; email: string; restaurant: string; town: string; organisation: string } | null> {
    if (!registrationId) return null;
    const registration = await trx
      .selectFrom('registration')
      .select(['name', 'email', 'restaurant_name', 'town', 'status', 'access_requested_for'])
      .where('id', '=', registrationId)
      .executeTakeFirst();
    if (!registration || registration.status !== 'access_requested' || !registration.access_requested_for) return null;
    // The organisation is a tenant row: read its name in its own tenant.
    await applyTenantContext(trx, { organisationId: registration.access_requested_for });
    const organisation = await trx
      .selectFrom('organisation')
      .select('name')
      .where('id', '=', registration.access_requested_for)
      .executeTakeFirst();
    if (!organisation) return null;
    return {
      requester: registration.name,
      email: registration.email,
      restaurant: registration.restaurant_name,
      town: registration.town,
      organisation: organisation.name,
    };
  }

  /** The pending invitation's organisation, role and location names; null when it is no longer pending. */
  private async invitation(
    trx: Transaction<DB>,
    membershipId: string | null,
  ): Promise<{ organisation: string; role: string; roleKey: string; location: string | null } | null> {
    if (!membershipId) return null;
    const { rows } = await sql<{ organisation_id: string }>`
      SELECT organisation_id FROM app_membership_scope(${membershipId})`.execute(trx);
    const organisationId = rows[0]?.organisation_id;
    if (!organisationId) return null;
    // Memberships, organisations and locations are tenant rows: read them in the invitation's tenant.
    await applyTenantContext(trx, { organisationId });
    const found = await trx
      .selectFrom('membership as m')
      .innerJoin('organisation as o', 'o.id', 'm.organisation_id')
      .innerJoin('role as r', 'r.id', 'm.role_id')
      .leftJoin('location as l', 'l.id', 'm.location_id')
      .select(['m.status', 'o.name as organisation', 'r.name as role', 'r.key as role_key', 'l.name as location'])
      .where('m.id', '=', membershipId)
      .executeTakeFirst();
    if (!found || found.status !== 'invited') return null;
    return { organisation: found.organisation, role: found.role, roleKey: found.role_key, location: found.location };
  }
}

/** A standard role in the reader's language, as the staff screen calls it; a role of an organisation keeps its name. */
function roleName(locale: EmailLocale, key: string, name: string): string {
  const texts: Record<string, string> = EMAIL_LOCALES[locale].invitation;
  return texts[`role_${key}`] ?? name;
}

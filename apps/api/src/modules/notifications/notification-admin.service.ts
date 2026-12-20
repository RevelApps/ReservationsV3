import { Inject, Injectable } from '@nestjs/common';
import {
  type NotificationLocale,
  type NotificationLog,
  type NotificationLogEntry,
  type NotificationLogQuery,
  type NotificationSkipReason,
  type NotificationStatus,
  type NotificationTemplate,
  type NotificationTemplateKey,
  missingPlaceholders,
  unknownPlaceholders,
  type UpdateNotificationTemplateRequest,
} from '@guestit/contracts';
import { listTemplates } from '@guestit/backend';
import type { Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';

/**
 * The e-mail texts and the notification log (block B22b; SET-005, SYS-001;
 * DR-74 c, f, g). A text is HQ's for the organisation (location null) or a
 * location's own; reverting deletes the own text, so the level above applies
 * again. Texts are versioned and audited (`template.update`,
 * `.revert`; the audit keeps which message and language, not the text). The
 * log shows the recipient masked only.
 */
@Injectable()
export class NotificationAdminService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
  ) {
    super(database);
  }

  templates(scope: TenantContext): Promise<NotificationTemplate[]> {
    return this.inScope(scope, async (trx) => {
      await this.exists(trx, scope);
      return listTemplates(trx, scope.organisationId, scope.locationId ?? null);
    });
  }

  saveTemplate(
    scope: TenantContext,
    key: NotificationTemplateKey,
    locale: NotificationLocale,
    body: UpdateNotificationTemplateRequest,
    actor: AuditActor,
  ): Promise<NotificationTemplate> {
    const problems = [
      ...unknownPlaceholders(key, body.subject, 'subject').map(() => ({
        field: 'subject',
        code: 'unknown_placeholder',
      })),
      ...unknownPlaceholders(key, body.body, 'body').map(() => ({ field: 'body', code: 'unknown_placeholder' })),
      // ZC item 6: the time proposal is accepted through its link only, so its text keeps {link}.
      ...missingPlaceholders(key, body.body).map(() => ({ field: 'body', code: 'missing_placeholder' })),
    ];
    if (problems.length > 0) throw ApiError.validation(problems.slice(0, 2));
    const locationId = scope.locationId ?? null;
    return this.inScope(scope, async (trx) => {
      await this.exists(trx, scope);
      const current = await this.own(trx, scope, key, locale).forUpdate().executeTakeFirst();
      if ((current?.version ?? 0) !== body.version) throw stale();
      if (current) {
        await trx
          .updateTable('notification_template')
          .set((eb) => ({ subject: body.subject, body: body.body, version: eb('version', '+', 1) }))
          .where('id', '=', current.id)
          .execute();
      } else {
        await trx
          .insertInto('notification_template')
          .values({
            organisation_id: scope.organisationId,
            location_id: locationId,
            key,
            locale,
            subject: body.subject,
            body: body.body,
          })
          .execute();
      }
      await this.record(trx, scope, 'template.update', key, locale, actor);
      return this.one(trx, scope, key, locale);
    });
  }

  revertTemplate(
    scope: TenantContext,
    key: NotificationTemplateKey,
    locale: NotificationLocale,
    actor: AuditActor,
  ): Promise<NotificationTemplate> {
    return this.inScope(scope, async (trx) => {
      await this.exists(trx, scope);
      const current = await this.own(trx, scope, key, locale).forUpdate().executeTakeFirst();
      if (current) {
        await trx.deleteFrom('notification_template').where('id', '=', current.id).execute();
        await this.record(trx, scope, 'template.revert', key, locale, actor);
      }
      return this.one(trx, scope, key, locale);
    });
  }

  log(scope: TenantContext, query: NotificationLogQuery): Promise<NotificationLog> {
    const locationId = scope.locationId!;
    return this.inScope(scope, async (trx) => {
      await this.exists(trx, scope);
      let q = trx
        .selectFrom('notification as n')
        .leftJoin('reservation as r', (join) =>
          join.onRef('r.location_id', '=', 'n.location_id').onRef('r.id', '=', 'n.reservation_id'),
        )
        .leftJoin('waitlist_entry as w', (join) =>
          join.onRef('w.location_id', '=', 'n.location_id').onRef('w.id', '=', 'n.waitlist_entry_id'),
        )
        .select([
          'n.id',
          'n.created_at',
          'n.due_at',
          'n.channel',
          'n.template',
          'n.language',
          'n.to_masked',
          'n.status',
          'n.skip_reason',
          'n.attempts',
          'n.error_code',
          'n.sent_at',
          'n.delivered_at',
          'n.reservation_id',
          'n.waitlist_entry_id',
          'r.guest_name',
          'w.name as waitlist_name',
        ])
        .where('n.location_id', '=', locationId);
      if (query.reservationId) q = q.where('n.reservation_id', '=', query.reservationId);
      if (query.status) q = q.where('n.status', '=', query.status);
      if (query.before) q = q.where('n.id', '<', query.before);
      const rows = await q
        // UUID v7 ids follow creation order, also within one millisecond: a stable keyset.
        .orderBy('n.id', 'desc')
        .limit(query.limit + 1)
        .execute();
      const page = rows.slice(0, query.limit);
      const items: NotificationLogEntry[] = page.map((row) => ({
        id: row.id,
        createdAt: row.created_at.toISOString(),
        dueAt: row.due_at.toISOString(),
        channel: row.channel as NotificationLogEntry['channel'],
        template: row.template as NotificationTemplateKey | 'staff_reply',
        language: row.language as NotificationLocale,
        toMasked: row.to_masked,
        status: row.status as NotificationStatus,
        skipReason: row.skip_reason as NotificationSkipReason | null,
        attempts: row.attempts,
        errorCode: row.error_code,
        sentAt: row.sent_at ? row.sent_at.toISOString() : null,
        deliveredAt: row.delivered_at ? row.delivered_at.toISOString() : null,
        reservationId: row.reservation_id,
        waitlistEntryId: row.waitlist_entry_id,
        guestName: row.guest_name ?? row.waitlist_name ?? null,
      }));
      return {
        items,
        next: rows.length > query.limit ? page[page.length - 1]!.id : null,
      };
    });
  }

  private own(trx: Transaction<DB>, scope: TenantContext, key: string, locale: string) {
    let q = trx
      .selectFrom('notification_template')
      .select(['id', 'version'])
      .where('organisation_id', '=', scope.organisationId)
      .where('key', '=', key)
      .where('locale', '=', locale);
    q = scope.locationId ? q.where('location_id', '=', scope.locationId) : q.where('location_id', 'is', null);
    return q;
  }

  private async one(
    trx: Transaction<DB>,
    scope: TenantContext,
    key: NotificationTemplateKey,
    locale: NotificationLocale,
  ): Promise<NotificationTemplate> {
    const all = await listTemplates(trx, scope.organisationId, scope.locationId ?? null);
    return all.find((t) => t.key === key && t.locale === locale)!;
  }

  private record(
    trx: Transaction<DB>,
    scope: TenantContext,
    action: string,
    key: string,
    locale: string,
    actor: AuditActor,
  ): Promise<void> {
    return this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        ...(scope.locationId ? { locationId: scope.locationId } : {}),
        ...actor,
        action,
        entityType: scope.locationId ? 'location' : 'organisation',
        entityId: scope.locationId ?? scope.organisationId,
        after: { key, locale },
      },
      this.clock.now(),
    );
  }

  /** The organisation, or the location within it (out of scope: 404). */
  private async exists(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
    const row = scope.locationId
      ? await trx
          .selectFrom('location')
          .select('id')
          .where('organisation_id', '=', scope.organisationId)
          .where('id', '=', scope.locationId)
          .executeTakeFirst()
      : await trx.selectFrom('organisation').select('id').where('id', '=', scope.organisationId).executeTakeFirst();
    if (!row) throw ApiError.notFound();
  }
}

function stale(): ApiError {
  return ApiError.conflict('STALE_VERSION', 'The text was changed by someone else; reload and try again.');
}

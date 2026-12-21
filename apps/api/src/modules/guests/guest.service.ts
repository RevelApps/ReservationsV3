import { Inject, Injectable } from '@nestjs/common';
import type {
  Birthday,
  ConsentHistoryKind,
  ConsentHistorySource,
  CreateGuestRequest,
  InvoiceDetails,
  Guest,
  GuestExport,
  GuestPage,
  GuestQuery,
  RecordConsentRequest,
  Salutation,
  UpdateGuestRequest,
  Locale,
} from '@guestit/contracts';
import {
  changedInvoiceFields,
  GUEST_PAGE_DEFAULT,
  normaliseInvoiceDetails,
  type GuestInvoiceDetailsRequest,
} from '@guestit/contracts';
import { anonymiseGuest, consentKindHasContact, GUEST_TAG_LIMIT, profileConsentKeys } from '@guestit/backend';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { mapDatabaseError } from '../../common/database-errors';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';
import type { RequestContext } from '../tenancy/request-context';
import { GuestMatcher } from './guest-matcher';
import {
  alsoUnblocked,
  findGuest,
  guestFamily,
  type GuestRecord,
  invoiceDetailsOf,
  mergedFamily,
  statusOf,
  toGuest,
  toSummary,
} from './guest-records';
import { normalisePhone } from './identity-keys';

/** The fields a staff member edits; identity keys already normalised. */
interface GuestColumns {
  name: string;
  email: string | null;
  phone: string | null;
  language: string | null;
  tags: string[];
  notes: string | null;
  blocked: boolean;
  /**
   * DR-189: the FEAT-023 name parts. Absent (undefined) when the request left
   * them out, so an update keeps the stored value; null clears it.
   */
  salutation?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  company_name?: string | null;
  /** DR-189 (part 2): as the name parts; the birthday is month and day together, never a year. */
  country?: string | null;
  birth_month?: number | null;
  birth_day?: number | null;
}

const EDITABLE: (keyof GuestColumns)[] = [
  'name',
  'email',
  'phone',
  'language',
  'tags',
  'notes',
  'blocked',
  'salutation',
  'first_name',
  'last_name',
  'company_name',
  'country',
  'birth_month',
  'birth_day',
];

/**
 * The fields an import may fill on an existing profile, and so revert (block
 * B25; DR-189 the name parts, country, birthday and invoice details).
 */
const IMPORT_FILLABLE = new Set([
  'email',
  'phone',
  'language',
  'notes',
  'tags',
  'salutation',
  'first_name',
  'last_name',
  'company_name',
  'country',
  'birth_month',
  'birth_day',
  'invoice_details',
]);

/** A guest as an import row gives it (block B25). */
export interface ImportedGuestFields {
  name: string | null;
  email: string | null;
  phone: string | null;
  language: Locale | null;
  tags: string[];
  notes: string | null;
  blocked: boolean;
  /** DR-189: the FEAT-023 fields; an existing profile only gets them where it has none. */
  salutation: Salutation | null;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  /** DR-189: the last activity of a new profile from the file; default the moment of the import. */
  lastActivityAt?: Date;
  /** DR-189 (part 2): only where the profile has none, as the name parts. */
  country?: string | null;
  birthday?: Birthday | null;
  /** DR-189 (part 2): from the file's address columns; only on a profile without invoice details. */
  invoiceDetails?: InvoiceDetails | null;
  /** DR-194: customer since, from the file; a new profile only. */
  customerSince?: Date | null;
}

/** DR-189: the request field and the column of each FEAT-023 name part. */
const NAME_PARTS = [
  ['salutation', 'salutation'],
  ['firstName', 'first_name'],
  ['lastName', 'last_name'],
  ['companyName', 'company_name'],
] as const;

/**
 * Guests of one organisation (block B08; GUEST-001..004, HQ-005). Every method
 * runs in the caller's scope (organisation-wide; location data limited to the
 * caller's reach) and writes its audit event in the same transaction. Audit
 * events of creates, updates and consent name the changed fields, not their
 * values (register DR-53); merges keep both profiles for their undo.
 */
@Injectable()
export class GuestService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(GuestMatcher) private readonly matcher: GuestMatcher,
  ) {
    super(database);
  }

  search(ctx: RequestContext, query: GuestQuery): Promise<GuestPage> {
    const scope = orgScope(ctx);
    const limit = query.limit ?? GUEST_PAGE_DEFAULT;
    const after = query.cursor ? decodeCursor(query.cursor) : null;
    return this.inScope(scope, async (trx) => {
      let select = trx
        .selectFrom('guest')
        .selectAll()
        .where(this.organisationFilter('guest', scope))
        .where('merged_into_id', 'is', null)
        .where('anonymised_at', 'is', null)
        // Block B25 (DR-103 d): an archived profile is hidden from search and lists.
        .where('archived_at', 'is', null);
      if (query.q) {
        const text = likeEscape(query.q.trim().toLowerCase().replace(/\s+/g, ' '));
        // Digits search the phone only when the query looks like a phone number.
        const digits = /^[+\d\s().-]+$/.test(query.q) ? query.q.replace(/\D/g, '') : '';
        select = select.where((eb) =>
          eb.or([
            eb('name_key', 'like', `%${text}%`),
            eb('email_key', 'like', `${text}%`),
            ...(digits.length >= 3 ? [eb('phone', 'like', `%${digits}%`)] : []),
          ]),
        );
      }
      // FEAT-024 P9: the guests that carry one tag (the guest-tag editor's usage list).
      if (query.tag) {
        const tag = query.tag;
        select = select.where(sql<boolean>`${tag} = any(guest.tags)`);
      }
      // FEAT-024 P6: the total before the cursor narrows the list.
      const counted = await select
        .clearSelect()
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .executeTakeFirst();
      if (after) {
        select = select.where((eb) => eb(eb.refTuple('name_key', 'id'), '>', eb.tuple(after.name, after.id)));
      }
      const rows = await select
        .orderBy('name_key')
        .orderBy('id')
        .limit(limit + 1)
        .execute();
      const page = rows.slice(0, limit);
      const shared = await this.sharedPhones(trx, scope.organisationId, page);
      const here = query.locationId ? await this.here(trx, ctx, query.locationId, page) : null;
      const last = page[page.length - 1];
      return {
        items: page.map((row) => ({
          ...toSummary(row, row.phone !== null && shared.has(row.phone)),
          here: here ? (here.get(row.id) ?? { visits: 0, noShows: 0, lastVisit: null }) : null,
        })),
        nextCursor: rows.length > limit && last ? encodeCursor(last.name_key ?? '', last.id) : null,
        total: Number(counted?.n ?? 0),
      };
    });
  }

  /**
   * FEAT-024 P6: visits, no-shows and the last finished visit at one location
   * for a page of guests. The location must be in the caller's reach (else 404).
   */
  private async here(
    trx: Transaction<DB>,
    ctx: RequestContext,
    locationId: string,
    page: GuestRecord[],
  ): Promise<Map<string, { visits: number; noShows: number; lastVisit: string | null }>> {
    if (ctx.reach !== 'all' && !ctx.reach.includes(locationId)) throw ApiError.notFound();
    const organisationId = orgScope(ctx).organisationId;
    // Organisation-wide reach still needs a location of this organisation.
    const known = await trx
      .selectFrom('location')
      .select('id')
      .where('organisation_id', '=', organisationId)
      .where('id', '=', locationId)
      .executeTakeFirst();
    if (!known) throw ApiError.notFound();
    const out = new Map<string, { visits: number; noShows: number; lastVisit: string | null }>();
    const ids = page.map((row) => row.id);
    if (ids.length === 0) return out;
    const data = await trx
      .selectFrom('guest_location_data')
      .select(['guest_id', 'visits', 'no_shows'])
      .where('organisation_id', '=', organisationId)
      .where('location_id', '=', locationId)
      .where('guest_id', 'in', ids)
      .execute();
    for (const row of data) out.set(row.guest_id, { visits: row.visits, noShows: row.no_shows, lastVisit: null });
    const lastVisits = await trx
      .selectFrom('reservation')
      .select((eb) => ['guest_id', eb.fn.max('business_date').as('last')])
      .where('organisation_id', '=', organisationId)
      .where('location_id', '=', locationId)
      .where('guest_id', 'in', ids)
      .where('visit_status', '=', 'done')
      .groupBy('guest_id')
      .execute();
    for (const row of lastVisits) {
      if (!row.guest_id || !row.last) continue;
      const value = row.last as unknown;
      const last = typeof value === 'string' ? value.slice(0, 10) : dateOnly(value as Date);
      const entry = out.get(row.guest_id) ?? { visits: 0, noShows: 0, lastVisit: null };
      out.set(row.guest_id, { ...entry, lastVisit: last });
    }
    return out;
  }

  /**
   * FEAT-024 P6 (register DR-161 e; decision B9): staff "Delete" — the guest
   * is anonymised exactly as retention does (profile, booking contacts,
   * invoice details, messages, attachments, agreement texts), never deleted.
   * Version-checked; audited `guest.anonymised` with the reason.
   */
  anonymise(ctx: RequestContext, id: string, body: { version: number; reason: string }): Promise<void> {
    const scope = orgScope(ctx);
    return this.inScope(scope, async (trx) => {
      const before = await findGuest(trx, scope.organisationId, id, { forUpdate: true });
      if (!before) throw ApiError.notFound();
      requireLive(before);
      if (before.version !== body.version) throw stale();
      const now = this.clock.now();
      if (!(await anonymiseGuest(trx, scope.organisationId, id, now))) {
        throw ApiError.conflict('GUEST_NOT_LIVE', 'This guest profile was merged, anonymised or archived.');
      }
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          actorType: 'staff',
          actorId: ctx.userId,
          action: 'guest.anonymised',
          entityType: 'guest',
          entityId: id,
          after: { reason: body.reason },
        },
        now,
      );
    });
  }

  get(ctx: RequestContext, id: string): Promise<Guest> {
    const scope = orgScope(ctx);
    return this.inScope(scope, async (trx) => {
      const row = await findGuest(trx, scope.organisationId, id);
      if (!row) throw ApiError.notFound();
      return this.present(trx, row, ctx);
    });
  }

  create(ctx: RequestContext, body: CreateGuestRequest): Promise<Guest> {
    const scope = orgScope(ctx);
    return this.inScope(scope, async (trx) => {
      const columns = await this.columns(trx, scope.organisationId, body);
      const now = this.clock.now();
      let row: GuestRecord;
      try {
        row = await trx
          .insertInto('guest')
          .values({ organisation_id: scope.organisationId, ...columns, last_activity_at: now })
          .returningAll()
          .executeTakeFirstOrThrow();
      } catch (error) {
        mapDatabaseError(error);
      }
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          actorType: 'staff',
          actorId: ctx.userId,
          action: 'guest.created',
          entityType: 'guest',
          entityId: row.id,
          after: { fields: filled(columns) },
        },
        now,
      );
      return this.present(trx, row, ctx);
    });
  }

  update(ctx: RequestContext, id: string, body: UpdateGuestRequest): Promise<Guest> {
    const scope = orgScope(ctx);
    const { version, ...fields } = body;
    return this.inScope(scope, async (trx) => {
      const before = await findGuest(trx, scope.organisationId, id, { forUpdate: true });
      if (!before) throw ApiError.notFound();
      requireLive(before);
      if (before.version !== version) throw stale();
      const columns = await this.columns(trx, scope.organisationId, fields);
      let row: GuestRecord;
      try {
        row = await trx
          .updateTable('guest')
          .set((eb) => ({ ...columns, version: eb('version', '+', 1) }))
          .where(this.organisationFilter('guest', scope))
          .where('id', '=', id)
          .where('version', '=', version)
          .returningAll()
          .executeTakeFirstOrThrow();
      } catch (error) {
        mapDatabaseError(error);
      }
      // DR-194 (j): a consent was given for the old contact; it does not follow the guest to a new one.
      await this.withdrawOnContactChange(trx, scope.organisationId, id, before, row, {
        actorType: 'staff',
        actorId: ctx.userId,
      });
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          actorType: 'staff',
          actorId: ctx.userId,
          action: 'guest.updated',
          entityType: 'guest',
          entityId: id,
          after: { fields: changed(before, row) },
        },
        this.clock.now(),
      );
      // DR-191 (BG-2): a profile staff keep or set unblocked clears its whole merge family, or a profile merged
      // into it would keep the guest blocked (guestBlockedSql). One `guest.updated` per profile cleared, naming
      // the survivor. Blocking sets this profile only, as before.
      if (!row.blocked) await this.unblockFamily(trx, ctx, id);
      return this.present(trx, row, ctx);
    });
  }

  private async unblockFamily(trx: Transaction<DB>, ctx: RequestContext, id: string): Promise<void> {
    const organisationId = ctx.scope.organisationId;
    const others = alsoUnblocked(await guestFamily(trx, organisationId, id), id);
    if (others.length === 0) return;
    await trx
      .updateTable('guest')
      .set((eb) => ({ blocked: false, version: eb('version', '+', 1) }))
      .where('organisation_id', '=', organisationId)
      .where('id', 'in', others)
      .execute();
    const now = this.clock.now();
    for (const other of others) {
      await this.audit.tenant(
        trx,
        {
          organisationId,
          actorType: 'staff',
          actorId: ctx.userId,
          action: 'guest.updated',
          entityType: 'guest',
          entityId: other,
          after: { fields: ['blocked'], unblockedWith: id },
        },
        now,
      );
    }
  }

  // ---- import (block B25; ADR 0006; register DR-103) ----

  /**
   * A new profile of an import commit, in the commit's transaction: the
   * same normalisation, unique keys and audit as `create` (field names only).
   */
  async createImported(
    trx: Transaction<DB>,
    organisationId: string,
    fields: ImportedGuestFields,
    actor: AuditActor,
    importJobId: string,
  ): Promise<{ id: string; version: number }> {
    const columns = await this.columns(trx, organisationId, { ...fields, name: fields.name ?? '' });
    const now = this.clock.now();
    let row: { id: string; version: number };
    try {
      row = await trx
        .insertInto('guest')
        .values({
          organisation_id: organisationId,
          ...columns,
          name: fields.name,
          last_activity_at: fields.lastActivityAt ?? now,
          customer_since: fields.customerSince ?? null,
          invoice_details: fields.invoiceDetails ? JSON.stringify(fields.invoiceDetails) : null,
        })
        .returning(['id', 'version'])
        .executeTakeFirstOrThrow();
    } catch (error) {
      mapDatabaseError(error);
    }
    await this.audit.tenant(
      trx,
      {
        organisationId,
        ...actor,
        action: 'guest.created',
        entityType: 'guest',
        entityId: row.id,
        after: {
          fields: [
            ...filled({ ...columns, name: fields.name ?? '' }),
            ...(fields.invoiceDetails ? ['invoice_details'] : []),
          ],
          origin: 'import',
          importJobId,
        },
      },
      now,
    );
    return row;
  }

  /**
   * DR-187: a consent of a profile this import created, as an event of
   * `kind` (marketing; marketing SMS since DR-189) with source `import` (the
   * job id in its audit record). Only a yes, and only while the profile has no
   * event of that kind yet: a later row of the same guest never adds a second
   * one, and an import never overrides a consent or opt-out recorded
   * otherwise. An event of another kind does not count. The event names the
   * job (`import_job_id`, review 2026-12-19), so its rollback finds its own
   * event only. Returns whether it wrote one.
   */
  async recordImportedConsent(
    trx: Transaction<DB>,
    organisationId: string,
    guestId: string,
    kind: ImportedConsentKind,
    occurredAt: Date,
    actor: AuditActor,
    importJobId: string,
  ): Promise<boolean> {
    const existing = await trx
      .selectFrom('consent_event')
      .select('id')
      .where('organisation_id', '=', organisationId)
      .where('guest_id', '=', guestId)
      .where('kind', '=', kind)
      .limit(1)
      .executeTakeFirst();
    if (existing) return false;
    // DR-194 (j), Codex review of 9ce42f96, point 2: the yes is for the profile's contact as the import left it;
    // a profile without the contact of this kind gets no yes (the database refuses one).
    const profile = await trx
      .selectFrom('guest')
      .select(['email', 'phone'])
      .where('organisation_id', '=', organisationId)
      .where('id', '=', guestId)
      .executeTakeFirst();
    if (!profile || !consentKindHasContact(kind, profile)) return false;
    const now = this.clock.now();
    await trx
      .insertInto('consent_event')
      .values({
        organisation_id: organisationId,
        guest_id: guestId,
        kind,
        granted: true,
        source: 'import',
        import_job_id: importJobId,
        recorded_by: actor.actorType === 'staff' ? actor.actorId : null,
        occurred_at: occurredAt,
        ...profileConsentKeys(organisationId, guestId),
      })
      .execute();
    await this.audit.tenant(
      trx,
      {
        organisationId,
        ...actor,
        action: 'guest.consent_granted',
        entityType: 'guest',
        entityId: guestId,
        after: {
          kind,
          granted: true,
          source: 'import',
          occurredAt: occurredAt.toISOString(),
          importJobId,
        },
      },
      now,
    );
    return true;
  }

  /**
   * DR-187 (review 2026-12-19): the rollback of an import whose profile could
   * not be archived (changed meanwhile, or another reservation points at it)
   * withdraws the consent the import recorded, so the file's yes does not stay
   * in force. Per kind, only while the import's own event is still the latest
   * one (the order every consent check reads): a later opt-in or opt-out by the
   * guest or staff stays as it is. The import's own event is the one that names
   * this job (`import_job_id`, review 2026-12-19): an event that staff recorded
   * with the source `import` through recordConsent names no job and is never
   * withdrawn. The withdrawal is a new event, source `import_rollback`, naming
   * the job, the job id also in its audit record. Returns the kinds it withdrew.
   */
  async withdrawImportedConsent(
    trx: Transaction<DB>,
    organisationId: string,
    guestId: string,
    actor: AuditActor,
    importJobId: string,
  ): Promise<ConsentHistoryKind[]> {
    const withdrawn: ConsentHistoryKind[] = [];
    const now = this.clock.now();
    for (const kind of IMPORTED_CONSENT_KINDS) {
      const latest = await trx
        .selectFrom('consent_event')
        .select(['granted', 'source', 'import_job_id', 'email_key', 'phone_key'])
        .where('organisation_id', '=', organisationId)
        .where('guest_id', '=', guestId)
        .where('kind', '=', kind)
        .orderBy('occurred_at', 'desc')
        .orderBy('id', 'desc')
        .limit(1)
        .executeTakeFirst();
      if (!latest || latest.source !== 'import' || latest.import_job_id !== importJobId || !latest.granted) continue;
      await trx
        .insertInto('consent_event')
        .values({
          organisation_id: organisationId,
          guest_id: guestId,
          kind,
          granted: false,
          source: 'import_rollback',
          import_job_id: importJobId,
          recorded_by: actor.actorType === 'staff' ? actor.actorId : null,
          occurred_at: now,
          // The contact of the import's own yes (Codex review of 9ce42f96, point 2).
          email_key: latest.email_key,
          phone_key: latest.phone_key,
        })
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId,
          ...actor,
          action: 'guest.consent_withdrawn',
          entityType: 'guest',
          entityId: guestId,
          after: { kind, granted: false, source: 'import_rollback', importJobId },
        },
        now,
      );
      withdrawn.push(kind);
    }
    return withdrawn;
  }

  /**
   * DR-194 (j), Codex round 2, point 2 (the lead, 2026-12-20): a marketing
   * consent is given for a contact. When the email address or the phone
   * number of a profile changes (staff edit it), the consent of that channel
   * in force for the old contact is withdrawn in the same transaction, from
   * whatever source it came: a new event, source `contact_changed`, kind
   * `marketing` for the email, `marketing_sms` for the phone (an SMS opt-out
   * only, so the email consent stays). A change is an old contact that is
   * replaced or cleared (compared normalised: email key, E.164); filling an
   * empty one, or another spelling of the same address, is none. Only a
   * consent in force is withdrawn: for the email the latest `marketing` yes,
   * for the phone the latest `marketing_sms` yes or a marketing yes that counts
   * for SMS (marketingYesCounts: not an import's) without an SMS opt-out after
   * it. The edit carries no consent, so it never gives one again in the same
   * action. Returns the kinds it withdrew.
   */
  async withdrawOnContactChange(
    trx: Transaction<DB>,
    organisationId: string,
    guestId: string,
    before: { email_key: string | null; phone: string | null },
    after: { email_key: string | null; phone: string | null },
    actor: AuditActor,
  ): Promise<ConsentHistoryKind[]> {
    const changed = (old: string | null, now: string | null) => old !== null && old !== now;
    const latest = (kind: 'marketing' | 'marketing_sms') =>
      trx
        .selectFrom('consent_event')
        .select(['granted', 'source'])
        .where('organisation_id', '=', organisationId)
        .where('guest_id', '=', guestId)
        .where('kind', '=', kind)
        .orderBy('occurred_at', 'desc')
        .orderBy('id', 'desc')
        .limit(1)
        .executeTakeFirst();
    const marketing = await latest('marketing');
    const sms = await latest('marketing_sms');
    // The final Codex review of the assembled branch (190009de): the old number keeps no SMS yes, whatever the
    // e-mail did meanwhile. The general yes that counts for SMS is read as the SMS decision reads it (mayMarket,
    // consent_for_sms): without an e-mail change's withdrawal, so an earlier e-mail change cannot hide it.
    const forSms = await trx
      .selectFrom('consent_event')
      .select(['granted', 'source'])
      .where('organisation_id', '=', organisationId)
      .where('guest_id', '=', guestId)
      .where('kind', '=', 'marketing')
      .where('source', '<>', 'contact_changed')
      .orderBy('occurred_at', 'desc')
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirst();
    const kinds: ('marketing' | 'marketing_sms')[] = [];
    if (changed(before.email_key, after.email_key) && marketing?.granted) kinds.push('marketing');
    if (
      changed(before.phone, after.phone) &&
      (sms?.granted || (sms?.granted !== false && forSms?.granted && forSms.source !== 'import'))
    ) {
      kinds.push('marketing_sms');
    }
    const now = this.clock.now();
    for (const kind of kinds) {
      await trx
        .insertInto('consent_event')
        .values({
          organisation_id: organisationId,
          guest_id: guestId,
          kind,
          granted: false,
          source: 'contact_changed',
          recorded_by: actor.actorType === 'staff' ? actor.actorId : null,
          occurred_at: now,
          // The contact the withdrawn consent was given for: the old one (Codex review of 0fb2c210, point 1),
          // keyed by the database (Codex review of 221fb1e3, point 3).
          email_key: sql<string>`consent_email_key(${before.email_key})`,
          phone_key: sql<string>`consent_phone_key(${before.phone})`,
        })
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId,
          ...actor,
          action: 'guest.consent_withdrawn',
          entityType: 'guest',
          entityId: guestId,
          after: { kind, granted: false, source: 'contact_changed' },
        },
        now,
      );
    }
    return kinds;
  }

  /**
   * Fills the empty fields of an existing profile from an import row (never
   * overwrites; AIMIG-008): only what is still empty now, tags added, an
   * allergy or dietary line appended to the notes. Returns the values before
   * and after of exactly the fields it changed, or null when nothing was empty
   * any more; a profile no longer live is refused (GUEST_NOT_LIVE).
   */
  async fillImported(
    trx: Transaction<DB>,
    organisationId: string,
    id: string,
    fields: ImportedGuestFields & { dietaryLine: string | null },
    actor: AuditActor,
    importJobId: string,
  ): Promise<{ before: Record<string, unknown>; after: Record<string, unknown>; version: number } | null> {
    const current = await findGuest(trx, organisationId, id, { forUpdate: true });
    if (!current) throw ApiError.notFound();
    requireLive(current);
    const wanted = await this.columns(trx, organisationId, { ...fields, name: fields.name ?? '' });
    const set: Partial<
      Record<
        | 'email'
        | 'phone'
        | 'language'
        | 'notes'
        | 'tags'
        | (typeof NAME_PARTS)[number][1]
        | 'country'
        | 'birth_month'
        | 'birth_day'
        | 'invoice_details',
        unknown
      >
    > = {};
    if (wanted.email && !current.email) set.email = wanted.email;
    if (wanted.phone && !current.phone) set.phone = wanted.phone;
    if (wanted.language && !current.language) set.language = wanted.language;
    // DR-189: salutation and name parts only where the profile has none.
    for (const [, column] of NAME_PARTS) {
      if (wanted[column] && !current[column]) set[column] = wanted[column];
    }
    // DR-189 (part 2): country, birthday (both parts) and invoice details only where the profile has none.
    if (wanted.country && !current.country) set.country = wanted.country;
    if (wanted.birth_month && wanted.birth_day && current.birth_month === null) {
      set.birth_month = wanted.birth_month;
      set.birth_day = wanted.birth_day;
    }
    if (fields.invoiceDetails && current.invoice_details === null) {
      set.invoice_details = JSON.stringify(fields.invoiceDetails);
    }
    let notes = current.notes;
    if (wanted.notes && !notes) notes = wanted.notes;
    if (fields.dietaryLine && !(notes ?? '').includes(fields.dietaryLine)) {
      notes = notes ? `${notes}\n${fields.dietaryLine}` : fields.dietaryLine;
    }
    if (notes !== current.notes) set.notes = notes;
    // DR-189 (review 2026-12-19): the profile's tags first, then the file's, up to the limit (guest_tags_check);
    // the dry run marks the rest not_filled.
    const tags = [...new Set([...current.tags, ...wanted.tags])].slice(0, GUEST_TAG_LIMIT);
    if (tags.length !== current.tags.length) set.tags = tags;
    const keys = Object.keys(set) as (keyof typeof set)[];
    if (keys.length === 0) return null;
    let row: GuestRecord;
    try {
      row = await trx
        .updateTable('guest')
        .set((eb) => ({ ...(set as Record<string, never>), version: eb('version', '+', 1) }))
        .where('organisation_id', '=', organisationId)
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirstOrThrow();
    } catch (error) {
      mapDatabaseError(error);
    }
    await this.audit.tenant(
      trx,
      {
        organisationId,
        ...actor,
        action: 'guest.updated',
        entityType: 'guest',
        entityId: id,
        after: { fields: keys, origin: 'import', importJobId },
      },
      this.clock.now(),
    );
    const before = Object.fromEntries(keys.map((key) => [key, current[key]]));
    return { before, after: set, version: row.version };
  }

  /**
   * The rollback of fields an import filled (ADR 0006): only while the
   * profile is exactly as the import left it (`version`); otherwise skipped.
   */
  async revertImportedFill(
    trx: Transaction<DB>,
    organisationId: string,
    id: string,
    version: number,
    before: Record<string, unknown>,
    actor: AuditActor,
    importJobId: string,
  ): Promise<'reverted' | 'skipped'> {
    const current = await findGuest(trx, organisationId, id, { forUpdate: true });
    if (!current || current.version !== version || statusOf(current) !== 'live') return 'skipped';
    const keys = Object.keys(before).filter((key) => IMPORT_FILLABLE.has(key));
    await trx
      .updateTable('guest')
      .set((eb) => ({
        ...(Object.fromEntries(keys.map((key) => [key, before[key]])) as Record<string, never>),
        version: eb('version', '+', 1),
      }))
      .where('organisation_id', '=', organisationId)
      .where('id', '=', id)
      .execute();
    await this.audit.tenant(
      trx,
      {
        organisationId,
        ...actor,
        action: 'guest.updated',
        entityType: 'guest',
        entityId: id,
        after: { fields: keys, origin: 'import_rollback', importJobId },
      },
      this.clock.now(),
    );
    return 'reverted';
  }

  /**
   * The rollback of a profile an import created (ADR 0006; DR-103 d): it is
   * archived — hidden from search, lists and matching, still readable from
   * its own reservations — only while it is as the import left it and no
   * reservation other than this import's cancelled ones points at it; otherwise skipped.
   */
  async archiveImported(
    trx: Transaction<DB>,
    organisationId: string,
    id: string,
    version: number,
    importJobId: string,
    actor: AuditActor,
  ): Promise<'reverted' | 'skipped'> {
    const current = await findGuest(trx, organisationId, id, { forUpdate: true });
    if (!current || current.version !== version || statusOf(current) !== 'live') return 'skipped';
    const other = await trx
      .selectFrom('reservation')
      .select('id')
      .where('organisation_id', '=', organisationId)
      .where('guest_id', '=', id)
      // Still in use: a reservation that is not this import's, or one of its own still active (a person changed it).
      .where((eb) =>
        eb.or([
          eb('booking_status', '!=', 'cancelled'),
          eb.not(
            eb(
              'id',
              'in',
              eb
                .selectFrom('provenance')
                .select('entity_id')
                .where('import_job_id', '=', importJobId)
                .where('entity_type', '=', 'reservation'),
            ),
          ),
        ]),
      )
      .limit(1)
      .executeTakeFirst();
    if (other) return 'skipped';
    const now = this.clock.now();
    await trx
      .updateTable('guest')
      .set((eb) => ({ archived_at: now, version: eb('version', '+', 1) }))
      .where('organisation_id', '=', organisationId)
      .where('id', '=', id)
      .execute();
    await this.audit.tenant(
      trx,
      {
        organisationId,
        ...actor,
        action: 'guest.archived',
        entityType: 'guest',
        entityId: id,
        after: { origin: 'import_rollback', importJobId },
      },
      now,
    );
    return 'reverted';
  }

  /**
   * *Save to guest profile* (block B31; FEAT-006 P4; DR-93): the seven invoice
   * fields on the guest — one copy for the whole organisation — or null to
   * remove them. Version-checked; audited as `guest.invoice_details_changed`
   * with field names only, never the values.
   */
  saveInvoiceDetails(ctx: RequestContext, id: string, body: GuestInvoiceDetailsRequest): Promise<Guest> {
    const scope = orgScope(ctx);
    return this.inScope(scope, async (trx) => {
      const before = await findGuest(trx, scope.organisationId, id, { forUpdate: true });
      if (!before) throw ApiError.notFound();
      requireLive(before);
      if (before.version !== body.version) throw stale();
      const details = normaliseInvoiceDetails(body.invoiceDetails);
      const fields = changedInvoiceFields(invoiceDetailsOf(before.invoice_details), details);
      if (fields.length === 0) return this.present(trx, before, ctx);
      const row = await trx
        .updateTable('guest')
        .set((eb) => ({
          invoice_details: details === null ? null : JSON.stringify(details),
          version: eb('version', '+', 1),
        }))
        .where(this.organisationFilter('guest', scope))
        .where('id', '=', id)
        .where('version', '=', body.version)
        .returningAll()
        .executeTakeFirstOrThrow();
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          actorType: 'staff',
          actorId: ctx.userId,
          action: 'guest.invoice_details_changed',
          entityType: 'guest',
          entityId: id,
          after: { fields, saved: details !== null },
        },
        this.clock.now(),
      );
      return this.present(trx, row, ctx);
    });
  }

  /** Consent and opt-out are new events, never changes (acceptance 5). */
  recordConsent(ctx: RequestContext, id: string, body: RecordConsentRequest): Promise<Guest> {
    const scope = orgScope(ctx);
    return this.inScope(scope, async (trx) => {
      const row = await findGuest(trx, scope.organisationId, id, { forUpdate: true });
      if (!row) throw ApiError.notFound();
      requireLive(row);
      // DR-194 (j), Codex review of 9ce42f96, point 2: a yes is for the profile's contact at this moment; without
      // the contact of its kind there is nothing to say yes for.
      if (body.granted && !consentKindHasContact(body.kind, row)) {
        throw ApiError.validation([{ field: 'kind', code: 'no_contact' }]);
      }
      const now = this.clock.now();
      const source = body.source ?? 'staff';
      await trx
        .insertInto('consent_event')
        .values({
          organisation_id: scope.organisationId,
          guest_id: id,
          kind: body.kind,
          granted: body.granted,
          source,
          recorded_by: ctx.userId,
          occurred_at: now,
          ...profileConsentKeys(scope.organisationId, id),
        })
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          actorType: 'staff',
          actorId: ctx.userId,
          action: body.granted ? 'guest.consent_granted' : 'guest.consent_withdrawn',
          entityType: 'guest',
          entityId: id,
          after: { kind: body.kind, granted: body.granted, source },
        },
        now,
      );
      return this.present(trx, row, ctx);
    });
  }

  /**
   * A data-subject export (product owner 2026-11-13, DR-52): one guest as
   * JSON, with the profiles merged into it and the full consent history.
   * Audited with the reason; the audit holds ids only.
   */
  export(ctx: RequestContext, id: string, reason: string): Promise<GuestExport> {
    const scope = orgScope(ctx);
    return this.inScope(scope, async (trx) => {
      const row = await findGuest(trx, scope.organisationId, id);
      if (!row) throw ApiError.notFound();
      const family = await mergedFamily(trx, scope.organisationId, id);
      const others = family.filter((member) => member !== id);
      const merged: Guest[] = [];
      for (const memberId of others) {
        const member = await findGuest(trx, scope.organisationId, memberId);
        if (member) merged.push(await toGuest(trx, member, { reach: ctx.reach, phoneShared: false }));
      }
      const history = await trx
        .selectFrom('consent_event')
        .select(['guest_id', 'kind', 'granted', 'source', 'occurred_at'])
        .where('organisation_id', '=', scope.organisationId)
        .where('guest_id', 'in', family)
        .orderBy('occurred_at')
        .orderBy('id')
        .execute();
      const now = this.clock.now();
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          actorType: 'staff',
          actorId: ctx.userId,
          action: 'guest.exported',
          entityType: 'guest',
          entityId: id,
          after: { profiles: family.length, consentEvents: history.length },
          reason,
        },
        now,
      );
      return {
        exportedAt: now.toISOString(),
        guest: await this.present(trx, row, ctx),
        mergedProfiles: merged,
        consentHistory: history.map((event) => ({
          guestId: event.guest_id,
          kind: event.kind as ConsentHistoryKind,
          granted: event.granted,
          source: event.source as ConsentHistorySource,
          occurredAt: new Date(event.occurred_at).toISOString(),
        })),
      };
    });
  }

  /** The contract shape, with the shared-phone flag of the live profile. */
  async present(trx: Transaction<DB>, row: GuestRecord, ctx: RequestContext): Promise<Guest> {
    const phoneShared = statusOf(row) === 'live' && (await this.matcher.isShared(trx, row.organisation_id, row.phone));
    return toGuest(trx, row, { reach: ctx.reach, phoneShared });
  }

  private async columns(trx: Transaction<DB>, organisationId: string, body: CreateGuestRequest): Promise<GuestColumns> {
    let phone: string | null = null;
    if (body.phone) {
      const organisation = await trx
        .selectFrom('organisation')
        .select('country')
        .where('id', '=', organisationId)
        .executeTakeFirstOrThrow();
      const result = normalisePhone(body.phone, organisation.country);
      if (!result.ok) throw ApiError.validation([{ field: 'phone', code: 'invalid_phone' }]);
      phone = result.e164;
    }
    const columns: GuestColumns = {
      name: body.name,
      email: body.email ? body.email.trim() : null,
      phone,
      language: body.language ?? null,
      tags: [...new Set(body.tags ?? [])],
      notes: body.notes ? body.notes : null,
      blocked: body.blocked ?? false,
    };
    // DR-189: a name part left out stays out (an update keeps it); null or empty clears it.
    for (const [field, column] of NAME_PARTS) {
      const value = body[field];
      if (value !== undefined) columns[column] = value ? value : null;
    }
    // DR-189 (part 2): the same for the country and the birthday.
    if (body.country !== undefined) columns.country = body.country ?? null;
    if (body.birthday !== undefined) {
      columns.birth_month = body.birthday?.month ?? null;
      columns.birth_day = body.birthday?.day ?? null;
    }
    return columns;
  }

  private async sharedPhones(trx: Transaction<DB>, organisationId: string, rows: GuestRecord[]): Promise<Set<string>> {
    const phones = [...new Set(rows.map((row) => row.phone).filter((phone): phone is string => phone !== null))];
    if (phones.length === 0) return new Set();
    const counts = await trx
      .selectFrom('guest')
      .select(['phone', sql<number>`count(*)::int`.as('n')])
      .where('organisation_id', '=', organisationId)
      .where('merged_into_id', 'is', null)
      .where('anonymised_at', 'is', null)
      .where('archived_at', 'is', null)
      .where('phone', 'in', phones)
      .groupBy('phone')
      .execute();
    return new Set(counts.filter((row) => row.n > this.matcher.threshold).map((row) => row.phone as string));
  }
}

export function orgScope(ctx: RequestContext): { organisationId: string } {
  // Guests are organisation-wide: never a location context on these tables.
  return { organisationId: ctx.scope.organisationId };
}

export function requireLive(row: GuestRecord): void {
  if (statusOf(row) !== 'live') {
    throw ApiError.conflict('GUEST_NOT_LIVE', 'This guest profile was merged, anonymised or archived.');
  }
}

export function stale(): ApiError {
  return ApiError.conflict('STALE_VERSION', 'The guest was changed by someone else; reload and try again.');
}

function filled(columns: GuestColumns): string[] {
  return EDITABLE.filter((key) => {
    const value = columns[key];
    return Array.isArray(value) ? value.length > 0 : value !== null && value !== undefined && value !== false;
  });
}

function changed(before: GuestRecord, after: GuestRecord): string[] {
  return EDITABLE.filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
}

function likeEscape(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function encodeCursor(name: string, id: string): string {
  return Buffer.from(JSON.stringify([name, id])).toString('base64url');
}

function decodeCursor(cursor: string): { name: string; id: string } {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === 'string' &&
      typeof value[1] === 'string' &&
      /^[0-9a-f-]{36}$/.test(value[1])
    ) {
      return { name: value[0], id: value[1] };
    }
  } catch {
    // fall through
  }
  throw ApiError.validation([{ field: 'cursor', code: 'invalid_cursor' }]);
}

/** A date column read back as a Date: its calendar date (stored dates carry no zone). */
function dateOnly(value: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

/** DR-187: the consent kinds an import records (recordImportedConsent) and a rollback withdraws. */
const IMPORTED_CONSENT_KINDS = ['marketing', 'marketing_sms', 'review_email', 'review_sms'] as const;
type ImportedConsentKind = (typeof IMPORTED_CONSENT_KINDS)[number];

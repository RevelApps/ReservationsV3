import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type ManageReview,
  REVIEW_TOPICS,
  type ReplyReviewRequest,
  type Review,
  type ReviewList,
  type ReviewTopic,
  type SubmitReviewRequest,
} from '@guestit/contracts';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter, GUEST_ACTOR } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';

interface Row {
  id: string;
  reservation_id: string;
  guest_id: string | null;
  guest_name: string | null;
  visit_date: string | Date;
  score: number;
  liked: string[];
  disliked: string[];
  body: string | null;
  reply: string | null;
  replied_at: Date | string | null;
  redacted_at: Date | string | null;
  created_at: Date | string;
  version: number;
}

const iso = (value: Date | string) => new Date(value).toISOString();
const day = (value: string | Date) => String(value).slice(0, 10);

/**
 * Guest reviews (FEAT-024 P10, prototype v48 `SCR.reviews`; register
 * DR-161 af). A guest reviews a finished visit once, through the review
 * request's link (the reservation's manage token); staff read them with
 * guest.read and reply with guest.modify (version-checked, audited). A
 * reply is stored with the review; nothing is sent to Google or any portal.
 */
@Injectable()
export class ReviewsService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
  ) {
    super(database);
  }

  list(scope: TenantContext): Promise<ReviewList> {
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      const items = (await this.rows(trx, scope).orderBy('v.created_at', 'desc').limit(500).execute()).map(toReview);
      const all = await trx
        .selectFrom('guest_review')
        .select(['score', 'liked', 'disliked'])
        .where('organisation_id', '=', scope.organisationId)
        .where('location_id', '=', locationOf(scope))
        .execute();
      const distribution = [1, 2, 3, 4, 5].map((n) => all.filter((r) => r.score === n).length);
      const average = all.length
        ? Math.round((all.reduce((sum, r) => sum + r.score, 0) / all.length) * 10) / 10
        : null;
      const topics = REVIEW_TOPICS.map((topic) => ({
        topic,
        liked: all.filter((r) => r.liked.includes(topic)).length,
        disliked: all.filter((r) => r.disliked.includes(topic)).length,
      }));
      return { items, summary: { count: all.length, average, distribution, topics } };
    });
  }

  reply(scope: TenantContext, id: string, body: ReplyReviewRequest, actor: AuditActor): Promise<Review> {
    return this.inScope(scope, async (trx) => {
      const before = await this.rows(trx, scope).where('v.id', '=', id).forUpdate('v').executeTakeFirst();
      if (!before) throw ApiError.notFound();
      if (before.version !== body.version) {
        throw ApiError.conflict('STALE_VERSION', 'The review was changed by someone else; reload and try again.');
      }
      if (before.redacted_at) {
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'validation',
          'REVIEW_REDACTED',
          'This review was removed with the guest’s data.',
          [{ field: 'reply', code: 'redacted' }],
        );
      }
      const now = this.clock.now();
      await trx
        .updateTable('guest_review')
        .set((eb) => ({
          reply: body.reply,
          replied_at: body.reply === null ? null : now,
          replied_by: body.reply === null ? null : actor.actorType === 'staff' ? actor.actorId : null,
          updated_at: now,
          version: eb('version', '+', 1),
        }))
        .where('id', '=', id)
        .where('location_id', '=', locationOf(scope))
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: locationOf(scope),
          ...actor,
          action: 'review.reply',
          entityType: 'guest_review',
          entityId: id,
          // The texts are personal data: the audit keeps only whether there is a reply.
          before: { replied: before.reply !== null },
          after: { replied: body.reply !== null },
        },
        now,
      );
      return toReview((await this.rows(trx, scope).where('v.id', '=', id).executeTakeFirstOrThrow()) as Row);
    });
  }

  /** The guest's review page: open once the visit is over (confirmed, done) and not yet reviewed. */
  guestView(scope: TenantContext & { reservationId: string }): Promise<ManageReview> {
    return this.inScope(scope, (trx) => this.view(trx, scope));
  }

  submit(scope: TenantContext & { reservationId: string }, body: SubmitReviewRequest): Promise<ManageReview> {
    return this.inScope(scope, async (trx) => {
      const current = await this.view(trx, scope);
      if (current.review) throw ApiError.conflict('REVIEW_EXISTS', 'This visit was already reviewed.');
      if (!current.allowed) {
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'validation',
          'REVIEW_NOT_ALLOWED',
          'A review can be left once the visit is over.',
          [{ field: 'score', code: 'not_allowed' }],
        );
      }
      const reservation = await trx
        .selectFrom('reservation')
        .select(['guest_id'])
        .where('id', '=', scope.reservationId)
        .where('location_id', '=', locationOf(scope))
        .executeTakeFirstOrThrow();
      const now = this.clock.now();
      const inserted = await trx
        .insertInto('guest_review')
        .values({
          organisation_id: scope.organisationId,
          location_id: locationOf(scope),
          reservation_id: scope.reservationId,
          guest_id: reservation.guest_id,
          score: body.score,
          liked: body.liked,
          disliked: body.disliked,
          body: body.body ? body.body : null,
          created_at: now,
          updated_at: now,
        })
        .onConflict((oc) => oc.column('reservation_id').doNothing())
        .returning('id')
        .executeTakeFirst();
      if (!inserted) throw ApiError.conflict('REVIEW_EXISTS', 'This visit was already reviewed.');
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: locationOf(scope),
          ...GUEST_ACTOR,
          action: 'review.create',
          entityType: 'guest_review',
          entityId: inserted.id,
          after: { reservationId: scope.reservationId, score: body.score },
        },
        now,
      );
      return this.view(trx, scope);
    });
  }

  private async view(trx: Transaction<DB>, scope: TenantContext & { reservationId: string }): Promise<ManageReview> {
    const row = await trx
      .selectFrom('reservation as r')
      .innerJoin('location as l', 'l.id', 'r.location_id')
      .leftJoin('location_reservation_settings as s', 's.location_id', 'r.location_id')
      .leftJoin('guest_review as v', 'v.reservation_id', 'r.id')
      .select([
        'l.name as restaurant',
        sql<string>`to_char(r.business_date, 'YYYY-MM-DD')`.as('business_date'),
        'r.booking_status',
        'r.visit_status',
        's.review_link',
        'v.score',
        'v.liked',
        'v.disliked',
        'v.body',
        'v.reply',
      ])
      .where('r.id', '=', scope.reservationId)
      .where('r.location_id', '=', locationOf(scope))
      .where('r.organisation_id', '=', scope.organisationId)
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
    const review =
      row.score === null || row.score === undefined
        ? null
        : {
            score: row.score,
            liked: (row.liked ?? []) as ReviewTopic[],
            disliked: (row.disliked ?? []) as ReviewTopic[],
            body: row.body ?? null,
            reply: row.reply ?? null,
          };
    return {
      restaurant: row.restaurant,
      visitDate: day(row.business_date as string | Date),
      allowed: review === null && row.booking_status === 'confirmed' && row.visit_status === 'done',
      review,
      reviewLink: row.review_link ?? null,
    };
  }

  private rows(trx: Transaction<DB>, scope: TenantContext) {
    return trx
      .selectFrom('guest_review as v')
      .innerJoin('reservation as r', 'r.id', 'v.reservation_id')
      .leftJoin('guest as g', 'g.id', 'v.guest_id')
      .select([
        'v.id',
        'v.reservation_id',
        'v.guest_id',
        sql<string | null>`coalesce(r.guest_name, g.name)`.as('guest_name'),
        sql<string>`to_char(r.business_date, 'YYYY-MM-DD')`.as('visit_date'),
        'v.score',
        'v.liked',
        'v.disliked',
        'v.body',
        'v.reply',
        'v.replied_at',
        'v.redacted_at',
        'v.created_at',
        'v.version',
      ])
      .where('v.organisation_id', '=', scope.organisationId)
      .where('v.location_id', '=', locationOf(scope));
  }
}

function toReview(row: Row): Review {
  return {
    id: row.id,
    reservationId: row.reservation_id,
    guestId: row.guest_id,
    guestName: row.guest_name,
    visitDate: day(row.visit_date),
    score: row.score,
    liked: row.liked as ReviewTopic[],
    disliked: row.disliked as ReviewTopic[],
    body: row.body,
    reply: row.reply,
    repliedAt: row.replied_at ? iso(row.replied_at) : null,
    redacted: row.redacted_at !== null,
    createdAt: iso(row.created_at),
    version: row.version,
  };
}

async function ownLocation(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
  const location = await trx
    .selectFrom('location')
    .select('id')
    .where('organisation_id', '=', scope.organisationId)
    .where('id', '=', locationOf(scope))
    .executeTakeFirst();
  if (!location) throw ApiError.notFound();
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('reviews need a location scope');
  return scope.locationId;
}

import { createHash } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  ATTACHMENT_LIMITS,
  ATTACHMENT_LINK_SECONDS,
  type Attachment,
  type AttachmentLink,
  type AttachmentList,
  type AttachmentType,
  type AttachmentUploadResult,
} from '@guestit/contracts';
import { attachmentKey, JobQueue, type ObjectStore, toLocal } from '@guestit/backend';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { AuditWriter } from '../audit/audit-writer';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { AttachmentLinks } from './attachment-links';
import { fileNameFor, prepareContent } from './content-rules';

export const OBJECT_STORE = Symbol('OBJECT_STORE');

/**
 * Reservation attachments (block B30; FEAT-005; decisions B13, T12; DR-91).
 * Upload: the bytes are checked (type by content, metadata stripped), the
 * limits are checked under a per-location lock, the object goes to the
 * quarantine area and the row and its scan job are written in one
 * transaction. Download: only a clean, undeleted file, through a short-lived
 * link issued to the signed-in user. Delete: soft. Every action is audited;
 * out of scope is 404.
 */
@Injectable()
export class AttachmentsService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(JobQueue) private readonly jobs: JobQueue | null,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore | null,
    @Inject(AttachmentLinks) private readonly links: AttachmentLinks | null,
  ) {
    super(database);
  }

  async list(scope: TenantContext, reservationId: string): Promise<AttachmentList> {
    const locationId = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await this.reservation(trx, scope, reservationId);
      const rows = await this.rows(trx, scope).where('a.reservation_id', '=', reservationId).execute();
      return {
        items: rows.map(toAttachment),
        limits: { ...ATTACHMENT_LIMITS },
        locationBytes: await this.locationBytes(trx, locationId),
      };
    });
  }

  async upload(
    scope: TenantContext,
    reservationId: string,
    body: Buffer,
    filename: string | undefined,
    userId: string,
  ): Promise<{ status: HttpStatus; result: AttachmentUploadResult }> {
    const locationId = locationOf(scope);
    const store = this.storeOrOff();
    if (body.length === 0) throw problem(HttpStatus.UNPROCESSABLE_ENTITY, 'ATTACHMENT_EMPTY', 'The file is empty.');
    if (body.length > ATTACHMENT_LIMITS.fileBytes) throw tooLarge();
    const content = prepareContent(body);
    if (!content.ok) {
      throw content.problem === 'type'
        ? problem(
            HttpStatus.UNSUPPORTED_MEDIA_TYPE,
            'ATTACHMENT_TYPE',
            'Only JPEG, PNG and WebP images and PDF documents can be attached.',
          )
        : problem(HttpStatus.UNPROCESSABLE_ENTITY, 'ATTACHMENT_MALFORMED', 'The file is damaged or incomplete.');
    }
    const bytes = content.bytes;
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const now = this.clock.now();

    // Check the limits and claim the id under the location's lock; the object is written before the row.
    const claim = await this.inScope(scope, async (trx) => {
      const reservation = await this.reservation(trx, scope, reservationId);
      await lockLocation(trx, locationId);
      const existing = await this.rows(trx, scope)
        .where('a.reservation_id', '=', reservationId)
        .where('a.sha256', '=', sha256)
        .executeTakeFirst();
      if (existing) return { duplicate: toAttachment(existing) };
      await this.checkLimits(trx, locationId, reservationId, bytes.length);
      const { rows } = await sql<{ id: string }>`SELECT app_uuid_v7() AS id`.execute(trx);
      return { id: rows[0]!.id, timezone: reservation.timezone };
    });
    if ('duplicate' in claim)
      return { status: HttpStatus.OK, result: { attachment: claim.duplicate!, duplicate: true } };

    const key = attachmentKey({
      organisationId: scope.organisationId,
      locationId,
      reservationId,
      attachmentId: claim.id,
    });
    await store.put('quarantine', key, bytes, content.type);
    const name = fileNameFor(filename, content.type, toLocal(now, claim.timezone));

    const attachment = await this.record(scope, store, key, async (trx) => {
      await lockLocation(trx, locationId);
      // Checked again under the lock: another upload may have finished in between.
      const existing = await this.rows(trx, scope)
        .where('a.reservation_id', '=', reservationId)
        .where('a.sha256', '=', sha256)
        .executeTakeFirst();
      if (existing) return { duplicate: toAttachment(existing) };
      await this.checkLimits(trx, locationId, reservationId, bytes.length);
      await trx
        .insertInto('reservation_attachment')
        .values({
          id: claim.id,
          organisation_id: scope.organisationId,
          location_id: locationId,
          reservation_id: reservationId,
          filename: name,
          content_type: content.type,
          size_bytes: bytes.length,
          sha256,
          storage_key: key,
          scan_status: 'quarantined',
          uploaded_by: userId,
          created_at: now,
        })
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId,
          actorType: 'staff',
          actorId: userId,
          action: 'attachment.uploaded',
          entityType: 'attachment',
          entityId: claim.id,
          after: { reservationId, filename: name, contentType: content.type, sizeBytes: bytes.length, sha256 },
        },
        now,
      );
      if (!this.jobs) throw new Error('the job queue is not configured');
      await this.jobs.enqueue(trx, 'attachmentScan', {
        scope: { organisationId: scope.organisationId, locationId },
        payload: { attachmentId: claim.id },
        singletonKey: claim.id,
      });
      const row = await this.rows(trx, scope).where('a.id', '=', claim.id).executeTakeFirstOrThrow();
      return { created: toAttachment(row) };
    });
    if ('duplicate' in attachment) {
      // The same file arrived twice at once: keep one; this object was never referenced.
      await store.remove('quarantine', key);
      return { status: HttpStatus.OK, result: { attachment: attachment.duplicate!, duplicate: true } };
    }
    return { status: HttpStatus.CREATED, result: { attachment: attachment.created, duplicate: false } };
  }

  /** Runs the row's transaction; when it fails, the object just written is removed again (never left without a row). */
  private async record<T>(
    scope: TenantContext,
    store: ObjectStore,
    key: string,
    work: (trx: Transaction<DB>) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.inScope(scope, work);
    } catch (error) {
      await store.remove('quarantine', key).catch(() => undefined);
      throw error;
    }
  }

  /** A short-lived link for a clean file (reservation.read); issuing it is audited as a view. */
  async link(scope: TenantContext, attachmentId: string, userId: string, basePath: string): Promise<AttachmentLink> {
    const links = this.linksOrOff();
    const now = this.clock.now();
    return this.inScope(scope, async (trx) => {
      const row = await this.rows(trx, scope).where('a.id', '=', attachmentId).executeTakeFirst();
      if (!row) throw ApiError.notFound();
      if (row.scan_status !== 'clean') throw notReady(row.scan_status);
      const expiresAt = Math.floor(now.getTime() / 1000) + ATTACHMENT_LINK_SECONDS;
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: row.location_id,
          actorType: 'staff',
          actorId: userId,
          action: 'attachment.viewed',
          entityType: 'attachment',
          entityId: row.id,
          after: { reservationId: row.reservation_id },
        },
        now,
      );
      const token = links.sign({ attachmentId: row.id, userId, expiresAt });
      return {
        url: `${basePath}/attachments/${row.id}/content?token=${encodeURIComponent(token)}`,
        expiresAt: new Date(expiresAt * 1000).toISOString(),
      };
    });
  }

  /** The bytes of a clean file for the user the link was issued to (reservation.read, checked by the route). */
  async content(
    scope: TenantContext,
    attachmentId: string,
    token: string,
    userId: string,
  ): Promise<{ bytes: Buffer; contentType: AttachmentType; filename: string }> {
    const links = this.linksOrOff();
    const store = this.storeOrOff();
    const now = this.clock.now();
    // An invalid or expired link answers like an unknown file: nothing about the file leaks.
    if (!links.verify(token, attachmentId, userId, Math.floor(now.getTime() / 1000))) throw ApiError.notFound();
    const row = await this.inScope(scope, (trx) =>
      this.rows(trx, scope).where('a.id', '=', attachmentId).executeTakeFirst(),
    );
    if (!row) throw ApiError.notFound();
    if (row.scan_status !== 'clean') throw notReady(row.scan_status);
    const bytes = await store.get('clean', row.storage_key);
    if (!bytes) throw ApiError.notFound();
    return { bytes, contentType: row.content_type as AttachmentType, filename: row.filename };
  }

  /** Soft delete (reservation.modify): hidden and never downloadable from now on; the object is purged later (DR-91 d). */
  async remove(scope: TenantContext, attachmentId: string, userId: string): Promise<void> {
    const now = this.clock.now();
    await this.inScope(scope, async (trx) => {
      const row = await this.rows(trx, scope).where('a.id', '=', attachmentId).executeTakeFirst();
      if (!row) throw ApiError.notFound();
      await trx
        .updateTable('reservation_attachment')
        .set({ deleted_at: now, deleted_by: userId })
        .where('id', '=', attachmentId)
        .where('deleted_at', 'is', null)
        .execute();
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: row.location_id,
          actorType: 'staff',
          actorId: userId,
          action: 'attachment.deleted',
          entityType: 'attachment',
          entityId: row.id,
          before: { reservationId: row.reservation_id, filename: row.filename, scanStatus: row.scan_status },
        },
        now,
      );
    });
  }

  // ---- helpers ----

  private rows(trx: Transaction<DB>, scope: TenantContext) {
    return trx
      .selectFrom('reservation_attachment as a')
      .leftJoin('user_ as u', 'u.id', 'a.uploaded_by')
      .select([
        'a.id',
        'a.location_id',
        'a.reservation_id',
        'a.filename',
        'a.content_type',
        'a.size_bytes',
        'a.sha256',
        'a.storage_key',
        'a.scan_status',
        'a.uploaded_by',
        'a.created_at',
        'u.name as uploader_name',
      ])
      .where('a.organisation_id', '=', scope.organisationId)
      .where('a.location_id', '=', locationOf(scope))
      .where('a.deleted_at', 'is', null)
      .where('a.purged_at', 'is', null)
      .orderBy('a.created_at')
      .orderBy('a.id');
  }

  private async reservation(trx: Transaction<DB>, scope: TenantContext, reservationId: string) {
    const row = await trx
      .selectFrom('reservation as r')
      .innerJoin('location as l', 'l.id', 'r.location_id')
      .select(['r.id', 'l.timezone'])
      .where('r.organisation_id', '=', scope.organisationId)
      .where('r.location_id', '=', locationOf(scope))
      .where('r.id', '=', reservationId)
      .executeTakeFirst();
    if (!row) throw ApiError.notFound();
    return row;
  }

  private async locationBytes(trx: Transaction<DB>, locationId: string): Promise<number> {
    const row = await trx
      .selectFrom('reservation_attachment')
      .select(sql<string>`coalesce(sum(size_bytes), 0)`.as('bytes'))
      .where('location_id', '=', locationId)
      .where('deleted_at', 'is', null)
      .where('purged_at', 'is', null)
      .executeTakeFirstOrThrow();
    return Number(row.bytes);
  }

  private async checkLimits(trx: Transaction<DB>, locationId: string, reservationId: string, size: number) {
    const count = await trx
      .selectFrom('reservation_attachment')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('reservation_id', '=', reservationId)
      .where('location_id', '=', locationId)
      .where('deleted_at', 'is', null)
      .where('purged_at', 'is', null)
      .executeTakeFirstOrThrow();
    if (Number(count.n) >= ATTACHMENT_LIMITS.perReservation) {
      throw problem(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'ATTACHMENT_LIMIT_RESERVATION',
        `A reservation can have at most ${ATTACHMENT_LIMITS.perReservation} files.`,
      );
    }
    if ((await this.locationBytes(trx, locationId)) + size > ATTACHMENT_LIMITS.locationBytes) {
      throw problem(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'ATTACHMENT_LIMIT_LOCATION',
        'This location has used its 2 GB for attachments. Delete files to make room.',
      );
    }
  }

  private storeOrOff(): ObjectStore {
    if (!this.store) throw unavailable();
    return this.store;
  }

  private linksOrOff(): AttachmentLinks {
    if (!this.links) throw unavailable();
    return this.links;
  }
}

type Row = {
  id: string;
  reservation_id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  scan_status: string;
  uploaded_by: string | null;
  uploader_name: string | null;
  created_at: Date | string;
};

function toAttachment(row: Row): Attachment {
  return {
    id: row.id,
    reservationId: row.reservation_id,
    filename: row.filename,
    contentType: row.content_type as AttachmentType,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    scanStatus: row.scan_status as Attachment['scanStatus'],
    uploadedBy: row.uploaded_by && row.uploader_name ? { id: row.uploaded_by, name: row.uploader_name } : null,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/** Uploads of one location are serialised, so two at once cannot both slip under a limit. */
async function lockLocation(trx: Transaction<DB>, locationId: string): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`attachments:${locationId}`}))`.execute(trx);
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('attachments need a location scope');
  return scope.locationId;
}

function problem(status: HttpStatus, code: string, message: string): ApiError {
  return new ApiError(status, 'validation', code, message, [{ field: 'file', code }]);
}

export function tooLarge(): ApiError {
  return problem(
    HttpStatus.PAYLOAD_TOO_LARGE,
    'ATTACHMENT_TOO_LARGE',
    `A file can be at most ${ATTACHMENT_LIMITS.fileBytes / (1024 * 1024)} MB.`,
  );
}

function notReady(status: string): ApiError {
  return status === 'quarantined'
    ? ApiError.conflict('ATTACHMENT_SCANNING', 'The file is still being checked for viruses.')
    : ApiError.conflict('ATTACHMENT_BLOCKED', 'The file did not pass the virus check and cannot be opened.');
}

function unavailable(): ApiError {
  return new ApiError(
    HttpStatus.SERVICE_UNAVAILABLE,
    'server',
    'ATTACHMENTS_UNAVAILABLE',
    'Attachments are not available at the moment.',
  );
}

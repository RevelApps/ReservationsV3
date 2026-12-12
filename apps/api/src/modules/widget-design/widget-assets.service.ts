import { createHash } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  designAssetIds,
  WIDGET_ASSET_LIMITS,
  type WidgetAsset,
  type WidgetAssetList,
  type WidgetAssetUploadResult,
} from '@guestit/contracts';
import { JobQueue, type ObjectStore, widgetAssetKey } from '@guestit/backend';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { AuditWriter } from '../audit/audit-writer';
import { OBJECT_STORE, tooLarge } from '../files/attachments.service';
import { prepareContent } from '../files/content-rules';
import { ScopedRepository } from '../tenancy/scoped-repository';
import { parseDesign } from './widget-design-records';

type ImageType = WidgetAsset['contentType'];
const IMAGE_TYPES = new Set<string>(WIDGET_ASSET_LIMITS.types);

interface Row {
  id: string;
  content_type: string;
  size_bytes: number;
  storage_key: string;
  scan_status: string;
  created_at: Date | string;
}

/**
 * The widget's images (FEAT-021 part (b); register DR-146, DR-158): logo,
 * top photo and package photos. An upload follows the attachment rules of
 * block B30 — JPEG, PNG or WebP by content, metadata stripped, at most
 * 10 MB, quarantined and scanned by the worker (`widget_asset.scan`). The
 * editor's preview shows a clean image to staff with settings.modify; guests
 * get a clean image only while the published design uses it (the one
 * exception to ADR 0018). Images are never deleted by the application:
 * removing one from the design simply stops using it.
 */
@Injectable()
export class WidgetAssetsService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(JobQueue) private readonly jobs: JobQueue | null,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore | null,
  ) {
    super(database);
  }

  list(scope: TenantContext): Promise<WidgetAssetList> {
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      const rows = await this.rows(trx, scope).orderBy('created_at', 'desc').orderBy('id', 'desc').execute();
      return { items: rows.map(toAsset) };
    });
  }

  async upload(
    scope: TenantContext,
    body: Buffer,
    userId: string,
  ): Promise<{ status: HttpStatus; result: WidgetAssetUploadResult }> {
    const locationId = locationOf(scope);
    if (!this.store) throw unavailable();
    const store = this.store;
    if (body.length === 0) throw problem(HttpStatus.UNPROCESSABLE_ENTITY, 'ATTACHMENT_EMPTY', 'The file is empty.');
    if (body.length > WIDGET_ASSET_LIMITS.fileBytes) throw tooLarge();
    const content = prepareContent(body);
    if (!content.ok && content.problem === 'malformed') {
      throw problem(HttpStatus.UNPROCESSABLE_ENTITY, 'ATTACHMENT_MALFORMED', 'The file is damaged or incomplete.');
    }
    if (!content.ok || !IMAGE_TYPES.has(content.type)) {
      throw problem(HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'WIDGET_IMAGE_TYPE', 'Only JPEG, PNG and WebP images.');
    }
    const bytes = content.bytes;
    const type = content.type as ImageType;
    const sha256 = createHash('sha256').update(bytes).digest('hex');

    const claim = await this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      await lock(trx, locationId);
      const existing = await this.rows(trx, scope).where('sha256', '=', sha256).executeTakeFirst();
      if (existing) return { duplicate: toAsset(existing) };
      await this.checkLimit(trx, scope);
      const { rows } = await sql<{ id: string }>`SELECT app_uuid_v7() AS id`.execute(trx);
      return { id: rows[0]!.id };
    });
    if ('duplicate' in claim) return { status: HttpStatus.OK, result: { asset: claim.duplicate!, duplicate: true } };

    const key = widgetAssetKey({ organisationId: scope.organisationId, locationId, assetId: claim.id });
    await store.put('quarantine', key, bytes, type);
    let outcome: { duplicate: WidgetAsset } | { created: WidgetAsset };
    try {
      outcome = await this.inScope(scope, async (trx) => {
        await lock(trx, locationId);
        const existing = await this.rows(trx, scope).where('sha256', '=', sha256).executeTakeFirst();
        if (existing) return { duplicate: toAsset(existing) };
        await this.checkLimit(trx, scope);
        const now = this.clock.now();
        await trx
          .insertInto('widget_asset')
          .values({
            id: claim.id,
            organisation_id: scope.organisationId,
            location_id: locationId,
            content_type: type,
            size_bytes: bytes.length,
            sha256,
            storage_key: key,
            scan_status: 'quarantined',
            created_at: now,
            created_by: userId,
          })
          .execute();
        await this.audit.tenant(
          trx,
          {
            organisationId: scope.organisationId,
            locationId,
            actorType: 'staff',
            actorId: userId,
            action: 'widget.image_uploaded',
            entityType: 'widget_asset',
            entityId: claim.id,
            after: { contentType: type, sizeBytes: bytes.length, sha256 },
          },
          now,
        );
        if (!this.jobs) throw new Error('the job queue is not configured');
        await this.jobs.enqueue(trx, 'widgetAssetScan', {
          scope: { organisationId: scope.organisationId, locationId },
          payload: { assetId: claim.id },
          singletonKey: claim.id,
        });
        const row = await this.rows(trx, scope).where('id', '=', claim.id).executeTakeFirstOrThrow();
        return { created: toAsset(row) };
      });
    } catch (error) {
      await store.remove('quarantine', key).catch(() => undefined);
      throw error;
    }
    if ('duplicate' in outcome) {
      await store.remove('quarantine', key);
      return { status: HttpStatus.OK, result: { asset: outcome.duplicate, duplicate: true } };
    }
    return { status: HttpStatus.CREATED, result: { asset: outcome.created, duplicate: false } };
  }

  /**
   * A clean image for the editor's preview, published or not (checked by the
   * route: settings.modify for the widget editor, giftcard.manage for the
   * gift card product editor, DR-174 a).
   */
  async content(scope: TenantContext, assetId: string): Promise<{ bytes: Buffer; contentType: ImageType }> {
    const row = await this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      return this.rows(trx, scope).where('id', '=', assetId).executeTakeFirst();
    });
    if (!row) throw ApiError.notFound();
    if (row.scan_status !== 'clean') throw notReady(row.scan_status);
    return this.bytesOf(row);
  }

  /**
   * An image for guests (DR-146): clean, and used by the location's
   * published design; anything else answers as unknown.
   */
  async publicContent(scope: TenantContext, assetId: string): Promise<{ bytes: Buffer; contentType: ImageType }> {
    const row = await this.inScope(scope, async (trx) => {
      const found = await this.rows(trx, scope)
        .where('id', '=', assetId)
        .where('scan_status', '=', 'clean')
        .executeTakeFirst();
      if (!found) return undefined;
      const published = await trx
        .selectFrom('widget_design')
        .select('design')
        .where('location_id', '=', locationOf(scope))
        .where('organisation_id', '=', scope.organisationId)
        .where('status', '=', 'published')
        .executeTakeFirst();
      const design = published && parseDesign(published.design);
      return design && designAssetIds(design).includes(assetId) ? found : undefined;
    });
    if (!row) throw ApiError.notFound();
    return this.bytesOf(row);
  }

  /**
   * A clean image of this location for a gift card voucher (FEAT-025, DR-171 e):
   * the caller has checked that the voucher's product uses it. Not clean, or
   * not this location's: unknown (404).
   */
  async voucherContent(scope: TenantContext, assetId: string): Promise<{ bytes: Buffer; contentType: ImageType }> {
    const row = await this.inScope(scope, (trx) =>
      this.rows(trx, scope).where('id', '=', assetId).where('scan_status', '=', 'clean').executeTakeFirst(),
    );
    if (!row) throw ApiError.notFound();
    return this.bytesOf(row);
  }

  /** The ids among `ids` that are clean images of this location (what guests may see). */
  async cleanIds(trx: Transaction<DB>, scope: TenantContext, ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await this.rows(trx, scope).where('id', 'in', ids).where('scan_status', '=', 'clean').execute();
    return new Set(rows.map((row) => row.id));
  }

  /** A design may only use this location's images that were not refused by the scan (else 422). */
  async checkUsable(trx: Transaction<DB>, scope: TenantContext, ids: string[]): Promise<void> {
    if (!ids.length) return;
    const rows = await this.rows(trx, scope)
      .where('id', 'in', ids)
      .where('scan_status', 'in', ['quarantined', 'clean'])
      .execute();
    if (rows.length !== ids.length) {
      throw new ApiError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'validation',
        'WIDGET_IMAGE_UNKNOWN',
        'The design uses an image this location does not have, or one the virus check refused.',
        [{ field: 'design', code: 'WIDGET_IMAGE_UNKNOWN' }],
      );
    }
  }

  private async bytesOf(row: Row): Promise<{ bytes: Buffer; contentType: ImageType }> {
    if (!this.store) throw unavailable();
    const bytes = await this.store.get('clean', row.storage_key);
    if (!bytes) throw ApiError.notFound();
    return { bytes, contentType: row.content_type as ImageType };
  }

  private rows(trx: Transaction<DB>, scope: TenantContext) {
    return trx
      .selectFrom('widget_asset')
      .select(['id', 'content_type', 'size_bytes', 'storage_key', 'scan_status', 'created_at'])
      .where('organisation_id', '=', scope.organisationId)
      .where('location_id', '=', locationOf(scope));
  }

  private async checkLimit(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
    const row = await trx
      .selectFrom('widget_asset')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('organisation_id', '=', scope.organisationId)
      .where('location_id', '=', locationOf(scope))
      .executeTakeFirstOrThrow();
    if (Number(row.n) >= WIDGET_ASSET_LIMITS.perLocation) {
      throw problem(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'WIDGET_IMAGE_LIMIT',
        `A location can have at most ${WIDGET_ASSET_LIMITS.perLocation} widget images.`,
      );
    }
  }
}

function toAsset(row: Row): WidgetAsset {
  return {
    id: row.id,
    contentType: row.content_type as ImageType,
    sizeBytes: row.size_bytes,
    scanStatus: row.scan_status as WidgetAsset['scanStatus'],
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/** The second lock: a location of another organisation is unknown (404), whatever the path says. */
export async function ownLocation(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
  const location = await trx
    .selectFrom('location')
    .select('id')
    .where('organisation_id', '=', scope.organisationId)
    .where('id', '=', locationOf(scope))
    .executeTakeFirst();
  if (!location) throw ApiError.notFound();
}

async function lock(trx: Transaction<DB>, locationId: string): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`widget-assets:${locationId}`}))`.execute(trx);
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('widget images need a location scope');
  return scope.locationId;
}

function problem(status: HttpStatus, code: string, message: string): ApiError {
  return new ApiError(status, 'validation', code, message, [{ field: 'file', code }]);
}

function notReady(status: string): ApiError {
  return status === 'quarantined'
    ? ApiError.conflict('ATTACHMENT_SCANNING', 'The image is still being checked for viruses.')
    : ApiError.conflict('ATTACHMENT_BLOCKED', 'The image did not pass the virus check.');
}

function unavailable(): ApiError {
  return new ApiError(
    HttpStatus.SERVICE_UNAVAILABLE,
    'server',
    'ATTACHMENTS_UNAVAILABLE',
    'Image upload is not available at the moment.',
  );
}

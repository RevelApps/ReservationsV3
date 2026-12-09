import { createHash } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type CreateMenuRequest,
  MENU_LIMITS,
  type Menu,
  type MenuList,
  type MenuScanStatus,
  type PublicMenu,
  type UpdateMenuRequest,
} from '@guestit/contracts';
import { JobQueue, menuFileKey, type ObjectStore } from '@guestit/backend';
import { sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { Clock } from '../../common/clock';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { type AuditActor, AuditWriter } from '../audit/audit-writer';
import { OBJECT_STORE, tooLarge } from '../files/attachments.service';
import { prepareContent } from '../files/content-rules';
import { ScopedRepository } from '../tenancy/scoped-repository';

interface Row {
  id: string;
  name: string;
  description: string | null;
  position: number;
  published: boolean;
  file_name: string | null;
  size_bytes: number | null;
  storage_key: string | null;
  scan_status: string | null;
  file_uploaded_at: Date | string | null;
  updated_at: Date | string;
  version: number;
  views_month: number;
}

/**
 * The menu cards of a location (FEAT-024 P9, prototype v48 `SCR.menus`;
 * register DR-161 ab). A card has a title, an optional line, a place in the
 * list and at most one PDF. The PDF follows the attachment rules of block
 * B30: recognised by its content, at most 10 MB, quarantined and scanned by
 * the worker (`menu.scan`) before anyone sees it. Only a card with a clean
 * file can be published (also a database check); guests get the file of a
 * published card only, and each open counts for the month. Removing a card
 * hides it for good; its row and file stay (nothing is deleted).
 */
@Injectable()
export class MenusService extends ScopedRepository {
  constructor(
    @Inject(DATABASE) database: Database | null,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditWriter) private readonly audit: AuditWriter,
    @Inject(JobQueue) private readonly jobs: JobQueue | null,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore | null,
  ) {
    super(database);
  }

  list(scope: TenantContext): Promise<MenuList> {
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      return { items: (await this.rows(trx, scope).execute()).map(toMenu) };
    });
  }

  create(scope: TenantContext, body: CreateMenuRequest, actor: AuditActor): Promise<Menu> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      await lock(trx, location);
      const count = await trx
        .selectFrom('location_menu')
        .select((eb) => [eb.fn.countAll<string>().as('n'), sql<number>`coalesce(max(position), -1)::int`.as('last')])
        .where('location_id', '=', location)
        .where('organisation_id', '=', scope.organisationId)
        .where('removed_at', 'is', null)
        .executeTakeFirstOrThrow();
      if (Number(count.n) >= MENU_LIMITS.perLocation) {
        throw ApiError.conflict('MENU_LIMIT', `A location can have at most ${MENU_LIMITS.perLocation} menus.`);
      }
      const now = this.clock.now();
      const row = await trx
        .insertInto('location_menu')
        .values({
          organisation_id: scope.organisationId,
          location_id: location,
          name: body.name,
          description: body.description || null,
          position: count.last + 1,
          created_at: now,
          updated_at: now,
          created_by: actor.actorId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const menu = await this.menu(trx, scope, row.id);
      await this.write(trx, scope, actor, 'menu.create', row.id, null, menu);
      return menu;
    });
  }

  update(scope: TenantContext, id: string, body: UpdateMenuRequest, actor: AuditActor): Promise<Menu> {
    return this.inScope(scope, async (trx) => {
      const before = await this.menu(trx, scope, id, true);
      if (before.version !== body.version) throw stale();
      if (body.published && !before.published && before.file?.scanStatus !== 'clean') {
        throw new ApiError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'validation',
          'MENU_FILE_NEEDED',
          'A menu is published only with a PDF that passed the virus check.',
          [{ field: 'published', code: 'MENU_FILE_NEEDED' }],
        );
      }
      await trx
        .updateTable('location_menu')
        .set((eb) => ({
          name: body.name,
          description: body.description || null,
          published: body.published,
          updated_at: this.clock.now(),
          version: eb('version', '+', 1),
        }))
        .where('id', '=', id)
        .where('location_id', '=', locationOf(scope))
        .execute();
      const after = await this.menu(trx, scope, id);
      await this.write(trx, scope, actor, 'menu.update', id, before, after);
      return after;
    });
  }

  /** Hides the card for good (guests and staff); the row and the file stay. */
  remove(scope: TenantContext, id: string, actor: AuditActor): Promise<void> {
    return this.inScope(scope, async (trx) => {
      const before = await this.menu(trx, scope, id, true);
      await trx
        .updateTable('location_menu')
        .set((eb) => ({
          removed_at: this.clock.now(),
          published: false,
          updated_at: this.clock.now(),
          version: eb('version', '+', 1),
        }))
        .where('id', '=', id)
        .where('location_id', '=', locationOf(scope))
        .execute();
      await this.write(trx, scope, actor, 'menu.remove', id, before, null);
    });
  }

  /** Every card of the location in a new order; the list must name each card exactly once. */
  reorder(scope: TenantContext, ids: string[], actor: AuditActor): Promise<MenuList> {
    const location = locationOf(scope);
    return this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      await lock(trx, location);
      const before = (await this.rows(trx, scope).execute()).map((row) => row.id);
      const known = new Set(before);
      if (ids.length !== known.size || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
        throw ApiError.validation([{ field: 'ids', code: 'every_menu_once' }]);
      }
      for (const [position, id] of ids.entries()) {
        await trx
          .updateTable('location_menu')
          .set((eb) => ({ position, version: eb('version', '+', 1) }))
          .where('id', '=', id)
          .where('location_id', '=', location)
          .execute();
      }
      await this.audit.tenant(
        trx,
        {
          organisationId: scope.organisationId,
          locationId: location,
          ...actor,
          action: 'menu.reorder',
          entityType: 'location',
          entityId: location,
          before: { order: before },
          after: { order: ids },
        },
        this.clock.now(),
      );
      return { items: (await this.rows(trx, scope).execute()).map(toMenu) };
    });
  }

  /**
   * Puts a PDF on the card (replacing an earlier one): quarantined until the
   * worker's scan says clean. A published card goes back to hidden, because
   * guests never see a file before it is checked.
   */
  async upload(
    scope: TenantContext,
    id: string,
    body: Buffer,
    filename: string | undefined,
    actor: AuditActor,
  ): Promise<Menu> {
    const location = locationOf(scope);
    if (!this.store) throw unavailable();
    if (body.length === 0) throw problem(HttpStatus.UNPROCESSABLE_ENTITY, 'ATTACHMENT_EMPTY', 'The file is empty.');
    if (body.length > MENU_LIMITS.fileBytes) throw tooLarge();
    const content = prepareContent(body);
    if (!content.ok && content.problem === 'malformed') {
      throw problem(HttpStatus.UNPROCESSABLE_ENTITY, 'ATTACHMENT_MALFORMED', 'The file is damaged or incomplete.');
    }
    if (!content.ok || content.type !== 'application/pdf') {
      throw problem(HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'MENU_FILE_TYPE', 'Only PDF files.');
    }
    const bytes = content.bytes;
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    // Known before the bytes are stored: a card of another location or organisation is unknown (404).
    await this.inScope(scope, (trx) => this.menu(trx, scope, id, true));
    const key = menuFileKey({ organisationId: scope.organisationId, locationId: location, menuId: id, sha256 });
    await this.store.put('quarantine', key, bytes, 'application/pdf');
    try {
      return await this.inScope(scope, async (trx) => {
        const before = await this.menu(trx, scope, id, true);
        const now = this.clock.now();
        await trx
          .updateTable('location_menu')
          .set((eb) => ({
            file_name: safeName(filename),
            content_type: 'application/pdf',
            size_bytes: bytes.length,
            sha256,
            storage_key: key,
            scan_status: 'quarantined',
            scan_detail: null,
            scanned_at: null,
            file_uploaded_at: now,
            published: false,
            updated_at: now,
            version: eb('version', '+', 1),
          }))
          .where('id', '=', id)
          .where('location_id', '=', location)
          .execute();
        if (!this.jobs) throw new Error('the job queue is not configured');
        await this.jobs.enqueue(trx, 'menuFileScan', {
          scope: { organisationId: scope.organisationId, locationId: location },
          payload: { menuId: id, storageKey: key },
          singletonKey: `${id}:${sha256}`,
        });
        const after = await this.menu(trx, scope, id);
        await this.write(trx, scope, actor, 'menu.file_uploaded', id, before, after);
        return after;
      });
    } catch (error) {
      await this.store.remove('quarantine', key).catch(() => undefined);
      throw error;
    }
  }

  /** The clean PDF for staff (settings.modify, checked by the route), published or not. */
  async content(scope: TenantContext, id: string): Promise<{ bytes: Buffer; name: string }> {
    const row = await this.inScope(scope, async (trx) => {
      await ownLocation(trx, scope);
      return this.rows(trx, scope).where('m.id', '=', id).executeTakeFirst();
    });
    if (!row) throw ApiError.notFound();
    if (row.scan_status !== 'clean') {
      throw row.scan_status === 'quarantined'
        ? ApiError.conflict('ATTACHMENT_SCANNING', 'The file is still being checked for viruses.')
        : row.scan_status
          ? ApiError.conflict('ATTACHMENT_BLOCKED', 'The file did not pass the virus check.')
          : ApiError.notFound();
    }
    return { bytes: await this.bytesOf(row), name: row.file_name! };
  }

  /** The published cards with a clean file, for the booking page. */
  async publicList(trx: Transaction<DB>, scope: TenantContext): Promise<PublicMenu[]> {
    const rows = await this.rows(trx, scope)
      .where('m.published', '=', true)
      .where('m.scan_status', '=', 'clean')
      .execute();
    return rows.map((row) => ({ id: row.id, name: row.name, description: row.description }));
  }

  /** A guest opens a published card's file: counted for the location's month; anything else is unknown. */
  async publicContent(scope: TenantContext, id: string): Promise<{ bytes: Buffer; name: string }> {
    const row = await this.inScope(scope, async (trx) => {
      const found = await this.rows(trx, scope)
        .where('m.id', '=', id)
        .where('m.published', '=', true)
        .where('m.scan_status', '=', 'clean')
        .executeTakeFirst();
      if (!found) return undefined;
      const location = locationOf(scope);
      await sql`
        INSERT INTO location_menu_view (organisation_id, location_id, menu_id, month, views)
        SELECT ${scope.organisationId}::uuid, ${location}::uuid, ${id}::uuid,
               date_trunc('month', (${this.clock.now()}::timestamptz AT TIME ZONE l.timezone))::date, 1
          FROM location l WHERE l.id = ${location}::uuid
        ON CONFLICT (menu_id, month) DO UPDATE SET views = location_menu_view.views + 1`.execute(trx);
      return found;
    });
    if (!row) throw ApiError.notFound();
    return { bytes: await this.bytesOf(row), name: row.file_name! };
  }

  private async bytesOf(row: Row): Promise<Buffer> {
    if (!this.store) throw unavailable();
    const bytes = await this.store.get('clean', row.storage_key!);
    if (!bytes) throw ApiError.notFound();
    return bytes;
  }

  private async menu(trx: Transaction<DB>, scope: TenantContext, id: string, forUpdate = false): Promise<Menu> {
    let query = this.rows(trx, scope).where('m.id', '=', id);
    if (forUpdate) query = query.forUpdate(['m']);
    const row = await query.executeTakeFirst();
    if (!row) throw ApiError.notFound();
    return toMenu(row);
  }

  private rows(trx: Transaction<DB>, scope: TenantContext) {
    const location = locationOf(scope);
    return trx
      .selectFrom('location_menu as m')
      .select([
        'm.id',
        'm.name',
        'm.description',
        'm.position',
        'm.published',
        'm.file_name',
        'm.size_bytes',
        'm.storage_key',
        'm.scan_status',
        'm.file_uploaded_at',
        'm.updated_at',
        'm.version',
        sql<number>`coalesce((
          SELECT v.views FROM location_menu_view v JOIN location l ON l.id = m.location_id
           WHERE v.menu_id = m.id
             AND v.month = date_trunc('month', (${this.clock.now()}::timestamptz AT TIME ZONE l.timezone))::date
        ), 0)::int`.as('views_month'),
      ])
      .where('m.organisation_id', '=', scope.organisationId)
      .where('m.location_id', '=', location)
      .where('m.removed_at', 'is', null)
      .orderBy('m.position')
      .orderBy('m.id');
  }

  private async write(
    trx: Transaction<DB>,
    scope: TenantContext,
    actor: AuditActor,
    action: string,
    id: string,
    before: Menu | null,
    after: Menu | null,
  ): Promise<void> {
    await this.audit.tenant(
      trx,
      {
        organisationId: scope.organisationId,
        locationId: locationOf(scope),
        ...actor,
        action,
        entityType: 'location_menu',
        entityId: id,
        before: (before ?? null) as never,
        after: (after ?? null) as never,
      },
      this.clock.now(),
    );
  }
}

function toMenu(row: Row): Menu {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    position: row.position,
    published: row.published,
    file:
      row.storage_key && row.file_name && row.size_bytes && row.scan_status && row.file_uploaded_at
        ? {
            name: row.file_name,
            sizeBytes: row.size_bytes,
            scanStatus: row.scan_status as MenuScanStatus,
            uploadedAt: new Date(row.file_uploaded_at).toISOString(),
          }
        : null,
    viewsMonth: row.views_month,
    updatedAt: new Date(row.updated_at).toISOString(),
    version: row.version,
  };
}

/** The uploaded name as a label: no path, no control or reserved characters, ends in .pdf. */
export function safeName(given: string | undefined): string {
  const base = (given ?? '')
    .split(/[\\/]/)
    .pop()!
    .replace(/[\p{Cc}"<>|*?:]/gu, '')
    .trim()
    .replace(/\.pdf$/i, '')
    .slice(0, 150);
  return `${base || 'menu'}.pdf`;
}

/** The second lock: a location of another organisation is unknown (404), whatever the path says. */
async function ownLocation(trx: Transaction<DB>, scope: TenantContext): Promise<void> {
  const location = await trx
    .selectFrom('location')
    .select('id')
    .where('organisation_id', '=', scope.organisationId)
    .where('id', '=', locationOf(scope))
    .executeTakeFirst();
  if (!location) throw ApiError.notFound();
}

async function lock(trx: Transaction<DB>, locationId: string): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`menus:${locationId}`}))`.execute(trx);
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('menus need a location scope');
  return scope.locationId;
}

function stale(): ApiError {
  return ApiError.conflict('STALE_VERSION', 'The menu was changed by someone else; reload and try again.');
}

function problem(status: HttpStatus, code: string, message: string): ApiError {
  return new ApiError(status, 'validation', code, message, [{ field: 'file', code }]);
}

function unavailable(): ApiError {
  return new ApiError(
    HttpStatus.SERVICE_UNAVAILABLE,
    'server',
    'ATTACHMENTS_UNAVAILABLE',
    'File upload is not available at the moment.',
  );
}

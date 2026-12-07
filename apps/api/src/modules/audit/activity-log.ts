import { Inject, Injectable } from '@nestjs/common';
import {
  ACTIVITY_EXPORT_MAX,
  ACTIVITY_PAGE_DEFAULT,
  type ActivityEntry,
  type ActivityKind,
  type ActivityPage,
  type ActivityPeople,
  type ActivityPeopleQuery,
  type ActivityQuery,
  type AuditEvent,
  pickLocale,
} from '@guestit/contracts';
import { addDays, boundaryInstant, exportHeaders, toLocal } from '@guestit/backend';
import { type Expression, type SqlBool, sql, type Transaction } from 'kysely';
import { ApiError } from '../../common/api-error';
import { csv } from '../../common/csv';
import { DATABASE } from '../../database/database.module';
import type { Database } from '../../database/database';
import type { DB } from '../../database/db.generated';
import type { TenantContext } from '../../database/tenant-context';
import { ScopedRepository } from '../tenancy/scoped-repository';
import {
  ACTION_KIND,
  changesOf,
  idsOf,
  kindsOf,
  type Lookups,
  META_KEYS,
  UPDATE_FIELDS,
  viaOf,
} from './activity-rules';
import { decodeCursor, encodeCursor } from './audit-search';

/** The columns of the CSV download, in order; the headers come in the staff member's language. */
const CSV_COLUMNS = [
  'occurred_at',
  'kind',
  'action',
  'changes',
  'actor',
  'actor_name',
  'via',
  'guest',
  'reservation_date',
  'reservation_time',
  'party_size',
  'table',
  'reservation_id',
] as const;

interface Row {
  id: string;
  occurred_at: Date;
  action: string;
  actor_type: string;
  actor_id: string | null;
  actor_scope: string | null;
  before_json: unknown;
  after_json: unknown;
  actor_name: string | null;
  reservation_id: string | null;
  guest_name: string | null;
  business_date: string | null;
  start_at: Date | string | null;
  party_size: number | null;
  current_table: string | null;
}

const json = (value: unknown): Record<string, unknown> | null =>
  value === null || value === undefined
    ? null
    : ((typeof value === 'string' ? JSON.parse(value) : value) as Record<string, unknown>);

/**
 * The activity log of one location (FEAT-016; register DR-141, DR-150).
 * Reads the append-only audit (block B07) in the tenant context (row-level
 * security), newest first with keyset paging on (occurred_at, id), over the
 * location indexes of migration 20261227090000. Names and values are looked
 * up per page; nothing is written. Filters and search are applied in the
 * database, so a page and the CSV hold exactly the filtered rows (AC-3).
 */
@Injectable()
export class ActivityLog extends ScopedRepository {
  constructor(@Inject(DATABASE) database: Database | null) {
    super(database);
  }

  page(scope: TenantContext, query: ActivityQuery): Promise<ActivityPage> {
    return this.inScope(scope, async (trx) => {
      const zone = await this.timeZone(trx, scope);
      const limit = query.limit ?? ACTIVITY_PAGE_DEFAULT;
      const rows = await this.rows(trx, scope, zone, query, limit + 1);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        items: await this.entries(trx, scope, zone, page),
        nextCursor: rows.length > limit && last ? encodeCursor(new Date(last.occurred_at), last.id) : null,
      };
    });
  }

  /** Every row of the filtered result as CSV: one line per entry, codes and resolved names (AC-3). */
  csv(scope: TenantContext, query: ActivityQuery, userId: string): Promise<{ filename: string; body: Buffer }> {
    return this.inScope(scope, async (trx) => {
      const zone = await this.timeZone(trx, scope);
      const rows = await this.rows(trx, scope, zone, { ...query, cursor: undefined }, ACTIVITY_EXPORT_MAX + 1);
      if (rows.length > ACTIVITY_EXPORT_MAX) throw ApiError.validation([{ field: 'to', code: 'export_too_large' }]);
      const entries = await this.entries(trx, scope, zone, rows);
      const user = await trx.selectFrom('user_').select('locale').where('id', '=', userId).executeTakeFirst();
      const locale = pickLocale(user ? [user.locale] : []) ?? 'nl';
      const body = csv(
        [...CSV_COLUMNS],
        entries.map((entry) => {
          const local = toLocal(new Date(entry.occurredAt), zone);
          return {
            occurred_at: `${local.date} ${local.time}`,
            kind: entry.kinds.join(' '),
            action: entry.action,
            changes: entry.changes.map((c) => `${c.field}: ${show(c.from)} → ${show(c.to)}`).join('; '),
            actor: entry.actor.type,
            actor_name: entry.actor.name,
            via: entry.actor.via,
            guest: entry.reservation?.guestName ?? null,
            reservation_date: entry.reservation?.date ?? null,
            reservation_time: entry.reservation?.time ?? null,
            party_size: entry.reservation?.partySize ?? null,
            table: entry.reservation?.table ?? null,
            reservation_id: entry.reservation?.id ?? null,
          };
        }),
        exportHeaders(locale, 'activityLog', CSV_COLUMNS),
      );
      const from = query.from ?? 'all';
      const to = query.to ?? 'all';
      return { filename: `activity-${from}-${to}.csv`, body };
    });
  }

  /** The staff members who changed a reservation at the location in the period, by name. */
  people(scope: TenantContext, query: ActivityPeopleQuery): Promise<ActivityPeople> {
    return this.inScope(scope, async (trx) => {
      const zone = await this.timeZone(trx, scope);
      const [from, to] = window(query.from, query.to, zone);
      const items = await trx
        .selectFrom('user_ as u')
        .select(['u.id', 'u.name'])
        .where((eb) =>
          eb.exists(
            eb
              .selectFrom('audit_event as a')
              .select(sql`1`.as('one'))
              .where('a.organisation_id', '=', scope.organisationId)
              .where('a.location_id', '=', locationOf(scope))
              .where('a.occurred_at', '>=', from)
              .where('a.occurred_at', '<', to)
              .where('a.actor_type', '=', 'staff')
              .whereRef('a.actor_id', '=', 'u.id')
              .where(inLog()),
          ),
        )
        .orderBy('u.name')
        .execute();
      return { items };
    });
  }

  private async timeZone(trx: Transaction<DB>, scope: TenantContext): Promise<string> {
    const location = await trx
      .selectFrom('location')
      .select('timezone')
      .where(this.organisationFilter('location', scope))
      .where('id', '=', locationOf(scope))
      .executeTakeFirst();
    if (!location) throw ApiError.notFound();
    return location.timezone;
  }

  private async rows(
    trx: Transaction<DB>,
    scope: TenantContext,
    zone: string,
    query: ActivityQuery,
    limit: number,
  ): Promise<Row[]> {
    const location = locationOf(scope);
    let select = trx
      .selectFrom('audit_event as a')
      .leftJoin('user_ as u', (join) => join.onRef('u.id', '=', 'a.actor_id').on('a.actor_type', '=', 'staff'))
      .leftJoin('reservation as r', (join) => join.onRef('r.id', '=', 'a.entity_id').on('r.location_id', '=', location))
      .leftJoin('guest as g', 'g.id', 'r.guest_id')
      .select([
        'a.id',
        'a.occurred_at',
        'a.action',
        'a.actor_type',
        'a.actor_id',
        'a.actor_scope',
        'a.before_json',
        'a.after_json',
        'u.name as actor_name',
        'r.id as reservation_id',
        sql<string | null>`coalesce(r.guest_name, g.name)`.as('guest_name'),
        sql<string | null>`to_char(r.business_date, 'YYYY-MM-DD')`.as('business_date'),
        'r.start_at',
        'r.party_size',
        currentTable().as('current_table'),
      ])
      .where('a.organisation_id', '=', scope.organisationId)
      .where('a.location_id', '=', location)
      .where(inLog());
    if (query.from && query.to) {
      const [from, to] = window(query.from, query.to, zone);
      select = select.where('a.occurred_at', '>=', from).where('a.occurred_at', '<', to);
    }
    if (query.reservation) select = select.where('a.entity_id', '=', query.reservation);
    if (query.kind) select = select.where(ofKind(query.kind));
    if (query.actor === 'guest') select = select.where('a.actor_type', '=', 'guest');
    else if (query.actor === 'system') select = select.where('a.actor_type', 'in', ['system', 'import']);
    else if (query.actor) select = select.where('a.actor_type', '=', 'staff').where('a.actor_id', '=', query.actor);
    if (query.q) select = select.where(matches(location, query.q));
    if (query.cursor) {
      const cursor = decodeCursor(query.cursor);
      select = select.where((eb) =>
        eb.or([
          eb('a.occurred_at', '<', cursor.at),
          eb.and([eb('a.occurred_at', '=', cursor.at), eb('a.id', '<', cursor.id)]),
        ]),
      );
    }
    return (await select.orderBy('a.occurred_at', 'desc').orderBy('a.id', 'desc').limit(limit).execute()) as Row[];
  }

  private async entries(
    trx: Transaction<DB>,
    scope: TenantContext,
    zone: string,
    rows: Row[],
  ): Promise<ActivityEntry[]> {
    const parsed = rows.map((row) => ({ row, before: json(row.before_json), after: json(row.after_json) }));
    const lookups = await this.lookups(trx, scope, idsOf(parsed));
    return parsed.map(({ row, before, after }) => ({
      id: row.id,
      occurredAt: new Date(row.occurred_at).toISOString(),
      action: row.action,
      kinds: kindsOf(row.action, after),
      actor: {
        type: row.actor_type as AuditEvent['actorType'],
        id: row.actor_type === 'staff' ? row.actor_id : null,
        name: row.actor_type === 'staff' ? row.actor_name : null,
        via: viaOf(row.actor_type, row.action, after),
        viaHq: row.actor_scope === 'organisation',
      },
      reservation:
        row.reservation_id && row.business_date && row.start_at && row.party_size !== null
          ? {
              id: row.reservation_id,
              guestName: row.guest_name,
              date: row.business_date,
              time: toLocal(new Date(row.start_at), zone).time,
              partySize: row.party_size,
              table: row.current_table,
            }
          : null,
      changes: changesOf(row.action, before, after, lookups, zone),
    }));
  }

  private async lookups(trx: Transaction<DB>, scope: TenantContext, ids: ReturnType<typeof idsOf>): Promise<Lookups> {
    const org = scope.organisationId;
    const list = (set: Set<string>) => [...set];
    const named = async (
      run: (values: string[]) => Promise<{ id: string; name: string | null }[]>,
      set: Set<string>,
    ): Promise<Map<string, string | null>> =>
      set.size === 0 ? new Map() : new Map((await run(list(set))).map((row) => [row.id, row.name]));
    const [tables, combinations, zones, types, phases, offers, guests] = await Promise.all([
      named(
        (v) =>
          trx
            .selectFrom('floor_table')
            .select(['id', 'label as name'])
            .where('organisation_id', '=', org)
            .where('id', 'in', v)
            .execute(),
        ids.seats,
      ),
      named(
        (v) =>
          trx
            .selectFrom('table_combination')
            .select(['id', 'name'])
            .where('organisation_id', '=', org)
            .where('id', 'in', v)
            .execute(),
        ids.seats,
      ),
      named(
        (v) =>
          trx
            .selectFrom('zone')
            .select(['id', 'name'])
            .where('organisation_id', '=', org)
            .where('id', 'in', v)
            .execute(),
        ids.zones,
      ),
      named(
        (v) =>
          trx
            .selectFrom('reservation_type')
            .select(['id', 'name'])
            .where('organisation_id', '=', org)
            .where('id', 'in', v)
            .execute(),
        ids.types,
      ),
      named(
        (v) =>
          trx
            .selectFrom('reservation_phase')
            .select(['id', 'name'])
            .where('organisation_id', '=', org)
            .where('id', 'in', v)
            .execute(),
        ids.phases,
      ),
      named(
        (v) =>
          trx
            .selectFrom('offer')
            .select(['id', 'name'])
            .where('organisation_id', '=', org)
            .where('id', 'in', v)
            .execute(),
        ids.offers,
      ),
      named(
        (v) =>
          trx
            .selectFrom('guest')
            .select(['id', 'name'])
            .where('organisation_id', '=', org)
            .where('id', 'in', v)
            .execute(),
        ids.guests,
      ),
    ]);
    const strings = (map: Map<string, string | null>) =>
      new Map([...map].filter((e): e is [string, string] => e[1] !== null));
    return {
      seats: new Map([...strings(tables), ...strings(combinations)]),
      zones: strings(zones),
      types: strings(types),
      phases: strings(phases),
      offers: strings(offers),
      guests,
    };
  }
}

function locationOf(scope: TenantContext): string {
  if (!scope.locationId) throw new Error('route without :locationId');
  return scope.locationId;
}

/** Local dates `from`–`to` of the location, both included, as [start, end). */
function window(from: string, to: string, zone: string): [Date, Date] {
  return [boundaryInstant(from, '00:00', zone), boundaryInstant(addDays(to, 1), '00:00', zone)];
}

const show = (value: unknown): string =>
  value === null || value === undefined ? '—' : Array.isArray(value) ? value.join(', ') : String(value);

/** What the log lists: every event about a reservation (the capacity override included). */
function inLog(): Expression<SqlBool> {
  return sql<SqlBool>`a.entity_type = 'reservation'`;
}

/** The table or combination of the reservation's active assignment. */
function currentTable() {
  return sql<string | null>`(
    SELECT coalesce(ft.label, tc.name)
    FROM table_assignment ta
    LEFT JOIN floor_table ft ON ft.id = ta.table_id
    LEFT JOIN table_combination tc ON tc.id = ta.combination_id
    WHERE ta.reservation_id = r.id AND ta.active
    LIMIT 1)`;
}

/** A list of codes as one text[] parameter (never interpolated). */
const textArray = (values: string[]) => sql`${values}::text[]`;

/** The kind filter, the same rules as `kindsOf` (activity-rules.ts) in SQL. */
function ofKind(kind: ActivityKind): Expression<SqlBool> {
  const actions = Object.entries(ACTION_KIND)
    .filter(([, k]) => k === kind)
    .map(([action]) => action);
  const byAction = sql`a.action = ANY(${textArray(actions)})`;
  const update = sql`a.action = 'reservation.update'`;
  if (kind === 'new' || kind === 'other') {
    if (kind === 'new') return sql<SqlBool>`${byAction}`;
    const known = Object.keys(ACTION_KIND).concat('reservation.update');
    const handled = [...META_KEYS, ...Object.values(UPDATE_FIELDS).flat()];
    return sql<SqlBool>`(a.action <> ALL(${textArray(known)})
      OR (${update} AND (coalesce(a.after_json, '{}'::jsonb) - ${textArray(handled)}) <> '{}'::jsonb)
      OR (${update} AND (coalesce(a.after_json, '{}'::jsonb) - ${textArray(META_KEYS)}) = '{}'::jsonb))`;
  }
  return sql<SqlBool>`(${byAction} OR (${update} AND a.after_json ?| ${textArray(UPDATE_FIELDS[kind])}))`;
}

/**
 * The text search: a guest name, a staff member's name, or a table (then,
 * before or after). The matching reservations and tables of the location are
 * found first (small sets, hashed), so a search without a match does not test
 * every entry against every table.
 */
function matches(location: string, q: string): Expression<SqlBool> {
  const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const seats = sql`(
    SELECT ft.id::text FROM floor_table ft WHERE ft.location_id = ${location} AND ft.label ILIKE ${pattern}
    UNION ALL
    SELECT tc.id::text FROM table_combination tc WHERE tc.location_id = ${location} AND tc.name ILIKE ${pattern})`;
  const reservations = sql`(
    SELECT mr.id FROM reservation mr LEFT JOIN guest mg ON mg.id = mr.guest_id
    WHERE mr.location_id = ${location} AND (mr.guest_name ILIKE ${pattern} OR mg.name ILIKE ${pattern})
    UNION ALL
    SELECT ta.reservation_id FROM table_assignment ta
    WHERE ta.location_id = ${location} AND ta.active
      AND coalesce(ta.table_id, ta.combination_id)::text IN ${seats})`;
  return sql<SqlBool>`(
    a.entity_id IN ${reservations}
    OR u.name ILIKE ${pattern}
    OR (a.before_json ->> 'seatId') IN ${seats}
    OR (a.after_json ->> 'seatId') IN ${seats})`;
}

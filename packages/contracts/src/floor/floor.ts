import { z } from 'zod';
import { LocalDateString, LocalTimeOfDay } from '../services/service.ts';

/**
 * The floor of one location: zones, tables, combinations and table blocks
 * (block B10; TABLE-001..003, TABLE-006 data, TABLE-008, TABLE-009, OPT-012,
 * the margin of CAP-004; register DR-56, DR-57). Routes under
 * /orgs/{orgId}/locations/{locationId}:
 *   GET/POST /zones · PUT/DELETE /zones/{zoneId}                       settings.modify
 *   PUT /zones/{zoneId}/overbooking                                     capacity.modify
 *   GET/POST /tables · PUT/DELETE /tables/{tableId}                     settings.modify
 *   GET/POST /table-combinations · PUT/DELETE /table-combinations/{id}  settings.modify
 *   GET/POST /table-blocks · PUT/DELETE /table-blocks/{blockId}         settings.modify
 *   GET /floor                                                          reservation.read
 * Objects in use are archived (`archived: true`); DELETE works only while
 * nothing refers to them (409 otherwise). The floor is always per location.
 */

const Instant = z.iso.datetime({ offset: true });

const trimmed = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => value === value.trim(), 'no leading or trailing spaces');

const Priority = z.int().min(0).max(1000);

/**
 * The fixed attribute catalogue (product owner 2026-11-13, DR-56). `hard`:
 * when a reservation requires it, only tables with it qualify; the others
 * are preferences in the score (TABLE-009).
 */
export const TABLE_ATTRIBUTES = {
  window: { hard: false },
  wheelchair: { hard: true },
  quiet: { hard: false },
} as const;
export const TableAttribute = z.enum(['window', 'wheelchair', 'quiet']);
export type TableAttribute = z.infer<typeof TableAttribute>;

export const TableShape = z.enum(['round', 'square', 'rectangle']);

// ---- zones ----

/**
 * DR-191 (B): how a guest books a zone online. `instant`: a free table is booked
 * at once. `request`: an online booking whose only possible zones are request
 * zones arrives as a request without a table, which the team confirms; staff
 * bookings are confirmed at once (staff are the approver). Never on a public answer.
 */
export const ZoneBookingMode = z.enum(['instant', 'request']);
export type ZoneBookingMode = z.infer<typeof ZoneBookingMode>;

const ZoneFields = {
  name: trimmed(100),
  onlineBookable: z.boolean().optional(),
  priority: Priority.optional(),
  sortOrder: z.int().min(0).max(10_000).optional(),
  /** DR-191 (B): default `instant`; on update, leaving it out keeps the stored mode. */
  bookingMode: ZoneBookingMode.optional(),
};

/** The overbooking margin is not set here: PUT /zones/{id}/overbooking (capacity.modify). */
export const CreateZoneRequest = z.strictObject(ZoneFields);
export type CreateZoneRequest = z.infer<typeof CreateZoneRequest>;

export const UpdateZoneRequest = z.strictObject({ ...ZoneFields, archived: z.boolean(), version: z.int().min(1) });
export type UpdateZoneRequest = z.infer<typeof UpdateZoneRequest>;

/** Whole percent 0–30, only for bookings without a table (CAP-004). */
export const UpdateZoneOverbookingRequest = z.strictObject({
  overbookPct: z.int().min(0).max(30),
  version: z.int().min(1),
});
export type UpdateZoneOverbookingRequest = z.infer<typeof UpdateZoneOverbookingRequest>;

export const Zone = z.object({
  id: z.uuid(),
  locationId: z.uuid(),
  name: z.string(),
  onlineBookable: z.boolean(),
  priority: z.int(),
  overbookPct: z.int(),
  sortOrder: z.int(),
  bookingMode: ZoneBookingMode,
  archived: z.boolean(),
  version: z.int(),
  createdAt: Instant,
  updatedAt: Instant,
  archivedAt: Instant.nullable(),
});
export type Zone = z.infer<typeof Zone>;

export const ZoneList = z.object({ items: z.array(Zone) });
export type ZoneList = z.infer<typeof ZoneList>;

// ---- FEAT-013: zone order, removal with relocation, undo (DR-137, DR-140, DR-153) ----

/** PUT …/zones/order — every live zone of the location exactly once, in the new order. */
export const ReorderZonesRequest = z.strictObject({ ids: z.array(z.uuid()).min(1).max(200) });
export type ReorderZonesRequest = z.infer<typeof ReorderZonesRequest>;

/** GET …/zones/:zoneId/removal — what removing the zone would touch, for the inline confirmation. */
export const ZoneRemovalImpact = z.object({
  zoneId: z.uuid(),
  tables: z.int().min(0),
  combinations: z.int().min(0),
  /** Upcoming reservations in the zone: they are relocated, never cancelled. */
  reservations: z.int().min(0),
  /** The last live zone of the location cannot be removed (AC-6). */
  lastZone: z.boolean(),
  /** How long the removal can be undone, in minutes (DR-140). */
  undoMinutes: z.int().min(1),
});
export type ZoneRemovalImpact = z.infer<typeof ZoneRemovalImpact>;

/** POST …/zones/:zoneId/removal */
export const RemoveZoneRequest = z.strictObject({ version: z.int().min(1) });
export type RemoveZoneRequest = z.infer<typeof RemoveZoneRequest>;

export const ZoneRemovalResult = z.object({
  removalId: z.uuid(),
  zoneId: z.uuid(),
  /** Moved to a table in another zone. */
  moved: z.int().min(0),
  /** No table fits: same time and party size, in "To assign" without a table. */
  toAssign: z.int().min(0),
  undoUntil: z.iso.datetime({ offset: true }),
});
export type ZoneRemovalResult = z.infer<typeof ZoneRemovalResult>;

/** POST …/zone-removals/:removalId/undo */
export const ZoneRemovalUndoResult = z.object({
  zoneId: z.uuid(),
  /** Back on their own table. */
  restored: z.int().min(0),
  /** Left where they are: their old table was taken meanwhile, or the reservation was changed since. */
  notRestored: z.int().min(0),
});
export type ZoneRemovalUndoResult = z.infer<typeof ZoneRemovalUndoResult>;

// ---- tables ----

const TableFields = {
  zoneId: z.uuid(),
  label: trimmed(50),
  seats: z.int().min(1).max(100),
  minParty: z.int().min(1).max(100).optional(),
  shape: TableShape.optional(),
  priority: Priority.optional(),
  onlineBookable: z.boolean().optional(),
  /** Not proposed automatically; still assignable by staff. */
  excluded: z.boolean().optional(),
  attributes: z.array(TableAttribute).max(3).optional(),
  sortOrder: z.int().min(0).max(10_000).optional(),
};

export const CreateTableRequest = z.strictObject(TableFields);
export type CreateTableRequest = z.infer<typeof CreateTableRequest>;

export const UpdateTableRequest = z.strictObject({ ...TableFields, archived: z.boolean(), version: z.int().min(1) });
export type UpdateTableRequest = z.infer<typeof UpdateTableRequest>;

export const Table = z.object({
  id: z.uuid(),
  locationId: z.uuid(),
  zoneId: z.uuid(),
  label: z.string(),
  seats: z.int(),
  minParty: z.int(),
  shape: TableShape,
  priority: z.int(),
  onlineBookable: z.boolean(),
  excluded: z.boolean(),
  attributes: z.array(TableAttribute),
  sortOrder: z.int(),
  archived: z.boolean(),
  version: z.int(),
  createdAt: Instant,
  updatedAt: Instant,
  archivedAt: Instant.nullable(),
});
export type Table = z.infer<typeof Table>;

export const TableList = z.object({ items: z.array(Table) });
export type TableList = z.infer<typeof TableList>;

const Flag = z.enum(['true', 'false']).transform((value) => value === 'true');

export const FloorListQuery = z.strictObject({ zoneId: z.uuid().optional(), includeArchived: Flag.optional() });
export type FloorListQuery = z.infer<typeof FloorListQuery>;

// ---- combinations ----

const CombinationFields = {
  zoneId: z.uuid(),
  name: trimmed(100),
  /** At least two different tables of the combination's zone (PRODUCT-DECISIONS §10). */
  tableIds: z.array(z.uuid()).min(2).max(20),
  seats: z.int().min(1).max(500),
  minParty: z.int().min(1).max(500).optional(),
  priority: Priority.optional(),
  onlineBookable: z.boolean().optional(),
};

export const CreateCombinationRequest = z.strictObject(CombinationFields);
export type CreateCombinationRequest = z.infer<typeof CreateCombinationRequest>;

export const UpdateCombinationRequest = z.strictObject({
  ...CombinationFields,
  archived: z.boolean(),
  version: z.int().min(1),
});
export type UpdateCombinationRequest = z.infer<typeof UpdateCombinationRequest>;

export const Combination = z.object({
  id: z.uuid(),
  locationId: z.uuid(),
  zoneId: z.uuid(),
  name: z.string(),
  tableIds: z.array(z.uuid()),
  seats: z.int(),
  minParty: z.int(),
  priority: z.int(),
  onlineBookable: z.boolean(),
  archived: z.boolean(),
  version: z.int(),
  createdAt: Instant,
  updatedAt: Instant,
  archivedAt: Instant.nullable(),
});
export type Combination = z.infer<typeof Combination>;

export const CombinationList = z.object({ items: z.array(Combination) });
export type CombinationList = z.infer<typeof CombinationList>;

// ---- table blocks ----

/** A local date and time in the location's zone (ADR 0016); `occurrence` only for a repeated autumn hour. */
export const LocalMoment = z.strictObject({
  date: LocalDateString,
  time: LocalTimeOfDay,
  occurrence: z.enum(['first', 'second']).optional(),
});
export type LocalMoment = z.infer<typeof LocalMoment>;

export const BlockReason = z.enum(['maintenance', 'private_hire', 'damaged', 'other']);

const BlockFields = {
  tableId: z.uuid(),
  from: LocalMoment,
  until: LocalMoment,
  reason: BlockReason,
  note: z.string().max(500).nullable().optional(),
};

export const CreateTableBlockRequest = z.strictObject(BlockFields);
export type CreateTableBlockRequest = z.infer<typeof CreateTableBlockRequest>;

export const UpdateTableBlockRequest = z.strictObject({ ...BlockFields, version: z.int().min(1) });
export type UpdateTableBlockRequest = z.infer<typeof UpdateTableBlockRequest>;

export const TableBlock = z.object({
  id: z.uuid(),
  locationId: z.uuid(),
  tableId: z.uuid(),
  /** UTC instants; the block covers [startsAt, endsAt). */
  startsAt: Instant,
  endsAt: Instant,
  /** The same moments on the location's wall clock. */
  localFrom: z.object({ date: LocalDateString, time: LocalTimeOfDay }),
  localUntil: z.object({ date: LocalDateString, time: LocalTimeOfDay }),
  reason: BlockReason,
  note: z.string().nullable(),
  createdBy: z.uuid().nullable(),
  version: z.int(),
  createdAt: Instant,
  updatedAt: Instant,
});
export type TableBlock = z.infer<typeof TableBlock>;

export const TableBlockList = z.object({ items: z.array(TableBlock) });
export type TableBlockList = z.infer<typeof TableBlockList>;

/** Blocks overlapping the local dates [from, to] (default: from the location's today). */
export const TableBlockQuery = z.strictObject({
  from: LocalDateString.optional(),
  to: LocalDateString.optional(),
  tableId: z.uuid().optional(),
});
export type TableBlockQuery = z.infer<typeof TableBlockQuery>;

// ---- the floor model ----

/** Everything the floor overview, the engine and the optimizer read in one call (acceptance 6). */
export const FloorQuery = z.strictObject({
  /** Blocks overlapping this local date (default: the location's today). */
  date: LocalDateString.optional(),
  includeArchived: Flag.optional(),
});
export type FloorQuery = z.infer<typeof FloorQuery>;

export const Floor = z.object({
  locationId: z.uuid(),
  timeZone: z.string(),
  date: LocalDateString,
  zones: z.array(Zone),
  tables: z.array(Table),
  combinations: z.array(Combination),
  blocks: z.array(TableBlock),
});
export type Floor = z.infer<typeof Floor>;

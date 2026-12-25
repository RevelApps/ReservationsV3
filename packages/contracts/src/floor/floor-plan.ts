import { z } from 'zod';
import { TableShape } from './floor.ts';

/**
 * The drawn floor plan of one location (FEAT-041; register DR-208): where each
 * table stands and what else is in the room. Drawn in the till; Book takes the
 * drawing over from a file and only shows it. Routes under
 * /orgs/{orgId}/locations/{locationId}:
 *   GET  /floor-plan                 reservation.read   the drawing (no plans = no drawing)
 *   POST /floor-plan/import/preview  settings.modify    what a file would link; writes nothing
 *   PUT  /floor-plan                 settings.modify    replaces the drawing with the previewed file
 *
 * A drawing never changes a table: seats, minimum, zone and online booking stay
 * Book's. A table is linked by its name only when that name occurs exactly once
 * on both sides; nothing is guessed and no table is ever created.
 */

/** The till's board: every position and size is in these units, from the top left. */
export const FLOOR_PLAN_BOARD = { width: 1410, height: 950 } as const;

export const FLOOR_PLAN_LIMITS = {
  plans: 30,
  /** Tables and other objects of all plans together (the request stays under the api's 100 kB). */
  objects: 500,
} as const;

const Coordinate = z.int().min(-5000).max(5000);
const Size = z.int().min(1).max(5000);
const Box = { left: Coordinate, top: Coordinate, width: Size, height: Size };

/**
 * Where a table of Book stands on a plan. The middle of the box is the middle of
 * the table; width and height are also its scale, as in the till: 100 is the
 * normal size for its shape and seats, so the box is not the drawn outline.
 */
export const FloorPlanTable = z.object({
  tableId: z.uuid(),
  ...Box,
  shape: TableShape,
  /** A rectangle that stands instead of lies. */
  turned: z.boolean(),
});
export type FloorPlanTable = z.infer<typeof FloorPlanTable>;

/** Anything else in the room (wall, bar, plant, text): shown only, never tapped. */
export const FloorPlanObject = z.object({
  ...Box,
  /** The till's own code for what it is (its ShapeType); a code Book does not know is not drawn. */
  shape: z.int().min(0).max(32_767),
  /** The till's backdrop: 8 none, 9 square, 10 round; 0 when it has none. */
  backdrop: z.int().min(0).max(32_767),
  /** Quarter turns, clockwise. */
  turn: z.int().min(0).max(3),
  /** The text of a label, a named area, a terrace or a free shape. */
  label: z.string().max(100).nullable(),
});
export type FloorPlanObject = z.infer<typeof FloorPlanObject>;

export const FloorPlan = z.object({
  id: z.uuid(),
  name: z.string(),
  sortOrder: z.int(),
  /** The floor's colour as the venue chose it (#rrggbb); null = the standard floor. */
  backgroundColour: z.string().nullable(),
  tables: z.array(FloorPlanTable),
  objects: z.array(FloorPlanObject),
});
export type FloorPlan = z.infer<typeof FloorPlan>;

export const FloorPlanSet = z.object({
  locationId: z.uuid(),
  /** Empty: this location has no drawing. */
  plans: z.array(FloorPlan),
  /** Live tables of Book that stand on no plan; the screen lists them, so no booking is out of sight. */
  unplacedTableIds: z.array(z.uuid()),
  importedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type FloorPlanSet = z.infer<typeof FloorPlanSet>;

// ---- taking the drawing over from the till ----

const TillNumber = z.number().min(-100_000).max(100_000);

/**
 * One object as the till answers it (`GET administration/layout/2`). Only the
 * fields the drawing needs; the browser leaves the others out and the server
 * ignores them.
 */
export const TillLayoutObject = z.object({
  /** 3 = deleted in the till. */
  IdOperationType: TillNumber.optional(),
  /** 1–6 with InteriorShapeType 0 is a table; walls, symbols and the rest have other codes. */
  Shape: TillNumber,
  InteriorShapeType: TillNumber.optional(),
  IdRotationSide: TillNumber.optional(),
  TableName: z.string().max(200).nullish(),
  PositionLeft: TillNumber,
  PositionTop: TillNumber,
  Width: TillNumber,
  Height: TillNumber,
});
export type TillLayoutObject = z.infer<typeof TillLayoutObject>;

export const TillLayoutFloor = z.object({
  IdOperationType: TillNumber.optional(),
  FloorName: z.string().max(200),
  DisplayOrder: TillNumber.optional(),
  /** 1 a picture on the till's server (not taken over), 2 a colour. */
  BackgroundType: TillNumber.nullish(),
  BackgroundData: z.string().max(500).nullish(),
  LayoutObjects: z.array(TillLayoutObject).max(FLOOR_PLAN_LIMITS.objects),
});
export type TillLayoutFloor = z.infer<typeof TillLayoutFloor>;

export const TillLayout = z.array(TillLayoutFloor).min(1).max(FLOOR_PLAN_LIMITS.plans);
export type TillLayout = z.infer<typeof TillLayout>;

export const PreviewFloorPlanRequest = z.strictObject({ layout: TillLayout });
export type PreviewFloorPlanRequest = z.infer<typeof PreviewFloorPlanRequest>;

/** Why a table of the till is not linked. */
export const FloorPlanMismatch = z.enum([
  /** Book has no live table with this name. */
  'not_in_book',
  /** The till has this name more than once. */
  'twice_in_till',
  /** Book has this name more than once. */
  'twice_in_book',
  /** The till has a table without a name. */
  'no_name',
]);
export type FloorPlanMismatch = z.infer<typeof FloorPlanMismatch>;

export const FloorPlanPreview = z.object({
  plans: z.array(
    z.object({
      name: z.string(),
      linked: z.int().min(0),
      objects: z.int().min(0),
      /** The plan has a picture as its floor; Book shows its standard floor instead. */
      pictureLeftOut: z.boolean(),
    }),
  ),
  linked: z.array(z.object({ tableId: z.uuid(), label: z.string(), plan: z.string() })),
  /** Tables of the till that are left out of the drawing, with the reason. */
  tillOnly: z.array(z.object({ label: z.string(), plan: z.string(), reason: FloorPlanMismatch })),
  /** Live tables of Book that get no place. */
  bookOnly: z.array(z.object({ tableId: z.uuid(), label: z.string() })),
  /** Whether this location already has a drawing, which saving replaces. */
  replaces: z.boolean(),
  /** Names this outcome; saving needs it back and refuses when anything changed since. */
  fingerprint: z.string(),
});
export type FloorPlanPreview = z.infer<typeof FloorPlanPreview>;

export const ReplaceFloorPlanRequest = z.strictObject({
  layout: TillLayout,
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
});
export type ReplaceFloorPlanRequest = z.infer<typeof ReplaceFloorPlanRequest>;

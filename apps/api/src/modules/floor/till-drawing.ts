import { createHash } from 'node:crypto';
import type {
  FloorPlanMismatch,
  FloorPlanObject,
  FloorPlanTable,
  TillLayout,
  TillLayoutFloor,
  TillLayoutObject,
} from '@guestit/contracts';

/**
 * Reading a drawing of the till (FEAT-041; register DR-208). Pure functions:
 * what is a table and what is furniture, which table of Book each table is, and
 * the plans that come out. A name links only when it occurs exactly once on
 * both sides. What does not link is reported, never guessed and never created.
 */

const DELETED = 3;
/** The till's hidden carrier of counter sales: on no screen, so not in the drawing. */
const COUNTER_CARRIER = 23;
/** The kinds whose name is a text on the drawing: free shape, area, terrace, label. Other names are internal. */
const WITH_TEXT: ReadonlySet<number> = new Set([11, 40, 41, 42]);
/** The till's name for a free shape nobody named. */
const UNNAMED = 'Default';
/** A colour the till stores when nobody chose one. */
const UNSET_COLOUR = '#252525';
const PICTURE = 1;
const COLOUR = 2;

const isDeleted = (thing: { IdOperationType?: number }) => thing.IdOperationType === DELETED;
/** The till's own rule: shapes 1–6, and no backdrop. A wall has no backdrop either, but another shape. */
const isTable = (o: TillLayoutObject) => (o.InteriorShapeType ?? 0) === 0 && o.Shape >= 1 && o.Shape <= 6;

const whole = (value: number, low: number, high: number) => Math.min(high, Math.max(low, Math.round(value)));
const boxOf = (o: TillLayoutObject) => ({
  left: whole(o.PositionLeft, -5000, 5000),
  top: whole(o.PositionTop, -5000, 5000),
  width: whole(o.Width, 1, 5000),
  height: whole(o.Height, 1, 5000),
});

/**
 * A table's box gives its centre, and its width and height are also a scale: 100 is the normal size of its shape and
 * seats. The till draws a table without a size at the normal size, so that is what it gets here, on the same centre.
 */
const NORMAL = 100;
const tableBox = (o: TillLayoutObject) => {
  const side = (position: number, size: number) =>
    size > 0 ? { position, size } : { position: position + size / 2 - NORMAL / 2, size: NORMAL };
  const x = side(o.PositionLeft, o.Width);
  const y = side(o.PositionTop, o.Height);
  return boxOf({ ...o, PositionLeft: x.position, Width: x.size, PositionTop: y.position, Height: y.size });
};

/** 2 round; 3 and 5 a lying rectangle, 4 and 6 a standing one; otherwise square. */
function tableShape(shape: number): Pick<FloorPlanTable, 'shape' | 'turned'> {
  if (shape === 2) return { shape: 'round', turned: false };
  if (shape === 3 || shape === 5) return { shape: 'rectangle', turned: false };
  if (shape === 4 || shape === 6) return { shape: 'rectangle', turned: true };
  return { shape: 'square', turned: false };
}

function objectOf(o: TillLayoutObject): FloorPlanObject | null {
  if (o.Shape === COUNTER_CARRIER || o.Shape < 0 || o.Width <= 0 || o.Height <= 0) return null;
  const text = (o.TableName ?? '').trim().slice(0, 100).trim();
  // The till counts quarter turns from 30.
  const turn = (o.IdRotationSide ?? 30) - 30;
  return {
    ...boxOf(o),
    shape: whole(o.Shape, 0, 32_767),
    backdrop: whole(o.InteriorShapeType ?? 0, 0, 32_767),
    turn: turn >= 0 && turn <= 3 ? Math.round(turn) : 0,
    label: WITH_TEXT.has(o.Shape) && text && text !== UNNAMED ? text : null,
  };
}

function backgroundOf(floor: TillLayoutFloor): string | null {
  const colour = (floor.BackgroundData ?? '').trim().toLowerCase();
  return floor.BackgroundType === COLOUR && /^#[0-9a-f]{6}$/.test(colour) && colour !== UNSET_COLOUR ? colour : null;
}

/** Names are compared without outer spaces and without capitals; nothing else is forgiven. */
const nameKey = (label: string) => label.trim().toLowerCase();

const countBy = (keys: readonly string[]) => {
  const count = new Map<string, number>();
  for (const key of keys) count.set(key, (count.get(key) ?? 0) + 1);
  return count;
};

export interface DrawnPlan {
  name: string;
  backgroundColour: string | null;
  pictureLeftOut: boolean;
  tables: FloorPlanTable[];
  objects: FloorPlanObject[];
}

export interface Drawing {
  plans: DrawnPlan[];
  linked: { tableId: string; label: string; plan: string }[];
  tillOnly: { label: string; plan: string; reason: FloorPlanMismatch }[];
  bookOnly: { tableId: string; label: string }[];
}

/** The drawing a till layout gives for these live tables of Book. */
export function drawingOf(layout: TillLayout, bookTables: readonly { id: string; label: string }[]): Drawing {
  const floors = layout
    .map((floor, index) => ({ floor, index }))
    .filter(({ floor }) => !isDeleted(floor))
    .sort((a, b) => (a.floor.DisplayOrder ?? 0) - (b.floor.DisplayOrder ?? 0) || a.index - b.index)
    .map(({ floor }, position) => ({
      floor,
      name: floor.FloorName.trim().slice(0, 100).trim() || String(position + 1),
      live: floor.LayoutObjects.filter((o) => !isDeleted(o)),
    }));

  const inTill = countBy(floors.flatMap(({ live }) => live.filter(isTable).map((o) => nameKey(o.TableName ?? ''))));
  const inBook = countBy(bookTables.map((table) => nameKey(table.label)));
  const byName = new Map(bookTables.map((table) => [nameKey(table.label), table]));

  const linked: Drawing['linked'] = [];
  const tillOnly: Drawing['tillOnly'] = [];
  const plans = floors.map(({ floor, name, live }): DrawnPlan => {
    const tables: FloorPlanTable[] = [];
    for (const o of live.filter(isTable)) {
      const label = (o.TableName ?? '').trim();
      const key = nameKey(label);
      const table = byName.get(key);
      const reason: FloorPlanMismatch | null = !key
        ? 'no_name'
        : (inTill.get(key) ?? 0) > 1
          ? 'twice_in_till'
          : !table
            ? 'not_in_book'
            : (inBook.get(key) ?? 0) > 1
              ? 'twice_in_book'
              : null;
      if (reason || !table) {
        tillOnly.push({ label, plan: name, reason: reason ?? 'not_in_book' });
        continue;
      }
      tables.push({ tableId: table.id, ...tableBox(o), ...tableShape(o.Shape) });
      linked.push({ tableId: table.id, label: table.label, plan: name });
    }
    return {
      name,
      backgroundColour: backgroundOf(floor),
      pictureLeftOut: floor.BackgroundType === PICTURE && Boolean(floor.BackgroundData?.trim()),
      tables,
      objects: live.filter((o) => !isTable(o)).flatMap((o) => objectOf(o) ?? []),
    };
  });

  const placed = new Set(linked.map((entry) => entry.tableId));
  return {
    plans,
    linked,
    tillOnly,
    bookOnly: bookTables.filter((table) => !placed.has(table.id)).map(({ id, label }) => ({ tableId: id, label })),
  };
}

/**
 * Names one outcome of a preview: the drawing, what stayed out, and the drawing
 * that is there now. Saving compares it, so nobody saves something else than
 * they saw: a table renamed meanwhile, or a colleague's newer drawing.
 */
export function drawingFingerprint(drawing: Drawing, currentPlanIds: readonly string[]): string {
  return createHash('sha256')
    .update(JSON.stringify([drawing, [...currentPlanIds].sort()]))
    .digest('hex');
}

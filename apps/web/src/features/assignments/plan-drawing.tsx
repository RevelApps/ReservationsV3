import type { FloorPlan, FloorPlanObject, FloorPlanTable } from '@guestit/contracts';
import { FLOOR_PLAN_BOARD } from '@guestit/contracts';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { textOn } from '../reservations/block-colour';

/**
 * How the drawn floor plan looks (FEAT-041; register DR-208): the size of a
 * table on the screen, its chairs, and everything around the tables. The till
 * gives the table numbers and the layout; this drawing is Book's own and does
 * not follow the look of the till (product owner, 2026-12-24).
 */

export interface Stage {
  width: number;
  height: number;
}

/** A table on the screen, in pixels; left and top are its middle. */
export interface DrawnTable {
  tableId: string;
  left: number;
  top: number;
  width: number;
  height: number;
  round: boolean;
  chairs: Chair[];
}

/** A chair: its middle in % of the table, and which way it faces in degrees. */
export interface Chair {
  x: number;
  y: number;
  turn: number;
}

/** Chairs evenly around a round table; along the two long sides of the others, so a table for two has one on each side. */
export function chairsOf(seats: number, round: boolean, wide: boolean): Chair[] {
  const count = Math.min(seats, 16);
  if (round) {
    return Array.from({ length: count }, (_, i) => {
      const angle = (i / count) * 2 * Math.PI - Math.PI / 2;
      return {
        x: 50 + 50 * Math.cos(angle),
        y: 50 + 50 * Math.sin(angle),
        turn: Math.round((angle * 180) / Math.PI + 90),
      };
    });
  }
  const first = Math.ceil(count / 2);
  return Array.from({ length: count }, (_, i) => {
    const near = i < first;
    const along = near ? ((i + 0.5) / first) * 100 : ((i - first + 0.5) / (count - first)) * 100;
    if (wide) return near ? { x: along, y: 0, turn: 0 } : { x: along, y: 100, turn: 180 };
    return near ? { x: 0, y: along, turn: 270 } : { x: 100, y: along, turn: 90 };
  });
}

/** The room sizes were designed on; the tightest side sets the scale. */
const DESIGN: Stage = { width: 1240, height: 780 };
/** Room between two tables in pixels: side by side for their chairs, above each other for the time of who comes next. */
const APART = { x: 6, chair: 9, y: 28 };
/** The time of who comes next hangs below its table; the lowest row keeps room for it. */
const BELOW = 24;
/** Every table grows until it nearly touches a neighbour, and shrinks where it is crowded; never past these. */
const SMALLEST = 0.55;
const LARGEST = 1.5;

/** The normal size of a table for its seats, on the design size. */
export function normalSize(seats: number, shape: FloorPlanTable['shape']): [number, number] {
  if (shape === 'round') {
    const side = seats <= 2 ? 70 : seats <= 4 ? 88 : Math.min(170, 88 + (seats - 4) * 11);
    return [side, side];
  }
  if (seats <= 2) return [72, 68];
  if (seats <= 4) return [92, 80];
  return [Math.min(220, 92 + Math.ceil((seats - 4) / 2) * 34), 80];
}

export function drawTables(plan: FloorPlan, seatsOf: ReadonlyMap<string, number>, stage: Stage): DrawnTable[] {
  if (stage.width <= 0 || stage.height <= 0) return [];
  const scale = Math.min(1.7, Math.max(0.42, Math.min(stage.width / DESIGN.width, stage.height / DESIGN.height)));
  const placed = plan.tables.map((table) => {
    const seats = seatsOf.get(table.tableId) ?? 2;
    const round = table.shape === 'round';
    const [w, h] = normalSize(seats, table.shape);
    const size = [w * scale * (table.width / 100), h * scale * (table.height / 100)] as const;
    const [width, height] = table.turned ? [size[1], size[0]] : size;
    return {
      tableId: table.tableId,
      left: ((table.left + table.width / 2) / FLOOR_PLAN_BOARD.width) * stage.width,
      top: ((table.top + table.height / 2) / FLOOR_PLAN_BOARD.height) * stage.height,
      width,
      height,
      round,
      seats,
      // Chairs left and right: a round table, one that stands, and a table for two that is wider than it is high.
      sides: round ? seats > 1 : seats <= 2 ? width >= height : width < height,
    };
  });
  // Both tables of a pair stay within what that pair allows, so no two of them ever touch.
  const fit = placed.map(() => LARGEST);
  placed.forEach((a, i) => {
    placed.slice(i + 1).forEach((b, k) => {
      const gap = APART.x + (a.sides ? APART.chair : 0) + (b.sides ? APART.chair : 0);
      const beside = (Math.abs(a.left - b.left) - gap) / ((a.width + b.width) / 2);
      const above = (Math.abs(a.top - b.top) - APART.y) / ((a.height + b.height) / 2);
      const pair = Math.max(SMALLEST, beside, above);
      fit[i] = Math.min(fit[i]!, pair);
      fit[i + 1 + k] = Math.min(fit[i + 1 + k]!, pair);
    });
  });
  const inside = (middle: number, size: number, room: number) =>
    Math.round(Math.min(Math.max(middle, size / 2), Math.max(size / 2, room - size / 2)));
  return placed.map(({ sides, seats, ...table }, i) => {
    const width = Math.round(table.width * fit[i]!);
    const height = Math.round(table.height * fit[i]!);
    return {
      ...table,
      width,
      height,
      chairs: chairsOf(seats, table.round, !sides),
      left: inside(table.left, width, stage.width),
      top: inside(table.top, height, stage.height - BELOW),
    };
  });
}

/** The colour of the band: that of the planner, darkened until white text on it reads well (4.5:1). */
export function bandColour(hex: string): string {
  let colour = hex;
  while (textOn(colour) !== '#FFFFFF') {
    const darker = [1, 3, 5].map((at) => Math.floor(parseInt(colour.slice(at, at + 2), 16) * 0.95));
    colour = `#${darker.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  }
  return colour;
}

/** What the till's codes stand for; a code that is not here is not drawn. */
const KINDS: Readonly<Record<number, string>> = {
  11: 'area',
  21: 'wall',
  22: 'wall',
  25: 'plant',
  40: 'area',
  41: 'area',
  42: 'text',
  43: 'plant',
  44: 'plant',
  45: 'plant',
  46: 'wall',
  47: 'seat',
  48: 'seat',
  49: 'plant',
  50: 'tank',
};
/** Places in the building: a block with its name. */
const PLACES: Readonly<Record<number, string>> = {
  12: 'entrance',
  14: 'exit',
  15: 'kitchen',
  16: 'stairs',
  17: 'reception',
  18: 'bar',
  51: 'toilets',
};

const percent = (value: number, of: number) => `${(value / of) * 100}%`;

function boxOf(o: FloorPlanObject): CSSProperties {
  return {
    left: percent(o.left, FLOOR_PLAN_BOARD.width),
    top: percent(o.top, FLOOR_PLAN_BOARD.height),
    width: percent(o.width, FLOOR_PLAN_BOARD.width),
    height: percent(o.height, FLOOR_PLAN_BOARD.height),
  };
}

/** A plant stays round when the room is not as wide as the till's board: placed by its middle, width only. */
function plantOf(o: FloorPlanObject): CSSProperties {
  return {
    left: percent(o.left + o.width / 2, FLOOR_PLAN_BOARD.width),
    top: percent(o.top + o.height / 2, FLOOR_PLAN_BOARD.height),
    width: percent(o.width, FLOOR_PLAN_BOARD.width),
  };
}

/** Walls, plants, bar and texts: shown only, never tapped. */
export function PlanDecor({ plan }: { plan: FloorPlan }) {
  const { t } = useTranslation();
  return (
    <div className="fp-decor" aria-hidden="true">
      {plan.objects.map((o, i) => {
        const place = PLACES[o.shape];
        if (place) {
          return (
            <span key={i} className="fp-place" style={boxOf(o)}>
              {t(`floorPlan.place.${place}`)}
            </span>
          );
        }
        const kind = KINDS[o.shape];
        return kind ? (
          <span
            key={i}
            className={`fp-${kind}${o.backdrop === 10 ? ' round' : ''}`}
            style={kind === 'plant' ? plantOf(o) : boxOf(o)}
          >
            {o.label}
          </span>
        ) : null;
      })}
    </div>
  );
}

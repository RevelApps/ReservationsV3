import { TABLE_ATTRIBUTES, type TableAttribute } from '@guestit/contracts';

/**
 * The floor rules (block B10; PRODUCT-DECISIONS §4, §10; CAP-003, TABLE-009,
 * OPT-012). Pure functions, the one place the constraint engine (block B11),
 * reservations (block B13) and the optimizer read them from.
 */

export interface SeatCombination {
  id: string;
  tableIds: string[];
}

/**
 * The tables a booked seat occupies: a table occupies itself; a combination
 * occupies every table in its list and nothing else (acceptance 3).
 */
export function occupiedTables(seatId: string, combinations: readonly SeatCombination[]): string[] {
  const combination = combinations.find((candidate) => candidate.id === seatId);
  return combination ? [...combination.tableIds] : [seatId];
}

export interface Block {
  tableId: string;
  startsAt: Date;
  endsAt: Date;
}

/** Is the table out of service during any part of [from, to)? Blocks cover [startsAt, endsAt). */
export function isBlocked(tableId: string, from: Date, to: Date, blocks: readonly Block[]): boolean {
  return blocks.some(
    (block) =>
      block.tableId === tableId && block.startsAt.getTime() < to.getTime() && from.getTime() < block.endsAt.getTime(),
  );
}

/** Is a seat (table or combination) blocked: a combination is blocked when any of its tables is. */
export function isSeatBlocked(
  seatId: string,
  from: Date,
  to: Date,
  combinations: readonly SeatCombination[],
  blocks: readonly Block[],
): boolean {
  return occupiedTables(seatId, combinations).some((tableId) => isBlocked(tableId, from, to, blocks));
}

/** The attributes that are hard requirements when asked for (wheelchair); the rest are preferences. */
export const hardAttributes = (attributes: readonly TableAttribute[]): TableAttribute[] =>
  attributes.filter((attribute) => TABLE_ATTRIBUTES[attribute].hard);

/** Does a table satisfy every hard attribute the reservation requires? */
export const meetsRequirements = (table: readonly TableAttribute[], required: readonly TableAttribute[]): boolean =>
  hardAttributes(required).every((attribute) => table.includes(attribute));

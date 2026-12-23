import { createHash } from 'node:crypto';
import type { ServiceListSummary } from '@guestit/contracts';
import { ImportFileError } from './errors.ts';

/**
 * FEAT-040 (DR-200): Zenchef's printed service list (Service → ⋮ → "Afdrukken
 * lijst"), one day per PDF, read without the AI layer: Zenchef has no export of
 * reservations. The columns are found from the list's own heading row, and the
 * result counts only when it adds up to the totals Zenchef prints on the same
 * page (all guests, and the guests per arrival time). A list that does not add
 * up is refused as a whole, never imported in part.
 *
 * Nothing here logs or throws a value from the list.
 */

/** One piece of text on a PDF page; `y` grows upwards. */
export interface PdfItem {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
}

/** What a row of the list says beyond the import's columns; same order as the document's rows. */
export interface ServiceListRow {
  /** Minutes until the next booking at one of its tables; null when no booking follows that day. */
  maxDurationMin: number | null;
}

export interface ServiceList {
  summary: ServiceListSummary;
  header: string[];
  rows: string[][];
  details: ServiceListRow[];
}

/** The list was recognised but cannot be trusted: `totals` do not match, or the `layout` is not as known. */
export class ServiceListError extends ImportFileError {
  override readonly name = 'ServiceListError';
  constructor(readonly reason: 'totals' | 'layout') {
    super('unreadable');
  }
}

export const SERVICE_LIST_HEADER = [
  'Reserveringsnummer',
  'Datum',
  'Tijd',
  'Personen',
  'Naam',
  'Telefoon',
  'Tafel',
  'Status',
  'Opmerking',
] as const;

/** The page margin the table starts at; the columns' edges follow from it and the centred headings. */
const MARGIN = 24;
/** A row of one guest holding this many tables is the restaurant closing tables, not a booking. */
const BLOCKER_TABLES = 5;
const NOTE_MAX = 1000;

/**
 * Words of a remark that may be about health: such a remark is not copied (it
 * needs a lawful basis of its own); the reservation says to look it up.
 */
const HEALTH =
  /allerg|intoler|gluten|lactose|noten|pinda|c(?:o|oe)liak|coeliac|vega|veget|dieet|diëet|schaal|schelp|soja|zwanger|diabet|halal|kosher|koosjer|\bvis\b|melk|\bei\b|eieren|sesam|mosterd|selderij|histamine|fodmap|rolstoel|ziek|medic|diet|pregnan|nuts?\b|wheelchair/i;

type Column = 'time' | 'party' | 'guest' | 'table' | 'status' | 'created' | 'origin';
const HEADINGS: readonly [Column, RegExp][] = [
  ['time', /^Uur$/],
  ['party', /^Persone/],
  ['guest', /^Gast$/],
  ['table', /^Tafel$/],
  ['status', /^Status$/],
  ['created', /^Datum\s*•\s*Creatie$/],
  ['origin', /^Oorsprong$/],
];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

interface Row {
  y: number;
  time: string;
  cells: Partial<Record<Column, PdfItem[]>>;
  remark: string[];
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const middle = (item: PdfItem) => item.x + item.width / 2;

/** The cell's text lines, top to bottom. */
function linesOf(items: readonly PdfItem[] = []): string[] {
  const lines: { y: number; text: string }[] = [];
  for (const item of items) {
    const line = lines.at(-1);
    if (line && Math.abs(line.y - item.y) < 3) line.text += ` ${item.str}`;
    else lines.push({ y: item.y, text: item.str });
  }
  return lines.map((line) => line.text.trim());
}

/** Lines of one text again; Zenchef breaks a long word with a hyphen. */
function joinName(lines: readonly string[]): string {
  return lines.reduce((text, line) => {
    if (!text) return line;
    // "Jansen-" + "Smit" is a double name, "Vermeu-" + "len" one word.
    if (text.endsWith('-')) return /^\p{Lu}/u.test(line) ? text + line : text.slice(0, -1) + line;
    return `${text} ${line}`;
  }, '');
}

function tablesOf(lines: readonly string[]): string[] {
  return lines
    .reduce((text, line) => (text.endsWith('-') ? text.slice(0, -1) + line : text ? `${text} ${line}` : line), '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '' && name !== '-');
}

/** Null when the pages are not a Zenchef service list; throws ServiceListError when they are, but do not add up. */
export function readServiceList(pages: readonly (readonly PdfItem[])[]): ServiceList | null {
  const clean = pages.map((page) =>
    page.filter((item) => item.str.trim() !== '').map((item) => ({ ...item, str: item.str.trim() })),
  );
  const first = clean[0] ?? [];
  const hour = first.find((item) => item.str === 'Uur');
  if (!hour) return null;
  const headingRow = first.filter((item) => Math.abs(item.y - hour.y) < 9);
  const centres: number[] = [];
  for (const [, pattern] of HEADINGS) {
    const heading = headingRow.find((item) => pattern.test(item.str));
    if (!heading) return null;
    centres.push(middle(heading));
  }
  const above = first.filter((item) => item.y > hour.y + 9);
  const printedDate = above.map((item) => /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(item.str)).find((match) => match !== null);
  const total = above.map((item) => /Totaal aantal gasten\D*(\d+)$/.exec(item.str)).find((match) => match !== null);
  if (!printedDate || !total) return null;
  const date = `${printedDate[3]}-${printedDate[2]}-${printedDate[1]}`;

  // Each heading is centred in its column, so every right edge follows from the left one.
  const edges: number[] = [];
  let left = MARGIN;
  for (const centre of centres) {
    const right = 2 * centre - left;
    if (right <= left) throw new ServiceListError('layout');
    edges.push(right);
    left = right;
  }
  const columnOf = (item: PdfItem): Column => {
    const at = edges.findIndex((edge) => middle(item) < edge);
    return HEADINGS[at === -1 ? HEADINGS.length - 1 : at]![0];
  };

  // The guests per arrival time, as printed above the table.
  const printed = new Map<string, number>();
  for (const time of above.filter((item) => TIME.test(item.str))) {
    const count = above
      .filter((item) => /^\d+$/.test(item.str) && item.y < time.y && time.y - item.y < 25)
      .filter((item) => Math.abs(item.x - time.x) < 12)
      .sort((a, b) => Math.abs(a.x - time.x) - Math.abs(b.x - time.x))[0];
    if (!count) throw new ServiceListError('layout');
    printed.set(time.str, Number(count.str));
  }

  const rows: Row[] = [];
  for (const [index, page] of clean.entries()) {
    const items = index === 0 ? page.filter((item) => item.y < hour.y - 10) : page;
    const isBody = (item: PdfItem) => Math.abs(item.fontSize - hour.fontSize) < 1;
    const anchors = items.filter((item) => isBody(item) && columnOf(item) === 'time' && TIME.test(item.str));
    const onPage: Row[] = anchors
      .sort((a, b) => b.y - a.y)
      .map((item) => ({ y: item.y, time: item.str, cells: {}, remark: [] }));
    const used = new Set(anchors);
    const columns = new Map<Column, PdfItem[]>();
    const remarks: PdfItem[] = [];
    for (const item of items) {
      if (used.has(item)) continue;
      if (!isBody(item)) {
        if (item.fontSize < hour.fontSize) remarks.push(item);
        continue;
      }
      const column = columnOf(item);
      columns.set(column, [...(columns.get(column) ?? []), item]);
    }
    // A cell of several lines is centred on its row's time.
    for (const [column, list] of columns) {
      list.sort((a, b) => b.y - a.y || a.x - b.x);
      const cells: PdfItem[][] = [];
      for (const item of list) {
        const cell = cells.at(-1);
        if (cell && cell.at(-1)!.y - item.y < 14) cell.push(item);
        else cells.push([item]);
      }
      for (const cell of cells) {
        const centre = (cell[0]!.y + cell.at(-1)!.y) / 2;
        const row = onPage.find((candidate) => Math.abs(candidate.y - centre) < 4);
        if (!row || row.cells[column]) throw new ServiceListError('layout');
        row.cells[column] = cell;
      }
    }
    // A remark stands under its row; at the top of a page it belongs to the last row of the page before.
    for (const item of remarks.sort((a, b) => b.y - a.y || a.x - b.x)) {
      const row = onPage.filter((candidate) => candidate.y > item.y).at(-1) ?? rows.at(-1);
      if (!row) throw new ServiceListError('layout');
      row.remark.push(item.str);
    }
    rows.push(...onPage);
  }
  if (rows.length === 0) throw new ImportFileError('no_records');

  let checkRemarks = 0;
  const ids = new Map<string, number>();
  const read = rows.map((row) => {
    const partySize = Number(linesOf(row.cells.party).join(''));
    if (!Number.isInteger(partySize) || partySize < 1) throw new ServiceListError('layout');
    const guest = linesOf(row.cells.guest);
    const phoneAt = guest.findIndex((line) => line.startsWith('Telefoon:'));
    const name = joinName(phoneAt === -1 ? guest : guest.slice(0, phoneAt));
    const phone = (phoneAt === -1 ? '' : guest.slice(phoneAt).join('')).replace('Telefoon:', '').replace(/[\s-]/g, '');
    const tables = tablesOf(linesOf(row.cells.table));
    const created = linesOf(row.cells.created).join(' ');
    if (!/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(created)) throw new ServiceListError('layout');
    // The list has no reservation number: the moment it was made, the name and the phone identify the booking.
    const hash = createHash('sha256').update([created, name, phone].join('|')).digest('hex').slice(0, 16);
    const seen = (ids.get(hash) ?? 0) + 1;
    ids.set(hash, seen);
    const status = linesOf(row.cells.status).join(' ');
    const blocker = partySize === 1 && tables.length >= BLOCKER_TABLES;
    const remark = row.remark
      .filter((text) => text !== 'Opmerkingen van gast')
      .join(' ')
      .trim();
    const note: string[] = [];
    if (tables.length > 1) note.push(`Tafels in Zenchef: ${tables.join(', ')}`);
    if (remark && !blocker) {
      if (HEALTH.test(remark)) {
        checkRemarks += 1;
        note.push('Let op: opmerking in Zenchef nalopen');
      } else note.push(`Gast: ${remark}`);
    }
    return {
      time: row.time,
      partySize,
      tables,
      blocker,
      values: [
        `zc-${hash}${seen > 1 ? `-${seen}` : ''}`,
        date,
        row.time,
        String(partySize),
        name,
        phone,
        tables.length === 1 ? tables[0]! : '',
        // Another word stays as it is: the dry run asks what it means, it is never guessed.
        status === 'Bevestigd' ? 'confirmed' : status,
        note.join(' | ').slice(0, NOTE_MAX),
      ],
    };
  });

  const perTime = new Map<string, number>();
  for (const row of read) perTime.set(row.time, (perTime.get(row.time) ?? 0) + row.partySize);
  const guests = read.reduce((sum, row) => sum + row.partySize, 0);
  const sameTimes = [...new Set([...printed.keys(), ...perTime.keys()])].every(
    (time) => (printed.get(time) ?? 0) === (perTime.get(time) ?? 0),
  );
  if (guests !== Number(total[1]) || !sameTimes) throw new ServiceListError('totals');

  const bookings = read.filter((row) => !row.blocker);
  if (bookings.length === 0) throw new ImportFileError('no_records');
  return {
    summary: {
      platform: 'Zenchef',
      date,
      reservations: bookings.length,
      guests: bookings.reduce((sum, row) => sum + row.partySize, 0),
      printedGuests: guests,
      severalTables: bookings.filter((row) => row.tables.length > 1).length,
      checkRemarks,
      blockers: read.filter((row) => row.blocker).map((row) => ({ time: row.time, tables: row.tables.length })),
    },
    header: [...SERVICE_LIST_HEADER],
    rows: bookings.map((row) => row.values),
    details: bookings.map((row) => {
      const own = new Set(row.tables);
      const gaps = read
        .filter((other) => other !== row && other.tables.some((table) => own.has(table)))
        .map((other) => minutesOf(other.time) - minutesOf(row.time))
        .filter((gap) => gap > 0);
      return { maxDurationMin: gaps.length > 0 ? Math.min(...gaps) : null };
    }),
  };
}

import { IMPORT_CATEGORIES, IMPORTABLE_CATEGORIES, type ImportCategory, type TargetField } from '@guestit/contracts';

/**
 * The kinds of data in a file (FEAT-025; DR-164 g; pure). Guests and
 * reservations follow from the mapping; restaurant configuration from the
 * columns and the sheet or table name — a file of tables (a table name with
 * seats and no date), zones, opening hours (a weekday with opening and
 * closing times) or reservation types. The AI layer's recognition adds its
 * own. Configuration is reported as found, never imported in this version.
 * A heuristic that only informs: nothing is refused or written because of it.
 */
const words = (list: string) => list.split(' ');
const TABLE = words('tafel tafels tafelnummer tafelnaam table tables tablename tablenumber tisch tische');
const SEATS = words(
  'stoelen zitplaatsen plaatsen capaciteit capacity seats covers minguests maxguests min max personenmax',
);
const ZONE = words('zone zones ruimte ruimtes area areas sectie section bereich');
const WEEKDAY = words('dag weekdag day weekday wochentag jour');
const OPENS = words('open opent opening van vanaf from opens start begin geopend');
const CLOSES = words('dicht sluit sluiting tot until to closes close end eind gesloten');
const TYPE = words('type reserveringstype arrangement arrangementen reservationtype bookingtype experience');
const DURATION = words('duur duurmin duurminuten duration durationmin minuten minutes lengte');
const DATE = words('datum date tijdstip datetime aankomst arrival');

/** Lower case, letters and digits only. */
const plain = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const has = (columns: readonly string[], list: readonly string[]) => columns.some((c) => list.includes(c));
const named = (part: string, list: readonly string[]) => list.includes(part);

export function categoriesOf(
  header: readonly string[],
  part: string | null,
  mapped: readonly TargetField[],
  recognised: readonly ImportCategory[] = [],
): { found: ImportCategory[]; notImported: ImportCategory[] } {
  const columns = header.map(plain);
  const name = part
    ? plain(
        part
          .split('›')
          .at(-1)!
          .replace(/\.[a-z0-9]+$/i, ''),
      )
    : '';
  const found = new Set<ImportCategory>(recognised);
  if (mapped.some((field) => field.startsWith('guest.'))) found.add('guests');
  if (mapped.some((field) => field.startsWith('reservation.'))) found.add('reservations');
  const dated = has(columns, DATE);
  if ((has(columns, TABLE) && has(columns, SEATS) && !dated) || named(name, TABLE)) found.add('tables');
  if ((has(columns, ZONE) && !dated && !has(columns, TABLE) && columns.length <= 4) || named(name, ZONE)) {
    found.add('zones');
  }
  if (
    (has(columns, WEEKDAY) && has(columns, OPENS) && has(columns, CLOSES)) ||
    name === 'openingstijden' ||
    name === 'openinghours'
  ) {
    found.add('opening_hours');
  }
  if ((has(columns, TYPE) && has(columns, DURATION) && !dated) || named(name, TYPE)) found.add('reservation_types');
  const ordered = IMPORT_CATEGORIES.filter((category) => found.has(category));
  return {
    found: ordered,
    notImported: ordered.filter((category) => category !== 'other' && !IMPORTABLE_CATEGORIES.includes(category)),
  };
}

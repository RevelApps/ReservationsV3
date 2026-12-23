import { type AiSourceRecognition, MULTI_COLUMN_FIELDS, type TargetField, type ValueMapping } from '@guestit/contracts';
import type { ColumnChoice } from './mapping.ts';
import { valueKey } from './normalise.ts';
import { SERVICE_LIST_HEADER } from './zenchef-service-list.ts';

/**
 * The deterministic header pass (DR-194). Known column names of a source's
 * export get their field without any AI: it runs when the AI is off as well,
 * before the simulated dictionary and before an AI answer's own choice for
 * that column is weighed. Only exact names (compared as `valueKey`) and one
 * prefix ("Bookings number <location>") are known; a column it does not know
 * is left to the AI layer or the person. A proposal like any other: the
 * person reviews and saves the mapping.
 */

/** The 32 columns of a Zenchef guest export, in its order; "Bookings number" is followed by the location's name. */
export const ZENCHEF_GUEST_EXPORT_HEADERS: readonly string[] = [
  'First Name',
  'Last Name',
  'Civility',
  'Email',
  'Phone',
  'Country',
  'Guest Status',
  'Email optin market',
  'Registration date optin mail',
  'SMS optin market',
  'Registration date optin SMS',
  'Mail optin review',
  'Registration date optin review mail',
  'SMS optin review',
  'Registration date optin review SMS',
  'Company',
  'Professional email',
  'Professional phone',
  'Birthdate',
  'Address',
  'City',
  'Zip',
  'Lang',
  'Has no show',
  'Is blacklisted',
  'Allergies notes',
  'Allergies tags',
  'Guest notes',
  'Guest tags',
  'Bookings number',
  'Updated at',
  'Created at',
];

/** Exact column names (as `valueKey`) of guest exports and their field. */
const KNOWN_HEADERS: Readonly<Record<string, TargetField>> = {
  firstname: 'guest.firstName',
  lastname: 'guest.lastName',
  civility: 'guest.salutation',
  email: 'guest.email',
  phone: 'guest.phone',
  country: 'guest.country',
  gueststatus: 'guest.status',
  emailoptinmarket: 'guest.marketingConsent',
  registrationdateoptinmail: 'guest.marketingConsentAt',
  smsoptinmarket: 'guest.smsConsent',
  registrationdateoptinsms: 'guest.smsConsentAt',
  mailoptinreview: 'guest.reviewEmailConsent',
  emailoptinreview: 'guest.reviewEmailConsent',
  registrationdateoptinreviewmail: 'guest.reviewEmailConsentAt',
  smsoptinreview: 'guest.reviewSmsConsent',
  registrationdateoptinreviewsms: 'guest.reviewSmsConsentAt',
  company: 'guest.companyName',
  professionalemail: 'guest.emailAlt',
  professionalphone: 'guest.phoneAlt',
  birthdate: 'guest.birthday',
  address: 'guest.addressLine',
  city: 'guest.town',
  zip: 'guest.postalCode',
  lang: 'guest.language',
  hasnoshow: 'guest.importedNoShow',
  isblacklisted: 'guest.blocked',
  allergiesnotes: 'guest.allergyText',
  allergiestags: 'guest.allergens',
  guestnotes: 'guest.notes',
  guesttags: 'guest.tags',
  updatedat: 'guest.lastActivityAt',
  customersince: 'guest.customerSince',
};

/** "Created at" is the guest's own date in a guest file only; in a reservations file it is the booking's. */
const GUEST_FILE_ONLY: Readonly<Record<string, TargetField>> = { createdat: 'guest.customerSince' };

/** The prefix of a per-location count; the rest of the name is the location's (never a fixed name). */
const BOOKINGS_PREFIX = 'bookingsnumber';

/**
 * The column names (as `valueKey`) of a reservation's date, time and party
 * size: a file with one of them holds reservations. The simulated dictionary
 * (`ai.ts`) uses the same words.
 */
export const RESERVATION_CORE_WORDS = {
  date: ['datum', 'date', 'reserveringsdatum', 'bookingdate', 'reservationdate', 'dag', 'day'],
  time: ['tijd', 'time', 'aanvang', 'starttijd', 'starttime', 'arrival', 'aankomst', 'aankomsttijd'],
  partySize: [
    'personen',
    'aantalpersonen',
    'pax',
    'covers',
    'partysize',
    'gasten',
    'guests',
    'persons',
    'aantal',
    'people',
  ],
} as const;
const CORE = new Set<string>(Object.values(RESERVATION_CORE_WORDS).flat());

const RATIONALE = 'A known column name of a guest export.';

/** DR-194: whether a column is a "Bookings number <location>" column of a guest export. */
export function isBookingsColumn(name: string): boolean {
  return valueKey(name).startsWith(BOOKINGS_PREFIX);
}

/** DR-194 (Codex review, point 4): why a bookings column of another location is not imported. */
export const OTHER_LOCATION_RATIONALE = 'The bookings at another location: not imported into this location.';

/** A location name as compared: Unicode NFC, trimmed, inner spaces single, case ignored (accents and punctuation count). */
const locationKey = (name: string) => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');

/**
 * DR-194 (Codex review, point 4): whether a "Bookings number <location>"
 * column names the import's own location, by its exact name (only case and
 * spacing are ignored, so two locations whose names differ in an accent or a
 * sign never share a column). False without a location name.
 */
export function isOwnBookingsColumn(name: string, locationName: string | null): boolean {
  const suffix = /^\s*bookings\s+number\s+(.+)$/iu.exec(name.normalize('NFC'))?.[1];
  if (!suffix || !locationName || locationKey(locationName) === '') return false;
  return locationKey(suffix) === locationKey(locationName);
}

/** DR-194 (Codex delta review, point 2): why the own location's bookings column is not imported. */
export const AMBIGUOUS_LOCATION_RATIONALE =
  'Another location of the organisation has the same name: the bookings are not imported (no guess).';

const OWN_LOCATION_RATIONALE = "The bookings at this location (the column names the location's exact name).";

/**
 * DR-194 (lead decision D1, 2026-12-20): whether a bookings column is not the
 * import's own location's: another location's, or the own name when another
 * location of the organisation has that name too. Such a column can only be
 * ignored; no field takes it, also not by hand.
 */
export function isOtherLocationColumn(
  name: string,
  location: { name: string | null; others: readonly string[] },
): boolean {
  if (!isBookingsColumn(name)) return false;
  if (!isOwnBookingsColumn(name, location.name)) return true;
  return location.others.some((other) => locationKey(other) === locationKey(location.name!));
}

/**
 * DR-194 (Codex review of e960dd01, point 4; Codex delta review of ff79e6be,
 * points 1 and 2): the bookings columns, recomputed for the import's own
 * location whatever proposed them (the header pass, the AI, or a template the
 * organisation learned at another location). The column naming this location
 * is the count; every other bookings column is not imported, never a note.
 * When another location of the organisation has the same name (compared as
 * isOwnBookingsColumn does), no column is the count: `ambiguous` says how many
 * columns were left out for that reason. Value mappings of a column left out
 * go with it; one column per field.
 */
export function bookingsForLocation(
  proposal: { choices: readonly ColumnChoice[]; valueMappings: readonly ValueMapping[] },
  location: { name: string | null; others: readonly string[] },
): { choices: ColumnChoice[]; valueMappings: ValueMapping[]; ambiguous: number } {
  const twin =
    location.name !== null && location.others.some((other) => locationKey(other) === locationKey(location.name!));
  const own = proposal.choices
    .filter(
      (choice) => isBookingsColumn(choice.sourceColumn) && isOwnBookingsColumn(choice.sourceColumn, location.name),
    )
    .map((choice) => choice.sourceColumn);
  const count = twin ? null : (own[0] ?? null);
  const dropped = new Set<string>();
  let ambiguousOthers = 0;
  const choices = proposal.choices.map((choice): ColumnChoice => {
    const column = choice.sourceColumn;
    if (column === count) {
      return {
        sourceColumn: column,
        targetField: 'guest.importedBookings',
        confidence: 0.95,
        rationale: OWN_LOCATION_RATIONALE,
      };
    }
    if (isBookingsColumn(column)) {
      dropped.add(column);
      const rationale = twin && own.includes(column) ? AMBIGUOUS_LOCATION_RATIONALE : OTHER_LOCATION_RATIONALE;
      return { sourceColumn: column, targetField: null, confidence: null, rationale };
    }
    // Codex review of 851bf2b8, point 2: with a twin name no other column is this location's count either.
    if (twin && choice.targetField === 'guest.importedBookings') {
      dropped.add(column);
      ambiguousOthers += 1;
      return { sourceColumn: column, targetField: null, confidence: null, rationale: AMBIGUOUS_LOCATION_RATIONALE };
    }
    if (count !== null && choice.targetField === 'guest.importedBookings') {
      dropped.add(column);
      return { sourceColumn: column, targetField: null, confidence: null, rationale: null };
    }
    return choice;
  });
  return {
    choices,
    valueMappings: proposal.valueMappings.filter((mapping) => !dropped.has(mapping.sourceColumn)),
    ambiguous: twin ? own.length + ambiguousOthers : 0,
  };
}

/**
 * The field of every column this pass knows, else null. Each field once.
 * DR-194 (Codex review, point 4): only the "Bookings number <location>"
 * column naming the import's own location (its exact name, as valueKey) is
 * the count; a column of another location is not imported (never the count,
 * never a line in the organisation-wide notes), also when it is the only one.
 */
export function dictionaryChoices(header: readonly string[], options: { locationName: string | null }): ColumnChoice[] {
  const keys = header.map((name) => valueKey(name));
  const reservations = keys.some((key) => CORE.has(key));
  const bookings = keys.flatMap((key, i) => (key.startsWith(BOOKINGS_PREFIX) ? [i] : []));
  const countColumn = bookings.find((i) => isOwnBookingsColumn(header[i]!, options.locationName));
  const taken = new Set<TargetField>();
  return header.map((sourceColumn, i) => {
    const key = keys[i]!;
    let field: TargetField | null = KNOWN_HEADERS[key] ?? (reservations ? null : (GUEST_FILE_ONLY[key] ?? null));
    if (bookings.includes(i) && i !== countColumn) {
      return { sourceColumn, targetField: null, confidence: null, rationale: OTHER_LOCATION_RATIONALE };
    }
    if (bookings.includes(i)) field = 'guest.importedBookings';
    if (field && taken.has(field) && !MULTI_COLUMN_FIELDS.includes(field)) field = null;
    if (!field) return { sourceColumn, targetField: null, confidence: null, rationale: null };
    taken.add(field);
    return { sourceColumn, targetField: field, confidence: 0.95, rationale: RATIONALE };
  });
}

/** DR-194: at least this many of the 32 columns make a file a Zenchef guest export. */
const ZENCHEF_MIN_COLUMNS = 24;

/**
 * DR-194: the source system, recognised from the column names alone (no AI):
 * a file with most of the columns of a Zenchef guest export. Used when the AI
 * layer recognised none; it names the system of the imported history.
 */
export function recognisedSource(header: readonly string[]): AiSourceRecognition | null {
  const keys = new Set(header.map((name) => valueKey(name)));
  const known = ZENCHEF_GUEST_EXPORT_HEADERS.filter((name) => {
    const key = valueKey(name);
    return key === BOOKINGS_PREFIX ? [...keys].some((k) => k.startsWith(BOOKINGS_PREFIX)) : keys.has(key);
  }).length;
  if (known < ZENCHEF_MIN_COLUMNS) return null;
  return {
    platform: 'Zenchef',
    confidence: Math.min(1, known / ZENCHEF_GUEST_EXPORT_HEADERS.length),
    evidence: [`${known} of the ${ZENCHEF_GUEST_EXPORT_HEADERS.length} column names of a Zenchef guest export`],
    ambiguities: [],
    categories: ['guests'],
  };
}

/**
 * DR-194 (l), Alex 2026-12-21: the standard Zenchef guest export, recognised
 * by its header alone: exactly the 32 columns (case and spacing aside, in any
 * order), each once, with one "Bookings number <location>" column. Such a file
 * is mapped by the built-in template (`dictionaryChoices`) without any AI call,
 * also when the AI is on, and before a template the organisation learned.
 */
export function isZenchefGuestExport(header: readonly string[]): boolean {
  if (header.length !== ZENCHEF_GUEST_EXPORT_HEADERS.length) return false;
  // Codex review of 8f0b72f4, point 2: the location is read from the name itself, in any script
  // (valueKey keeps Latin letters and digits only: "Bookings number Скопје" would lose it).
  // Codex delta review of f81cc1f3, point 1: the same words and spacing as isOwnBookingsColumn.
  const bookings = header.filter(
    (name) => isBookingsColumn(name) && locationKey(BOOKINGS_LOCATION.exec(name.normalize('NFC'))?.[1] ?? '') !== '',
  );
  if (bookings.length !== 1) return false;
  const rest = new Set(header.filter((name) => !isBookingsColumn(name)).map((name) => valueKey(name)));
  const expected = ZENCHEF_GUEST_EXPORT_HEADERS.map((name) => valueKey(name)).filter((key) => key !== BOOKINGS_PREFIX);
  return rest.size === expected.length && expected.every((key) => rest.has(key));
}

/** The location part of a "Bookings number <location>" column, read as isOwnBookingsColumn reads it. */
const BOOKINGS_LOCATION = /^\s*bookings\s+number\s+(.+)$/iu;

/** DR-194 (l): the name of the built-in template, in the audit and the source recognition (never a value). */
export const ZENCHEF_BUILTIN_TEMPLATE = 'zenchef-guest-export';

/** FEAT-039: the columns of a printed service list; the reader made them, so there is nothing to propose. */
const SERVICE_LIST_FIELDS: Record<(typeof SERVICE_LIST_HEADER)[number], TargetField> = {
  Reserveringsnummer: 'reservation.externalId',
  Datum: 'reservation.date',
  Tijd: 'reservation.time',
  Personen: 'reservation.partySize',
  Naam: 'guest.name',
  Telefoon: 'guest.phone',
  Tafel: 'reservation.areaOrTable',
  Status: 'reservation.status',
  Opmerking: 'reservation.note',
};

export function serviceListChoices(): ColumnChoice[] {
  return SERVICE_LIST_HEADER.map((sourceColumn) => ({
    sourceColumn,
    targetField: SERVICE_LIST_FIELDS[sourceColumn],
    confidence: 1,
    rationale: 'A column of the printed service list.',
  }));
}

/** DR-194: what a Zenchef export writes in an empty cell (an apostrophe and a dash). */
export const ZENCHEF_EMPTY_MARKER = "'-";

/**
 * DR-194: the cell as the import reads it, trimmed; in a Zenchef guest export
 * (recognisedSource) its empty marker "'-" is an empty cell in every column:
 * no value, no notice, no sample. Elsewhere "'-" stays a value.
 */
export function cellReader(header: readonly string[]): (cell: string | undefined) => string {
  const zenchef = recognisedSource(header) !== null;
  return (cell) => {
    const value = (cell ?? '').trim();
    return zenchef && value === ZENCHEF_EMPTY_MARKER ? '' : value;
  };
}

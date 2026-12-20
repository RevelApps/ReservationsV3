import { type AiSourceRecognition, MULTI_COLUMN_FIELDS, type TargetField } from '@guestit/contracts';
import type { ColumnChoice } from './mapping.ts';
import { valueKey } from './normalise.ts';

/**
 * The deterministic header pass (DR-192). Known column names of a source's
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

/**
 * The field of every column this pass knows, else null. Each field once,
 * except the note-line field: of several "Bookings number <location>"
 * columns, the one naming the import's location (or, when none does, none)
 * is the count and every other one becomes a note line, so nothing is lost.
 */
export function dictionaryChoices(
  header: readonly string[],
  options: { locationName: string | null },
): ColumnChoice[] {
  const keys = header.map((name) => valueKey(name));
  const reservations = keys.some((key) => CORE.has(key));
  const bookings = keys.flatMap((key, i) => (key.startsWith(BOOKINGS_PREFIX) ? [i] : []));
  const own = options.locationName ? valueKey(options.locationName) : null;
  const countColumn =
    bookings.length === 1
      ? bookings[0]
      : bookings.find((i) => own !== null && own !== '' && keys[i]!.slice(BOOKINGS_PREFIX.length) === own);
  const taken = new Set<TargetField>();
  return header.map((sourceColumn, i) => {
    const key = keys[i]!;
    let field: TargetField | null = KNOWN_HEADERS[key] ?? (reservations ? null : (GUEST_FILE_ONLY[key] ?? null));
    if (bookings.includes(i)) field = i === countColumn ? 'guest.importedBookings' : 'guest.noteField';
    if (field && taken.has(field) && !MULTI_COLUMN_FIELDS.includes(field)) field = null;
    if (!field) return { sourceColumn, targetField: null, confidence: null, rationale: null };
    taken.add(field);
    return { sourceColumn, targetField: field, confidence: 0.95, rationale: RATIONALE };
  });
}

/** DR-192: at least this many of the 32 columns make a file a Zenchef guest export. */
const ZENCHEF_MIN_COLUMNS = 24;

/**
 * DR-192: the source system, recognised from the column names alone (no AI):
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

/** DR-192: what a Zenchef export writes in an empty cell (an apostrophe and a dash). */
export const ZENCHEF_EMPTY_MARKER = "'-";

/**
 * DR-192: the cell as the import reads it, trimmed; in a Zenchef guest export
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

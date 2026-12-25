import {
  type Allergen,
  blockingIssues,
  type GUEST_RATINGS,
  GUEST_RATING_TAGS,
  IMPORT_NOTE_LIMITS,
  type InvoiceDetails,
  InvoiceDetailsInput,
  normaliseInvoiceDetails,
  type RESERVATION_STATUSES,
  type RowIssue,
  TARGET_FIELDS,
  type TargetField,
  type ValueMappedField,
  type ValueMapping,
} from '@guestit/contracts';
import { cellReader, recognisedSource } from './dictionary.ts';
import { isPhoneCountry } from '../guests/identity-keys.ts';
import { countryCode, normaliseDateTime, normaliseField, valueMapsOf } from './normalise.ts';
import type { SourceDocument } from './source.ts';

/**
 * Reading every row of an import with the mapping in force (block B24;
 * IMPORT-PIPELINE "Validation and duplicates"). Pure: no database, no clock.
 * Each value goes through the same normalisation the sample check of block
 * B23 used, so a row passes or fails for the same reasons the mapping review
 * showed.
 */

/** One column → field pair of the mapping in force. */
export interface MappedColumn {
  sourceColumn: string;
  targetField: TargetField;
}

type Status = (typeof RESERVATION_STATUSES)[number];

/**
 * DR-189: the visit-frequency labels Zenchef computes and exports as tags
 * (Dutch interface). They describe the source's own visit count, not
 * something staff chose, and would go stale: an imported tag list never
 * carries them, whoever mapped the column. Compared ignoring case and spaces.
 * Only the Dutch labels: no English, French or German ones are known from
 * our own documents or tests.
 */
export const ZENCHEF_COMPUTED_TAGS: readonly string[] = [
  'Nieuw',
  'Recent',
  'Regelmatig',
  'Zeer regelmatig',
  'Vaste gast',
  'Te reactiveren',
  'Verloren',
];
const COMPUTED_TAG_KEYS = new Set(ZENCHEF_COMPUTED_TAGS.map((tag) => tagKey(tag)));
function tagKey(tag: string): string {
  return tag.trim().replace(/\s+/g, ' ').toLowerCase();
}
/** Whether a tag is one of the source's computed labels (left out with the notice computed_value). */
export const isComputedTag = (tag: string) => COMPUTED_TAG_KEYS.has(tagKey(tag));

/**
 * DR-194 (l), Alex 2026-12-21: in a file recognised as a Zenchef export
 * (`recognisedSource`) also the English label and the untranslated code of an
 * English export. Only there (Codex review of 8f0b72f4, point 1): in any
 * other file "New" may be a label staff chose.
 */
export const ZENCHEF_EXPORT_COMPUTED_TAGS: readonly string[] = ['New', 'tags.new'];
const EXPORT_COMPUTED_TAG_KEYS = new Set(ZENCHEF_EXPORT_COMPUTED_TAGS.map((tag) => tagKey(tag)));
/** Whether a tag of a Zenchef export is one of its computed labels (the Dutch ones or the export's own). */
export const isExportComputedTag = (tag: string) => isComputedTag(tag) || EXPORT_COMPUTED_TAG_KEYS.has(tagKey(tag));

/**
 * DR-194 (l), Alex 2026-12-21: Zenchef writes its own labels into an export as
 * untranslated codes ("tags.<code>"). In a Zenchef export (`recognisedSource`;
 * elsewhere a tag stays a tag) a code never becomes a guest tag:
 * `tags.new` is a computed label (above), `tags.no_show` is the source's
 * no-show flag (`importedNoShow`), any other code is left out with the
 * notice ignored_value.
 */
export const ZENCHEF_NO_SHOW_TAG = 'tags.no_show';
const SOURCE_TAG_CODE = /^tags\.[a-z0-9_.-]+$/i;
export const isSourceTagCode = (tag: string) => SOURCE_TAG_CODE.test(tag.trim());

/**
 * DR-194 (l), Alex 2026-12-21: Zenchef's "Guest Status" is computed by
 * Zenchef from the number of visits (Normal 0, Good 1–2, Very good 3–8,
 * Excellent more than 8; staff cannot change it). Like the frequency labels it
 * would go stale: it is left out with the notice computed_value, never a tag.
 * Only in a Zenchef export (`recognisedSource`); elsewhere the rating of (b).
 */
export const ZENCHEF_COMPUTED_STATUSES: readonly string[] = [
  'Normal customer',
  'Good customer',
  'Very good customer',
  'Excellent customer',
];
const COMPUTED_STATUS_KEYS = new Set(ZENCHEF_COMPUTED_STATUSES.map((status) => tagKey(status)));
export const isComputedStatus = (status: string) => COMPUTED_STATUS_KEYS.has(tagKey(status));
/**
 * The ratings Zenchef computes from the visits, however the status is spelled
 * ("Excellent", "Good customer", ...): in a Zenchef export every one of them is
 * left out. "issue" is no visit count and stays the rating of (b).
 */
const ZENCHEF_COMPUTED_RATINGS: ReadonlySet<string> = new Set(['excellent', 'very_good', 'good', 'none']);
/**
 * Whether a status of a Zenchef export is one Zenchef computed: the file's own
 * value, read without the column's value mappings (Codex delta review of
 * ce009403, point 1): a computed "Excellent" mapped to "issue" is still left
 * out, an own "Preferred" mapped to "good" stays the rating.
 */
function isZenchefComputedStatus(raw: string, country: string): boolean {
  if (isComputedStatus(raw)) return true;
  const own = normaliseField('guest.status', raw, { country });
  return 'ok' in own && own.ok && ZENCHEF_COMPUTED_RATINGS.has(own.value);
}

/** DR-194 (l), Alex 2026-12-21: the name of a Zenchef guest with a contact but neither a name nor a company. */
export const UNKNOWN_GUEST_NAME = 'Onbekend';

/**
 * DR-189: optional guest fields whose unreadable value is left out with the
 * notice ignored_value instead of stopping the row. A date that can only be
 * read month first (12/31/1980) is unreadable: never read silently wrong.
 */
const LEFT_OUT_WHEN_UNREADABLE = new Set<TargetField>([
  'guest.country',
  'guest.birthday',
  'guest.lastActivityAt',
  // DR-194: the rest of a Zenchef guest export; a value that cannot be read is a notice, never an invalid row.
  'guest.customerSince',
  'guest.importedBookings',
  'guest.importedNoShow',
  'guest.reviewEmailConsent',
  'guest.reviewEmailConsentAt',
  'guest.reviewSmsConsent',
  'guest.reviewSmsConsentAt',
  // An unreadable block imports the guest as not blocked (never guessed); the notice counts it before the commit.
  'guest.blocked',
  // An unreadable consent records no consent, never a yes.
  'guest.marketingConsent',
  'guest.smsConsent',
]);

/**
 * Optional value-mapped guest fields: a value without a mapping is left out
 * with the notice ignored_value (the person may still map it and run the dry
 * run again). The reservation status stays a row error.
 */
const LEFT_OUT_WHEN_UNMAPPED = new Set<TargetField>(['guest.status', 'guest.salutation']);

/** DR-194: the longest allergy text an import stores (the database checks it); longer is left out, never cut. */
export const ALLERGY_TEXT_MAX = 2000;

/** The label of the dietary line an import adds to a new profile's notes (block B25). */
export const DIETARY_LABEL = 'Dieet/allergie:';

/** The lengths the guest's FEAT-023 columns allow (database CHECKs). */
const NAME_PART_MAX = { firstName: 100, lastName: 200, companyName: 200 } as const;

/** The normalised values of one row (stored as `import_record.normalised_json`). */
export interface RowValues {
  name: string | null;
  email: string | null;
  phone: string | null;
  language: string | null;
  tags: string[];
  notes: string | null;
  marketingConsent: boolean | null;
  /** DR-187: when the consent was given, as normalised (`YYYY-MM-DD HH:MM` local, or an ISO instant). */
  marketingConsentAt: string | null;
  /**
   * DR-187 (review 2026-12-19): the file's consent date could not be read. Not an issue that stops the row:
   * the consent is dated by the moment of the import, and the row gets the cause `consent_date_unreadable`.
   */
  marketingConsentAtUnreadable?: boolean;
  /** DR-189: the marketing-SMS opt-in and its date, read as the marketing consent above. */
  smsConsent?: boolean | null;
  smsConsentAt?: string | null;
  smsConsentAtUnreadable?: boolean;
  dietary: string | null;
  blocked: boolean | null;
  guestExternalId: string | null;
  /** DR-189: the FEAT-023 profile fields (a part too long for its column is left out; the full name keeps it). */
  salutation: string | null;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  /**
   * DR-194 (l), Alex 2026-12-21: a Zenchef guest without a name was given one:
   * its company's (`company`) or "Onbekend" (`unknown`, a contact without a
   * company). Counted in the preview; absent otherwise and in records stored before.
   */
  nameFrom?: 'company' | 'unknown';
  /**
   * DR-189: the source's last change of the guest, the last activity of a new
   * profile (`YYYY-MM-DD HH:MM` local, or an ISO instant).
   */
  lastActivityAt: string | null;
  /** DR-189 (part 2): ISO 3166-1 alpha-2. */
  country?: string | null;
  /** DR-189 (part 2): `MM-DD`, never a year. */
  birthday?: string | null;
  /** DR-189 (part 2): name and address from the address columns, a whole record or none. */
  invoiceDetails?: InvoiceDetails | null;
  /** DR-194: customer since (`YYYY-MM-DD HH:MM` local, or an ISO instant). Absent in records stored before. */
  customerSince?: string | null;
  /** DR-194: the source's own booking count at this location and its no-show flag, as given. */
  importedBookings?: number | null;
  importedNoShow?: boolean | null;
  /** DR-194: consent to review requests by e-mail and by SMS, with their dates, as the marketing consent. */
  reviewEmailConsent?: boolean | null;
  reviewEmailConsentAt?: string | null;
  reviewSmsConsent?: boolean | null;
  reviewSmsConsentAt?: string | null;
  /** DR-194 (D2): a review consent date that could not be read, as `marketingConsentAtUnreadable`. */
  reviewEmailConsentAtUnreadable?: boolean;
  reviewSmsConsentAtUnreadable?: boolean;
  /** DR-194: allergies (health data): EU allergen keys and free text (notes and tags outside the 14). */
  allergens?: Allergen[];
  /**
   * DR-194 (Codex review, point 2): the row had allergy or dietary values that
   * were left out when the file was read, as the dry run has no dietary
   * permission. Only this flag is kept, never the values.
   */
  dietarySkipped?: boolean;
  allergyText?: string | null;
  externalId: string | null;
  guestRef: string | null;
  date: string | null;
  time: string | null;
  partySize: number | null;
  status: Status | null;
  source: string | null;
  areaOrTable: string | null;
  durationMin: number | null;
  /** FEAT-040: the stay at most (the next booking at its table), from a printed service list. */
  maxDurationMin?: number | null;
  /** FEAT-040: name the table in the note when the reservation is imported without it. */
  keepTableName?: boolean;
  note: string | null;
  reservationTags: string[];
  cancelledAt: string | null;
  createdAt: string | null;
}

export interface ParsedRow {
  /** 1-based number of the record in the file (the header not counted). */
  rowNumber: number;
  values: RowValues;
  issues: RowIssue[];
  /** Values of a value-mapped field without a value mapping. */
  unmapped: { field: ValueMappedField; value: string }[];
  /**
   * DR-189: a second (professional) email or phone for a row without its own,
   * normalised. Never grouped or matched: `useAlternatives` fills it in only
   * when no other row and no live profile has it.
   */
  alternative: { email: string | null; phone: string | null };
  /**
   * DR-189 (review 2026-12-19, A1): every readable professional email and
   * phone of the row, also when it has its own. `useAlternatives` counts them
   * all, so an office address that one guest gives beside a private one is
   * still shared with the next guest who gives it.
   */
  professional?: { email: string | null; phone: string | null };
  /** The source status word when it was converted (statusConversions). */
  statusFrom: string | null;
  hasGuest: boolean;
  hasReservation: boolean;
  /**
   * DR-194 (l): the row is a guest of a Zenchef guest export (a guest file, no reservation): with a name
   * and without email and phone it still becomes a profile of its own (`contactlessGroups`).
   */
  zenchefGuest?: boolean;
  /** DR-189: the fields this row has a value for (to name a value that did not reach the guest). */
  given?: readonly TargetField[];
}

const EMPTY: RowValues = {
  name: null,
  email: null,
  phone: null,
  language: null,
  tags: [],
  notes: null,
  marketingConsent: null,
  marketingConsentAt: null,
  smsConsent: null,
  smsConsentAt: null,
  dietary: null,
  blocked: null,
  guestExternalId: null,
  salutation: null,
  firstName: null,
  lastName: null,
  companyName: null,
  lastActivityAt: null,
  country: null,
  birthday: null,
  invoiceDetails: null,
  customerSince: null,
  importedBookings: null,
  importedNoShow: null,
  reviewEmailConsent: null,
  reviewEmailConsentAt: null,
  reviewSmsConsent: null,
  reviewSmsConsentAt: null,
  allergens: [],
  allergyText: null,
  externalId: null,
  guestRef: null,
  date: null,
  time: null,
  partySize: null,
  status: null,
  source: null,
  areaOrTable: null,
  durationMin: null,
  note: null,
  reservationTags: [],
  cancelledAt: null,
  createdAt: null,
};

/** Which entities the mapping imports. */
export function entitiesOf(columns: readonly MappedColumn[]): { guest: boolean; reservation: boolean } {
  return {
    guest: columns.some((c) => TARGET_FIELDS[c.targetField].entity === 'guest'),
    reservation: columns.some((c) => TARGET_FIELDS[c.targetField].entity === 'reservation'),
  };
}

/** The most tags a guest profile holds (`guest_tags_check`; `Tags` in the guest contract). */
export const GUEST_TAG_LIMIT = 50;

export function parseRows(
  document: SourceDocument,
  columns: readonly MappedColumn[],
  valueMappings: readonly ValueMapping[],
  country: string,
  // DR-189 (review 2026-12-19, A5): whether the dietary line goes into a new profile's notes (dietary import on).
  options: { dietary?: boolean } = {},
): ParsedRow[] {
  const dietaryImported = options.dietary ?? true;
  const index = new Map(document.header.map((name, i) => [name, i]));
  const valueMaps = valueMapsOf(valueMappings);
  // DR-194: a Zenchef export's empty marker is an empty cell.
  const readCell = cellReader(document.header);
  const { guest: hasGuest, reservation: hasReservation } = entitiesOf(columns);
  // DR-194 (l): the rows of a Zenchef guest export (recognised by its columns, a guest file).
  // Codex review of 8f0b72f4, point 1: the export's own status, labels and codes only in a Zenchef export.
  const zenchefFile = recognisedSource(document.header) !== null;
  const zenchefGuests = hasGuest && !hasReservation && zenchefFile;
  // DR-213: a printed day list (FEAT-040) has no email; see the phone below.
  const printedList = document.serviceList !== undefined;
  const mappedFields = new Set(columns.map((c) => c.targetField));
  const countryColumn = columns.find((c) => c.targetField === 'guest.country');
  return document.rows.map((cells, i) => {
    const values: RowValues = { ...EMPTY, tags: [], reservationTags: [], allergens: [] };
    const allergyOther: string[] = [];
    let allergyNotes: string | null = null;
    const issues: RowIssue[] = [];
    const unmapped: ParsedRow['unmapped'] = [];
    let statusFrom: string | null = null;
    let firstName: string | null = null;
    let lastName: string | null = null;
    let ratingTag: string | null = null;
    // DR-189: the second email and phone count only for a row without its own (read after the loop).
    const given = new Set<TargetField>();
    // DR-194: an unreadable phone, as the file has it; decided after the loop, when the row's email is known.
    let unreadablePhone: string | null = null;
    // DR-194 (l), Alex 2026-12-21: as the phone, an unreadable email; decided after the loop, when the phone is known.
    let emailUnreadable = false;
    // DR-194 (l): the source's no-show code among the guest tags.
    let noShowTag = false;
    const alternative: Partial<Record<'guest.emailAlt' | 'guest.phoneAlt', string | null>> = {};
    // DR-189 (part 2): a phone without a country code is read in the row's country, else the organisation's.
    const cellOf = (column: MappedColumn) => readCell(cells[index.get(column.sourceColumn) ?? -1]);
    const ownCountry = countryColumn ? countryCode(cellOf(countryColumn)) : null;
    const rowCountry = ownCountry && isPhoneCountry(ownCountry) ? ownCountry : country;
    const address: Partial<Record<'guest.addressLine' | 'guest.postalCode' | 'guest.town', string>> = {};
    const noteLines: Record<'guest' | 'reservation', string[]> = { guest: [], reservation: [] };
    for (const column of columns) {
      const raw = cellOf(column);
      if (raw === '') continue;
      const field = column.targetField;
      given.add(field);
      // DR-194 (l), Alex 2026-12-21: Zenchef's computed guest status is left out, never a rating tag.
      if (field === 'guest.status' && zenchefFile && isZenchefComputedStatus(raw, rowCountry)) {
        issues.push({ field, code: 'computed_value' });
        continue;
      }
      const result = normaliseField(field, raw, { country: rowCountry, values: valueMaps.get(column.sourceColumn) });
      if (field === 'guest.emailAlt' || field === 'guest.phoneAlt') {
        alternative[field] = 'ok' in result && result.ok ? result.value : null;
        continue;
      }
      // DR-189: an unreadable country, birthday or last activity is left out; the row is imported without it.
      if (LEFT_OUT_WHEN_UNREADABLE.has(field) && 'ok' in result && !result.ok) {
        issues.push({ field, code: 'ignored_value' });
        // DR-194 (D2): a review yes with this date is dated by the import, with consent_date_unreadable as the
        // marketing ones; the notice above still counts the value (also without a yes).
        if (field === 'guest.reviewEmailConsentAt') values.reviewEmailConsentAtUnreadable = true;
        if (field === 'guest.reviewSmsConsentAt') values.reviewSmsConsentAtUnreadable = true;
        continue;
      }
      if ('unmapped' in result) {
        issues.push({ field, code: LEFT_OUT_WHEN_UNMAPPED.has(field) ? 'ignored_value' : 'unmapped_value' });
        unmapped.push({ field: field as ValueMappedField, value: raw });
        continue;
      }
      if (!result.ok) {
        // DR-187: an unreadable consent date never stops the row; the import moment dates the consent.
        if (field === 'guest.marketingConsentAt') values.marketingConsentAtUnreadable = true;
        else if (field === 'guest.smsConsentAt') values.smsConsentAtUnreadable = true;
        else if (field === 'guest.phone') unreadablePhone = raw;
        else if (field === 'guest.email') emailUnreadable = true;
        else issues.push({ field, code: 'invalid_value' });
        continue;
      }
      const value = result.value;
      switch (field) {
        case 'guest.name':
          values.name = value;
          break;
        case 'guest.firstName':
          firstName = value;
          break;
        case 'guest.lastName':
          lastName = value;
          break;
        case 'guest.email':
          values.email = value;
          break;
        case 'guest.phone':
          values.phone = value;
          break;
        case 'guest.language':
          values.language = value;
          break;
        case 'guest.tags': {
          // DR-189: the source's computed frequency labels are left out, with one notice for the row.
          // DR-194 (l): a source code is never a tag either; the no-show code is the source's no-show flag.
          const kept: string[] = [];
          let computed = false;
          let code = false;
          for (const tag of value.split(',')) {
            if (zenchefFile ? isExportComputedTag(tag) : isComputedTag(tag)) computed = true;
            else if (zenchefFile && tagKey(tag) === ZENCHEF_NO_SHOW_TAG) noShowTag = true;
            else if (zenchefFile && isSourceTagCode(tag)) code = true;
            else kept.push(tag);
          }
          values.tags = kept;
          if (computed) issues.push({ field, code: 'computed_value' });
          if (code) issues.push({ field, code: 'ignored_value' });
          break;
        }
        case 'guest.notes':
          values.notes = value;
          break;
        case 'guest.marketingConsent':
          values.marketingConsent = value === 'true';
          break;
        case 'guest.marketingConsentAt':
          values.marketingConsentAt = value;
          break;
        case 'guest.smsConsent':
          values.smsConsent = value === 'true';
          break;
        case 'guest.smsConsentAt':
          values.smsConsentAt = value;
          break;
        case 'guest.dietary':
          values.dietary = value;
          break;
        case 'guest.blocked':
          values.blocked = value === 'true';
          break;
        case 'guest.externalId':
          values.guestExternalId = value;
          break;
        case 'guest.salutation':
          // `none` (a value mapped to no salutation) imports none.
          values.salutation = value === 'none' ? null : value;
          break;
        case 'guest.companyName':
          if (value.length > NAME_PART_MAX.companyName) issues.push({ field, code: 'invalid_value' });
          else values.companyName = value;
          break;
        case 'guest.status':
          ratingTag = GUEST_RATING_TAGS[value as (typeof GUEST_RATINGS)[number]] ?? null;
          break;
        case 'guest.lastActivityAt':
          values.lastActivityAt = value;
          break;
        case 'guest.country':
          values.country = value;
          break;
        case 'guest.customerSince':
          values.customerSince = value;
          break;
        case 'guest.importedBookings':
          values.importedBookings = Number(value);
          break;
        case 'guest.importedNoShow':
          values.importedNoShow = value === 'true';
          break;
        case 'guest.reviewEmailConsent':
          values.reviewEmailConsent = value === 'true';
          break;
        case 'guest.reviewEmailConsentAt':
          values.reviewEmailConsentAt = value;
          break;
        case 'guest.reviewSmsConsent':
          values.reviewSmsConsent = value === 'true';
          break;
        case 'guest.reviewSmsConsentAt':
          values.reviewSmsConsentAt = value;
          break;
        case 'guest.allergens': {
          const read = JSON.parse(value) as { allergens: Allergen[]; other: string[] };
          for (const key of read.allergens) if (!values.allergens!.includes(key)) values.allergens!.push(key);
          allergyOther.push(...read.other);
          break;
        }
        case 'guest.allergyText':
          allergyNotes = value;
          break;
        case 'guest.birthday':
          values.birthday = value;
          break;
        case 'guest.addressLine':
        case 'guest.postalCode':
        case 'guest.town':
          address[field] = value;
          break;
        case 'guest.noteField':
          noteLines.guest.push(`${column.sourceColumn}: ${value}`);
          break;
        case 'reservation.noteField':
          noteLines.reservation.push(`${column.sourceColumn}: ${value}`);
          break;
        case 'reservation.externalId':
          values.externalId = value;
          break;
        case 'reservation.guestRef':
          values.guestRef = value;
          break;
        case 'reservation.date': {
          values.date = value;
          // A date-and-time column mapped to the date carries the time (missingFields).
          if (!mappedFields.has('reservation.time')) {
            const datetime = normaliseDateTime(raw);
            if (datetime && !datetime.endsWith('Z') && datetime.length >= 16) values.time = datetime.slice(11, 16);
          }
          break;
        }
        case 'reservation.time':
          values.time = value;
          break;
        case 'reservation.partySize':
          values.partySize = Number(value);
          break;
        case 'reservation.status':
          values.status = value as Status;
          if (raw.toLowerCase() !== value) statusFrom = raw;
          break;
        case 'reservation.source':
          values.source = value;
          break;
        case 'reservation.areaOrTable':
          values.areaOrTable = value;
          break;
        case 'reservation.durationMin':
          values.durationMin = Number(value);
          break;
        case 'reservation.note':
          values.note = value;
          break;
        case 'reservation.tags':
          values.reservationTags = value.split(',');
          break;
        case 'reservation.cancelledAt':
          values.cancelledAt = value;
          break;
        case 'reservation.noShow':
          if (value === 'true') values.status = 'no_show';
          break;
        case 'reservation.createdAt':
          values.createdAt = value;
          break;
      }
    }
    if (values.name === null && (firstName || lastName)) values.name = [firstName, lastName].filter(Boolean).join(' ');
    // DR-189: the parts are kept too, when they fit their columns (FEAT-023 limits).
    if (firstName && firstName.length <= NAME_PART_MAX.firstName) values.firstName = firstName;
    if (lastName && lastName.length <= NAME_PART_MAX.lastName) values.lastName = lastName;
    // DR-194 (l), Alex 2026-12-21: a Zenchef guest without a name takes its company's, else (with a contact of
    // its own) "Onbekend"; the preview counts both. A row with neither a name, a company nor a contact stays invalid.
    if (zenchefGuests && values.name === null) {
      if (values.companyName) {
        values.name = values.companyName;
        values.nameFrom = 'company';
      } else if (values.email || values.phone) {
        values.name = UNKNOWN_GUEST_NAME;
        values.nameFrom = 'unknown';
      }
    }
    // DR-194 (l): the source's no-show code is its no-show flag, never a tag.
    if (noShowTag) {
      values.importedNoShow = true;
      given.add('guest.importedNoShow');
    }
    // DR-189 (review 2026-12-19): a profile holds at most GUEST_TAG_LIMIT tags (guest_tags_check). The file's
    // own tags count once each; past the limit the first are kept and the row gets the notice tag_limit.
    values.tags = [...new Set(values.tags)];
    if (values.tags.length > GUEST_TAG_LIMIT) {
      values.tags = values.tags.slice(0, GUEST_TAG_LIMIT);
      issues.push({ field: 'guest.tags', code: 'tag_limit' });
    }
    if (ratingTag && !values.tags.includes(ratingTag)) {
      // DR-189 (review 2026-12-19, A4): the rating tag never takes the guest past the limit either.
      if (values.tags.length < GUEST_TAG_LIMIT) values.tags = [...values.tags, ratingTag];
      else issues.push({ field: 'guest.status', code: 'tag_limit' });
    }
    // DR-194: the allergy text is the notes, then the tags outside the 14 allergens; over the limit left out.
    // Codex delta review of ff79e6be, point 4: without the dietary permission a text over the limit is not
    // looked at either; it is counted as dietary_skipped below, like every other allergy value.
    const allergyGiven = Boolean(allergyNotes) || allergyOther.length > 0;
    if (allergyGiven && dietaryImported) {
      const text = [allergyNotes, allergyOther.join(', ')].filter(Boolean).join('\n');
      if (text.length <= ALLERGY_TEXT_MAX) values.allergyText = text;
      else issues.push({ field: 'guest.allergyText', code: 'too_long' });
    }
    // DR-194 (Codex review, point 2): without the dietary permission, allergy and dietary values are health data the
    // import may not keep: they are left out here, so they are stored nowhere (not in the normalised row either).
    if (!dietaryImported && (values.dietary || values.allergens?.length || values.allergyText || allergyGiven)) {
      values.dietary = null;
      values.allergens = [];
      values.allergyText = null;
      values.dietarySkipped = true;
    }
    // DR-189 (part 2): the address columns form the invoice details, whole or not at all.
    if (Object.keys(address).length > 0) {
      values.invoiceDetails = invoiceDetailsOf(values.companyName ?? values.name, address);
      if (!values.invoiceDetails) issues.push({ field: 'guest.addressLine', code: 'ignored_value' });
    }
    // DR-189 (part 2): note lines after the notes column, within the limit or not at all (never cut).
    // A new profile's notes also get the dietary line (when dietary import is on): its room is kept.
    const dietaryRoom = dietaryImported && values.dietary ? `\n${DIETARY_LABEL} ${values.dietary}`.length : 0;
    for (const [entity, key, field, reserved] of [
      ['guest', 'notes', 'guest.noteField', dietaryRoom],
      ['reservation', 'note', 'reservation.noteField', 0],
    ] as const) {
      if (noteLines[entity].length === 0) continue;
      const joined = [values[key], ...noteLines[entity]].filter(Boolean).join('\n');
      if (joined.length + reserved <= IMPORT_NOTE_LIMITS[entity]) values[key] = joined;
      else issues.push({ field, code: 'too_long' });
    }
    // DR-194 (lead, 2026-12-20): with a valid email of its own the row is imported without the unreadable phone
    // (a notice, counted); without one it stays invalid, as before. Guest and reservation files alike.
    // DR-194 (l), Alex 2026-12-21: the same for an unreadable email next to a readable phone of the row's own. In a
    // Zenchef guest export every guest with a name becomes a profile, also without a contact: there an unreadable
    // email or phone is always left out with the notice, never the row.
    // DR-213: nor does it drop a reservation of a printed day list. The booking is real and the list has no email to
    // fall back on, so what the list printed goes into the note, where staff can still read it.
    if (unreadablePhone !== null) {
      issues.push({
        field: 'guest.phone',
        code: values.email || zenchefGuests || printedList ? 'ignored_value' : 'invalid_value',
      });
      if (printedList) {
        const printed = `Telefoon in Zenchef: ${unreadablePhone}`;
        values.note = [printed, values.note].filter(Boolean).join(' | ').slice(0, IMPORT_NOTE_LIMITS.reservation);
      }
    }
    if (emailUnreadable) {
      issues.push({ field: 'guest.email', code: values.phone || zenchefGuests ? 'ignored_value' : 'invalid_value' });
    }
    // A row without its own email (phone) may use the second one; useAlternatives decides whether it is unique.
    const second: ParsedRow['alternative'] = { email: null, phone: null };
    const professional: ParsedRow['alternative'] = { email: null, phone: null };
    for (const [own, alt, key] of [
      ['guest.email', 'guest.emailAlt', 'email'],
      ['guest.phone', 'guest.phoneAlt', 'phone'],
    ] as const) {
      professional[key] = alternative[alt] ?? null;
      if (given.has(own) || !(alt in alternative)) {
        // Codex delta review of f81cc1f3, point 2: in a Zenchef guest export an unreadable professional contact
        // next to the guest's own is counted too (left out with the notice), never dropped without one.
        if (zenchefGuests && alt in alternative && !alternative[alt])
          issues.push({ field: alt, code: 'ignored_value' });
        continue;
      }
      const value = alternative[alt];
      if (value) second[key] = value;
      // Codex review of 8f0b72f4, point 3: in a Zenchef guest export left out like the guest's own (DR-194 l).
      else issues.push({ field: alt, code: zenchefGuests ? 'ignored_value' : 'invalid_value' });
    }
    if (hasReservation) {
      if (values.status === null) values.status = values.cancelledAt ? 'cancelled' : 'confirmed';
      for (const [field, value] of [
        ['reservation.date', values.date],
        ['reservation.time', values.time],
        ['reservation.partySize', values.partySize],
      ] as const) {
        if (value === null && !issues.some((issue) => issue.field === field)) {
          issues.push({ field, code: 'required_field' });
        }
      }
    }
    // A profile needs a name; a contact without email or phone stays on the reservation only.
    if (hasGuest && values.name === null && (values.email || values.phone || !hasReservation)) {
      if (!issues.some((issue) => issue.field === 'guest.name'))
        issues.push({ field: 'guest.name', code: 'required_field' });
    }
    return {
      rowNumber: i + 1,
      values,
      issues,
      unmapped,
      alternative: second,
      professional,
      statusFrom,
      hasGuest,
      hasReservation,
      ...(zenchefGuests ? { zenchefGuest: true } : {}),
      given: [...given],
    };
  });
}

/**
 * DR-189 (part 2): invoice details from the address columns: the name (the
 * company, else the guest) and the address "street\npostal code town". All
 * three parts and a name are needed, and the profile's own rules
 * (InvoiceDetailsInput) must pass; otherwise none, never half a record.
 */
export function invoiceDetailsOf(
  name: string | null,
  address: Partial<Record<'guest.addressLine' | 'guest.postalCode' | 'guest.town', string>>,
): InvoiceDetails | null {
  const street = address['guest.addressLine'];
  const postalCode = address['guest.postalCode'];
  const town = address['guest.town'];
  if (!name || !street || !postalCode || !town) return null;
  const parsed = InvoiceDetailsInput.safeParse({ name, address: `${street}\n${postalCode} ${town}` });
  return parsed.success ? normaliseInvoiceDetails(parsed.data) : null;
}

/**
 * DR-189: a second (professional) email or phone is often an office's,
 * shared by several guests. It never joins rows or matches a profile. The
 * guests of the file are first found from their own values (`groupRows`,
 * else the source customer id, else the row). A second value is filled in
 * only when (review 2026-12-19):
 * - no other guest of the file gives it, as its own or as a second value,
 *   counted over every row (also a row with its own value), and no live
 *   profile of the organisation has it (`taken`, the email keys and phones
 *   found); otherwise the notice `shared_value` (A1);
 * - the row has a name: a row without one makes no profile (it stays on the
 *   reservation), so its second value is left out with `ignored_value` (A3);
 * - no row of the same guest gives its own value, and it is the guest's first
 *   second value in the file; otherwise `not_filled`, as the guest has
 *   another value (A2).
 * So it is unique and a guest keeps one value: grouping after it finds the
 * same guests. Runs before `groupRows`; changes the rows in place.
 */
export function useAlternatives(
  rows: ParsedRow[],
  taken: { emails: ReadonlySet<string>; phones: ReadonlySet<string> },
  threshold = 3,
): void {
  const groups = groupRows(rows, threshold);
  // Codex review of ea0d5ecf, point 1: by source identity first. Rows the grouping joins (the same phone, no
  // own email) may still be two source customers, and then they are two holders of a shared value.
  const guestOf = rows.map((row, i) => {
    const customer = row.values.guestExternalId ?? row.values.guestRef;
    return customer ? `c:${customer}` : (groups[i] ?? `r${i}`);
  });
  for (const [key, field] of [
    ['email', 'guest.emailAlt'],
    ['phone', 'guest.phoneAlt'],
  ] as const) {
    const holders = new Map<string, Set<string>>();
    const hold = (value: string | null | undefined, guest: string) => {
      if (!value) return;
      const set = holders.get(value) ?? new Set<string>();
      set.add(guest);
      holders.set(value, set);
    };
    rows.forEach((row, i) => {
      hold(row.values[key], guestOf[i]!);
      hold(row.alternative[key], guestOf[i]!);
      hold(row.professional?.[key], guestOf[i]!);
    });
    // Codex review of 851bf2b8, point 4: as below, a row that cannot be imported gives the guest no own value
    // (it still counts as a holder for the shared check).
    const withOwn = new Set(
      rows.flatMap((row, i) => (row.values[key] && blockingIssues(row.issues).length === 0 ? [guestOf[i]!] : [])),
    );
    const chosen = new Map<string, string>();
    const known = key === 'email' ? taken.emails : taken.phones;
    rows.forEach((row, i) => {
      const value = row.alternative[key];
      if (!value) return;
      // Codex review of ea0d5ecf, point 2: a row that cannot be imported neither gets nor claims the value
      // (it still counted as a holder above, for the shared check).
      if (blockingIssues(row.issues).length > 0) return;
      const guest = guestOf[i]!;
      if (holders.get(value)!.size > 1 || known.has(value)) {
        row.issues.push({ field, code: 'shared_value' });
        return;
      }
      if (row.values.name === null) {
        row.issues.push({ field, code: 'ignored_value' });
        return;
      }
      const first = chosen.get(guest) ?? value;
      if (withOwn.has(guest) || first !== value) {
        row.issues.push({ field, code: 'not_filled' });
        return;
      }
      chosen.set(guest, value);
      row.values[key] = value;
    });
  }
}

/** DR-189: the second emails and phones of the rows, for the lookup `useAlternatives` needs. */
export function alternativesOf(rows: readonly ParsedRow[]): { emails: string[]; phones: string[] } {
  const emails = new Set<string>();
  const phones = new Set<string>();
  for (const row of rows) {
    if (row.alternative.email) emails.add(row.alternative.email);
    if (row.alternative.phone) phones.add(row.alternative.phone);
  }
  return { emails: [...emails], phones: [...phones] };
}

/**
 * DR-194 (l), Alex 2026-12-21 ("Allemaal importeren"): a guest of a Zenchef
 * guest export with a name but without email and phone becomes a profile of its
 * own, as it is in Zenchef. Without a contact nothing can join it to another
 * row or a live profile (matching is never on the name), so each such row is a
 * group of one (`g<row number>`, a key no other group has) and the preview
 * counts them (`guests.withoutContact`). Every other row keeps its group.
 */
export function contactlessGroups(rows: readonly ParsedRow[], groups: readonly (string | null)[]): (string | null)[] {
  return groups.map((group, i) => {
    const row = rows[i]!;
    if (group !== null || !row.zenchefGuest || !row.hasGuest || row.hasReservation) return group;
    if (row.values.name === null || row.values.email || row.values.phone) return group;
    if (blockingIssues(row.issues).length > 0) return group;
    return `g${row.rowNumber}`;
  });
}

/**
 * The rows of one guest within the file (AI-MIGRATION-ARCHITECTURE § 6), with
 * the matching rules of block B08 applied inside the file: never on the name;
 * the same email is the same guest; the same source customer id is the same
 * guest unless the emails disagree; a phone joins rows only while their
 * emails agree and it is not shared by more than `threshold` guests. Rows
 * without email and phone form no group. Returns the group key per row
 * index (`g<first row number>`), or null.
 */
export function groupRows(rows: readonly ParsedRow[], threshold: number): (string | null)[] {
  const parent = rows.map((_, i) => i);
  const emails: (Set<string> | null)[] = rows.map((row) =>
    row.values.email ? new Set([row.values.email]) : new Set(),
  );
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  const union = (a: number, b: number, strict: boolean): boolean => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return true;
    const merged = new Set([...emails[ra]!, ...emails[rb]!]);
    if (strict && merged.size > 1) return false;
    const [keep, drop] = ra < rb ? [ra, rb] : [rb, ra];
    parent[drop] = keep;
    emails[keep] = merged;
    emails[drop] = null;
    return true;
  };
  const usable = (row: ParsedRow) => blockingIssues(row.issues).length === 0 && row.hasGuest;
  const join = (key: (row: ParsedRow) => string | null, strict: boolean) => {
    const first = new Map<string, number>();
    rows.forEach((row, i) => {
      if (!usable(row)) return;
      const k = key(row);
      if (!k) return;
      const at = first.get(k);
      if (at === undefined) first.set(k, i);
      else union(at, i, strict);
    });
  };
  join((row) => row.values.email, false);
  join((row) => row.values.guestExternalId ?? row.values.guestRef, true);
  // Phone: count the distinct email groups per number first; a shared number joins nothing.
  const holders = new Map<string, Set<number>>();
  rows.forEach((row, i) => {
    if (!usable(row) || !row.values.phone) return;
    const set = holders.get(row.values.phone) ?? new Set<number>();
    set.add(find(i));
    holders.set(row.values.phone, set);
  });
  const shared = new Set(
    [...holders]
      .filter(([, groups]) => {
        const withEmail = [...groups].filter((g) => (emails[g]?.size ?? 0) > 0);
        return withEmail.length > threshold;
      })
      .map(([phone]) => phone),
  );
  join((row) => (row.values.phone && !shared.has(row.values.phone) ? row.values.phone : null), true);
  const withContact = new Set<number>();
  rows.forEach((row, i) => {
    if (usable(row) && (row.values.email || row.values.phone)) withContact.add(find(i));
  });
  return rows.map((row, i) => {
    if (!usable(row)) return null;
    const root = find(i);
    // The root is the group's first row (union keeps the smaller index).
    return withContact.has(root) ? `g${rows[root]!.rowNumber}` : null;
  });
}

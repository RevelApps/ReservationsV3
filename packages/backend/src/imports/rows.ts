import {
  type RESERVATION_STATUSES,
  type RowIssue,
  TARGET_FIELDS,
  type TargetField,
  type ValueMapping,
  type VALUE_MAPPED_FIELDS,
} from '@guestit/contracts';
import { normaliseDateTime, normaliseField, valueMapsOf } from './normalise.ts';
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
  externalId: string | null;
  guestRef: string | null;
  date: string | null;
  time: string | null;
  partySize: number | null;
  status: Status | null;
  source: string | null;
  areaOrTable: string | null;
  durationMin: number | null;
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
  /** Status and language values without a value mapping. */
  unmapped: { field: (typeof VALUE_MAPPED_FIELDS)[number]; value: string }[];
  /** The source status word when it was converted (statusConversions). */
  statusFrom: string | null;
  hasGuest: boolean;
  hasReservation: boolean;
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

export function parseRows(
  document: SourceDocument,
  columns: readonly MappedColumn[],
  valueMappings: readonly ValueMapping[],
  country: string,
): ParsedRow[] {
  const index = new Map(document.header.map((name, i) => [name, i]));
  const valueMaps = valueMapsOf(valueMappings);
  const { guest: hasGuest, reservation: hasReservation } = entitiesOf(columns);
  const mappedFields = new Set(columns.map((c) => c.targetField));
  return document.rows.map((cells, i) => {
    const values: RowValues = { ...EMPTY, tags: [], reservationTags: [] };
    const issues: RowIssue[] = [];
    const unmapped: ParsedRow['unmapped'] = [];
    let statusFrom: string | null = null;
    let firstName: string | null = null;
    let lastName: string | null = null;
    for (const column of columns) {
      const raw = (cells[index.get(column.sourceColumn) ?? -1] ?? '').trim();
      if (raw === '') continue;
      const field = column.targetField;
      const result = normaliseField(field, raw, { country, values: valueMaps.get(column.sourceColumn) });
      if ('unmapped' in result) {
        issues.push({ field, code: 'unmapped_value' });
        unmapped.push({ field: field as (typeof VALUE_MAPPED_FIELDS)[number], value: raw });
        continue;
      }
      if (!result.ok) {
        // DR-187: an unreadable consent date never stops the row; the import moment dates the consent.
        if (field === 'guest.marketingConsentAt') values.marketingConsentAtUnreadable = true;
        else if (field === 'guest.smsConsentAt') values.smsConsentAtUnreadable = true;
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
        case 'guest.tags':
          values.tags = value.split(',');
          break;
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
    return { rowNumber: i + 1, values, issues, unmapped, statusFrom, hasGuest, hasReservation };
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
  const usable = (row: ParsedRow) => row.issues.length === 0 && row.hasGuest;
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

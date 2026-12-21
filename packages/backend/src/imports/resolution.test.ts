import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decideMatch, type MatchCandidate } from '../guests/matching.ts';
import { type GroupFacts, type PlanInput, planRow, type Reading, type RecordFacts } from './plan.ts';
import { groupRows, type MappedColumn, type ParsedRow, parseRows } from './rows.ts';
import { readSource, type SourceDocument } from './source.ts';

// Block B24 (AIMIG-005..009; DR-102): the pure parts of the dry run — every
// row read with the mapping, the rows of one guest grouped inside the file
// with the matching rules, the match decision, and the plan of a row from
// its facts and a person's decisions.

const fixture = readFileSync(new URL('./fixtures/resolution.csv', import.meta.url));
const COLUMNS: MappedColumn[] = [
  ['Nummer', 'reservation.externalId'],
  ['Datum', 'reservation.date'],
  ['Tijd', 'reservation.time'],
  ['Personen', 'reservation.partySize'],
  ['Naam', 'guest.name'],
  ['E-mail', 'guest.email'],
  ['Telefoon', 'guest.phone'],
  ['Status', 'reservation.status'],
  ['Tafel', 'reservation.areaOrTable'],
  ['Dieet', 'guest.dietary'],
].map(([sourceColumn, targetField]) => ({ sourceColumn, targetField }) as MappedColumn);
const STATUS = [
  { sourceColumn: 'Status', sourceValue: 'Bevestigd', targetValue: 'confirmed' },
  { sourceColumn: 'Status', sourceValue: 'Aanvraag', targetValue: 'request' },
  { sourceColumn: 'Status', sourceValue: 'Geannuleerd', targetValue: 'cancelled' },
];
const doc = (header: string[], rows: string[][]): SourceDocument => ({ ...readSource(fixture, 'csv'), header, rows });

describe('parseRows', () => {
  const rows = parseRows(readSource(fixture, 'csv'), COLUMNS, STATUS, 'NL');

  it('normalises every value of a valid row', () => {
    expect(rows).toHaveLength(16);
    expect(rows[0]).toMatchObject({
      rowNumber: 1,
      issues: [],
      statusFrom: 'Bevestigd',
      hasGuest: true,
      hasReservation: true,
      values: {
        externalId: 'R-1',
        email: 'anna@example.test',
        phone: '+31612345678',
        date: '2026-10-14',
        time: '19:00',
        partySize: 2,
        status: 'confirmed',
        areaOrTable: 'K1',
      },
    });
  });

  it('reads marketing consent and its date (DR-187); an unreadable date is flagged, never a row issue', () => {
    const consent = parseRows(
      doc(
        ['Naam', 'E-mail', 'Nieuwsbrief', 'Opt-in datum'],
        [
          ['Bram Bakker', 'bram@example.test', 'ja', '24-01-2026 08:06'],
          ['Carla Claes', 'carla@example.test', 'nee', ''],
          ['Daan Dekker', 'daan@example.test', '', 'gisteren'],
        ],
      ),
      [
        { sourceColumn: 'Naam', targetField: 'guest.name' },
        { sourceColumn: 'E-mail', targetField: 'guest.email' },
        { sourceColumn: 'Nieuwsbrief', targetField: 'guest.marketingConsent' },
        { sourceColumn: 'Opt-in datum', targetField: 'guest.marketingConsentAt' },
      ],
      [],
      'NL',
    );
    expect(consent.map((row) => [row.values.marketingConsent, row.values.marketingConsentAt])).toEqual([
      [true, '2026-01-24 08:06'],
      [false, null],
      [null, null],
    ]);
    // Review 2026-12-19: the row stays importable; the consent is then dated by the import (consentMoment).
    expect(consent.map((row) => row.issues)).toEqual([[], [], []]);
    expect(consent.map((row) => row.values.marketingConsentAtUnreadable ?? false)).toEqual([false, false, true]);
  });

  it('names what is wrong without the value: invalid, unmapped, required', () => {
    expect(rows[8]!.issues).toEqual([{ field: 'reservation.partySize', code: 'invalid_value' }]);
    expect(rows[11]!.issues).toEqual([{ field: 'reservation.status', code: 'unmapped_value' }]);
    expect(rows[11]!.unmapped).toEqual([{ field: 'reservation.status', value: 'Misschien' }]);
    const empty = parseRows(
      doc(['Datum', 'Naam', 'E-mail'], [['', '', 'x@example.test']]),
      [
        { sourceColumn: 'Datum', targetField: 'reservation.date' },
        { sourceColumn: 'Naam', targetField: 'guest.name' },
        { sourceColumn: 'E-mail', targetField: 'guest.email' },
      ],
      [],
      'NL',
    );
    expect(empty[0]!.issues.map((i) => [i.field, i.code])).toEqual([
      ['reservation.date', 'required_field'],
      ['reservation.time', 'required_field'],
      ['reservation.partySize', 'required_field'],
      ['guest.name', 'required_field'],
    ]);
  });

  it('a date-and-time column carries the time; a cancellation date implies the status', () => {
    const [row] = parseRows(
      doc(['Wanneer', 'Personen', 'Geannuleerd'], [['10-10-2026 19:30', '2', '01-10-2026']]),
      [
        { sourceColumn: 'Wanneer', targetField: 'reservation.date' },
        { sourceColumn: 'Personen', targetField: 'reservation.partySize' },
        { sourceColumn: 'Geannuleerd', targetField: 'reservation.cancelledAt' },
      ],
      [],
      'NL',
    );
    expect(row!.issues).toEqual([]);
    expect(row!.values).toMatchObject({ date: '2026-10-10', time: '19:30', status: 'cancelled' });
  });
});

describe('groupRows', () => {
  const row = (
    rowNumber: number,
    email: string | null,
    phone: string | null,
    guestRef: string | null = null,
  ): ParsedRow => ({
    rowNumber,
    values: { email, phone, guestRef, guestExternalId: null } as ParsedRow['values'],
    issues: [],
    unmapped: [],
    alternative: { email: null, phone: null },
    statusFrom: null,
    hasGuest: true,
    hasReservation: true,
  });

  it('joins on email, on a customer id while emails agree, and on a phone while emails agree', () => {
    const groups = groupRows(
      [
        row(1, 'a@x.test', '+31600000001'),
        row(2, 'a@x.test', null),
        row(3, null, '+31600000001'),
        row(4, 'b@x.test', '+31600000001'),
        row(5, null, null, 'C-9'),
        row(6, 'c@x.test', null, 'C-9'),
        row(7, 'd@x.test', null, 'C-9'),
      ],
      3,
    );
    expect(groups).toEqual(['g1', 'g1', 'g1', 'g4', 'g5', 'g5', 'g7']);
  });

  it('never joins on the name; rows without contact form no group; a shared phone joins nothing', () => {
    const rows = [
      row(1, null, null),
      ...[2, 3, 4, 5].map((n) => row(n, `p${n}@x.test`, '+31600000002')),
      row(6, null, '+31600000002'),
    ];
    expect(groupRows(rows, 3)).toEqual([null, 'g2', 'g3', 'g4', 'g5', 'g6']);
  });

  it('an invalid row is in no group', () => {
    const bad = {
      ...row(1, 'a@x.test', null),
      issues: [{ field: 'guest.name' as const, code: 'required_field' as const }],
    };
    expect(groupRows([bad, row(2, 'a@x.test', null)], 3)).toEqual([null, 'g2']);
  });
});

describe('decideMatch', () => {
  const g = (id: string, email: string | null, phone: string | null): MatchCandidate => ({
    id,
    email_key: email,
    phone,
  });

  it('an exact email links; with the same profile’s phone both signals count', () => {
    const anna = g('A', 'a@x.test', '+31600000001');
    expect(decideMatch({ email: 'a@x.test', phone: '+31600000001' }, anna, [anna], 3)).toMatchObject({
      kind: 'match',
      guestId: 'A',
      signals: ['email', 'phone'],
    });
  });

  it('email and phone pointing at two profiles is a conflict, never a choice', () => {
    expect(
      decideMatch(
        { email: 'a@x.test', phone: '+31600000001' },
        g('A', 'a@x.test', null),
        [g('B', null, '+31600000001')],
        3,
      ),
    ).toMatchObject({ kind: 'conflict', candidateIds: ['A', 'B'] });
  });

  it('a phone of a profile with another email is a conflict; a phone of two profiles is ambiguous', () => {
    expect(
      decideMatch({ email: 'n@x.test', phone: '+31600000001' }, undefined, [g('A', 'o@x.test', '+31600000001')], 3),
    ).toMatchObject({ kind: 'conflict', reason: 'email_differs' });
    expect(
      decideMatch(
        { email: null, phone: '+31600000001' },
        undefined,
        [g('A', null, '+31600000001'), g('B', null, '+31600000001')],
        3,
      ),
    ).toMatchObject({ kind: 'ambiguous', candidateIds: ['A', 'B'] });
  });

  it('a phone shared by more than the threshold is no evidence', () => {
    const many = ['A', 'B', 'C', 'D'].map((id) => g(id, null, '+31600000001'));
    expect(decideMatch({ email: null, phone: '+31600000001' }, undefined, many, 3)).toEqual({
      kind: 'none',
      phoneShared: true,
    });
  });
});

describe('planRow', () => {
  const reading = (over: Partial<Reading> = {}): Reading => ({
    occurrence: null,
    at: '2026-10-10T17:00:00.000Z',
    endsAt: '2026-10-10T19:00:00.000Z',
    businessDate: '2026-10-10',
    history: false,
    serviceConflict: false,
    clash: false,
    ...over,
  });
  const group = (over: Partial<GroupFacts> = {}): GroupFacts => ({
    outcome: 'new',
    guestId: null,
    signals: [],
    candidates: [],
    ...over,
  });
  const input = (facts: Partial<RecordFacts> = {}, over: Partial<PlanInput> = {}): PlanInput => ({
    rowNumber: 1,
    values: {
      name: 'N',
      email: 'n@x.test',
      phone: null,
      language: null,
      notes: null,
      tags: [],
      dietary: null,
      status: 'confirmed',
      partySize: 2,
    } as unknown as PlanInput['values'],
    issues: [],
    hasGuest: true,
    hasReservation: true,
    group: 'g1',
    facts: {
      group: group(),
      readings: [reading()],
      tableNamed: true,
      tableId: 'T',
      zoneId: 'Z',
      duplicateOf: null,
      ...facts,
    },
    decision: null,
    occurrence: null,
    ...over,
  });
  const options = { occupancy: 'without_table' as const, dietary: false };

  it('a clean row: a new guest and a reservation on its table', () => {
    const plan = planRow(input(), options);
    expect([plan.guestAction, plan.reservationAction, plan.causes]).toEqual(['new', 'create', []]);
    expect(plan.plan.reservation).toMatchObject({ tableId: 'T', at: '2026-10-10T17:00:00.000Z' });
  });

  it('a match fills only empty fields; dietary only with the permission', () => {
    const facts = {
      group: group({
        outcome: 'match',
        guestId: 'A',
        candidates: [
          {
            guestId: 'A',
            hasEmail: true,
            hasPhone: false,
            hasLanguage: false,
            hasNotes: true,
            tags: [],
            signals: ['email' as const],
          },
        ],
      }),
    };
    const values = { ...input().values, phone: '+31600000001', notes: 'x', dietary: 'Noten' };
    expect(planRow(input(facts, { values }), options)).toMatchObject({
      guestAction: 'update',
      causes: ['dietary_skipped'],
      plan: { guest: { guestId: 'A', fill: ['phone'], dietary: false } },
    });
    expect(planRow(input(facts, { values }), { ...options, dietary: true })).toMatchObject({
      causes: [],
      plan: { guest: { fill: ['phone', 'dietary'], dietary: true } },
    });
  });

  it('an unreadable consent date of a new guest is a notice cause, the row stays importable (DR-187)', () => {
    const values = { ...input().values, marketingConsent: true, marketingConsentAtUnreadable: true };
    expect(planRow(input({}, { values }), options)).toMatchObject({
      guestAction: 'new',
      reservationAction: 'create',
      causes: ['consent_date_unreadable'],
    });
    // Without a yes the date does not matter; for a guest that existed no consent is recorded at all.
    expect(planRow(input({}, { values: { ...values, marketingConsent: false } }), options).causes).toEqual([]);
    const match = { group: group({ outcome: 'match', guestId: 'A', candidates: [] }) };
    expect(planRow(input(match, { values }), options).causes).toEqual(['consent_not_recorded']);
  });

  it('a yes for a profile that existed is a notice cause, never a consent (DR-187)', () => {
    const values = { ...input().values, marketingConsent: true };
    const match = { group: group({ outcome: 'match', guestId: 'A', candidates: [] }) };
    expect(planRow(input(match, { values }), options)).toMatchObject({
      guestAction: 'existing',
      causes: ['consent_not_recorded'],
    });
    // A no, or a group still waiting for a decision (planned again once decided): no consent cause.
    expect(planRow(input(match, { values: { ...values, marketingConsent: false } }), options).causes).toEqual([]);
    const conflict = { group: group({ outcome: 'conflict', candidates: [] }) };
    expect(planRow(input(conflict, { values }), options).causes).toEqual(['identity_conflict']);
  });

  it('the SMS opt-in counts the own phone; a cause appears once for both consents (DR-189)', () => {
    const values = { ...input().values, smsConsent: true };
    expect(planRow(input({ ownPhone: true }, { values }), options).causes).toEqual([]);
    expect(planRow(input({ ownPhone: false }, { values }), options).causes).toEqual(['consent_other_contact']);
    expect(
      planRow(input({ ownPhone: true }, { values: { ...values, smsConsentAtUnreadable: true } }), options).causes,
    ).toEqual(['consent_date_unreadable']);
    // Both consents from a row with neither own contact: one cause.
    const both = { ...values, marketingConsent: true };
    expect(planRow(input({ ownEmail: false, ownPhone: false }, { values: both }), options).causes).toEqual([
      'consent_other_contact',
    ]);
    // A profile that existed: not recorded, whichever consent.
    const match = { group: group({ outcome: 'match', guestId: 'A', candidates: [] }) };
    expect(planRow(input(match, { values }), options).causes).toEqual(['consent_not_recorded']);
  });

  // Review 2026-12-19 (Codex C3): an undated yes on a shared number overrode an earlier opt-out.
  it('an undated yes for a contact that opted out elsewhere is a notice cause, not a consent', () => {
    const sms = { ...input().values, smsConsent: true };
    expect(planRow(input({ ownPhone: true, phoneOptedOut: true }, { values: sms }), options).causes).toEqual([
      'consent_opted_out',
    ]);
    const mail = { ...input().values, marketingConsent: true, marketingConsentAtUnreadable: true };
    // It replaces the date notice: that consent is not recorded at all.
    expect(planRow(input({ ownEmail: true, emailOptedOut: true }, { values: mail }), options).causes).toEqual([
      'consent_opted_out',
    ]);
    // A row without its own contact keeps that cause; a profile that existed keeps consent_not_recorded.
    expect(planRow(input({ ownPhone: false, phoneOptedOut: true }, { values: sms }), options).causes).toEqual([
      'consent_other_contact',
    ]);
    const match = { group: group({ outcome: 'match', guestId: 'A', candidates: [] }), phoneOptedOut: true };
    expect(planRow(input(match, { values: sms }), options).causes).toEqual(['consent_not_recorded']);
  });

  it('a yes from a row without the new profile’s own email is a notice cause, not a consent (DR-187)', () => {
    const values = { ...input().values, marketingConsent: true };
    expect(planRow(input({ ownEmail: false }, { values }), options)).toMatchObject({
      guestAction: 'new',
      causes: ['consent_other_contact'],
    });
    // It replaces the date notice: that consent is not recorded at all.
    const unreadable = { ...values, marketingConsentAtUnreadable: true };
    expect(planRow(input({ ownEmail: false }, { values: unreadable }), options).causes).toEqual([
      'consent_other_contact',
    ]);
    expect(planRow(input({ ownEmail: true }, { values }), options).causes).toEqual([]);
    // Facts of a dry run made before the rule have no ownEmail: no notice (the commit checks the rule itself).
    expect(planRow(input({}, { values }), options).causes).toEqual([]);
  });

  it('a conflict waits for a decision; link, merge, new and skip settle it', () => {
    const facts = { group: group({ outcome: 'conflict', candidates: [] }) };
    expect(planRow(input(facts), options)).toMatchObject({
      guestAction: 'pending',
      reservationAction: 'pending',
      causes: ['identity_conflict'],
    });
    const decide = (resolution: 'link' | 'merge' | 'new' | 'skip') =>
      planRow(
        input(facts, { decision: { resolution, guestId: 'A', mergeGuestId: resolution === 'merge' ? 'B' : null } }),
        options,
      );
    expect(decide('link')).toMatchObject({ guestAction: 'existing', reservationAction: 'create' });
    expect(decide('merge')).toMatchObject({
      guestAction: 'merge',
      plan: { guest: { guestId: 'A', mergeGuestId: 'B' } },
    });
    expect(decide('new').guestAction).toBe('new');
    expect(decide('skip')).toMatchObject({ guestAction: 'skip', reservationAction: 'skip' });
  });

  it('a double hour needs its occurrence; a clash follows the occupancy choice; a duplicate is never created', () => {
    const two = [reading({ occurrence: 'first' }), reading({ occurrence: 'second', at: '2026-10-10T18:00:00.000Z' })];
    expect(planRow(input({ readings: two }), options)).toMatchObject({
      reservationAction: 'pending',
      causes: ['ambiguous_time'],
    });
    expect(planRow(input({ readings: two }, { occurrence: 'second' }), options).plan.reservation.at).toBe(
      '2026-10-10T18:00:00.000Z',
    );
    const clash = input({ readings: [reading({ clash: true })] });
    expect(planRow(clash, options)).toMatchObject({
      reservationAction: 'create_without_table',
      plan: { reservation: { tableId: null } },
    });
    expect(planRow(clash, { ...options, occupancy: 'skip' }).reservationAction).toBe('skip');
    expect(planRow(input({ duplicateOf: 1 }), options)).toMatchObject({
      reservationAction: 'duplicate',
      causes: ['duplicate'],
    });
  });

  it('an unknown table is placed without one and named; an invalid row is an error', () => {
    expect(planRow(input({ tableId: null, zoneId: null }), options)).toMatchObject({
      reservationAction: 'create_without_table',
      causes: ['table_not_found'],
    });
    expect(
      planRow(input({}, { issues: [{ field: 'reservation.time', code: 'nonexistent_time' }] }), options),
    ).toMatchObject({
      guestAction: 'skip',
      reservationAction: 'error',
      causes: ['invalid'],
    });
  });
});

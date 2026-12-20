import type { ValueMapping } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { simulatedImportAi } from './ai.ts';
import { type ColumnChoice, keepGuestFile, validateProposal } from './mapping.ts';

// A guest export (such as Zenchef's) has no reservation date, time or party
// size. An AI proposal for it holds no reservation field: a guest file never
// becomes a reservations file. Invented column names and values only.

const choice = (sourceColumn: string, targetField: ColumnChoice['targetField']): ColumnChoice => ({
  sourceColumn,
  targetField,
  confidence: 0.9,
  rationale: 'The column name matches the field.',
});

const fields = (choices: readonly ColumnChoice[]) =>
  Object.fromEntries(choices.map((c) => [c.sourceColumn, c.targetField]));

describe('a guest file stays a guest file', () => {
  it('without a date, time or party size no reservation field is proposed; a note becomes the guest note', () => {
    const valueMappings: ValueMapping[] = [
      { sourceColumn: 'Status', sourceValue: 'Vaste gast', targetValue: 'confirmed' },
      { sourceColumn: 'Taal', sourceValue: 'Nederlands', targetValue: 'nl' },
    ];
    const result = keepGuestFile({
      choices: [
        choice('Voornaam', 'guest.firstName'),
        choice('Achternaam', 'guest.lastName'),
        choice('Taal', 'guest.language'),
        choice('No show', 'reservation.noShow'),
        choice('Opmerkingen', 'reservation.note'),
        choice('Referentie', 'reservation.externalId'),
        choice('Status', 'reservation.status'),
        choice('Leeg', null),
      ],
      valueMappings,
    });
    expect(fields(result.choices)).toEqual({
      Voornaam: 'guest.firstName',
      Achternaam: 'guest.lastName',
      Taal: 'guest.language',
      'No show': null,
      Opmerkingen: 'guest.notes',
      Referentie: null,
      Status: null,
      Leeg: null,
    });
    // A column that is no longer imported keeps no confidence; the person sees why.
    const noShow = result.choices.find((c) => c.sourceColumn === 'No show')!;
    expect(noShow).toMatchObject({ confidence: null });
    expect(noShow.rationale).toMatch(/guest file/i);
    // Value mappings of a column that is no longer a reservation field are dropped.
    expect(result.valueMappings).toEqual([valueMappings[1]]);
  });

  it('a note goes nowhere when the guest note is already taken', () => {
    const result = keepGuestFile({
      choices: [
        choice('Naam', 'guest.name'),
        choice('Gastnotities', 'guest.notes'),
        choice('Opmerkingen', 'reservation.note'),
      ],
      valueMappings: [],
    });
    expect(fields(result.choices)).toEqual({ Naam: 'guest.name', Gastnotities: 'guest.notes', Opmerkingen: null });
  });

  it.each(['reservation.date', 'reservation.time', 'reservation.partySize'] as const)(
    'a file with %s keeps the proposed reservation fields',
    (core) => {
      const proposal = {
        choices: [choice('Naam', 'guest.name'), choice('Kern', core), choice('Opmerkingen', 'reservation.note')],
        valueMappings: [],
      };
      expect(keepGuestFile(proposal)).toEqual(proposal);
    },
  );

  it('the simulated proposal for an invented guest export holds no reservation field', async () => {
    const names = ['Voornaam', 'Achternaam', 'Email', 'No show', 'Opmerkingen', 'Referentie'];
    const answer = await simulatedImportAi().propose({
      columns: names.map((name) => ({ name, inferredType: 'text', samples: [], nullRatio: 0, uniqueRatio: 1 })),
    } as never);
    const validated = validateProposal(answer, names, names);
    if (!validated.ok) throw new Error(validated.rejection);
    // The dictionary alone proposes reservation fields for these columns ...
    expect(validated.choices.some((c) => c.targetField?.startsWith('reservation.'))).toBe(true);
    // ... which the guest-file rule takes out.
    const kept = keepGuestFile(validated);
    expect(kept.choices.filter((c) => c.targetField?.startsWith('reservation.'))).toEqual([]);
    expect(fields(kept.choices)).toMatchObject({ Opmerkingen: 'guest.notes', 'No show': null, Referentie: null });
  });
});

/** The columns of a Zenchef guest export as documented (FEAT-032 § 4); the restaurant name is invented. */
const ZENCHEF_GUEST_HEADERS = [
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
  'Bookings number Bistro Voorbeeld',
  'Updated at',
  'Created at',
];

describe('the Zenchef guest export', () => {
  it('the simulated proposal keeps no reservation field: no review date as the date, no creation date', async () => {
    const names = ZENCHEF_GUEST_HEADERS;
    const answer = await simulatedImportAi().propose({
      columns: names.map((name) => ({ name, inferredType: 'text', samples: [], nullRatio: 0, uniqueRatio: 1 })),
    } as never);
    const validated = validateProposal(answer, names, names);
    if (!validated.ok) throw new Error(validated.rejection);
    const kept = keepGuestFile(validated);
    expect(kept.choices.filter((c) => c.targetField?.startsWith('reservation.'))).toEqual([]);
    // DR-194: the review opt-ins, their dates, the creation date and the no-show flag have guest fields now.
    expect(fields(kept.choices)).toMatchObject({
      'Registration date optin review mail': 'guest.reviewEmailConsentAt',
      'Registration date optin review SMS': 'guest.reviewSmsConsentAt',
      'Mail optin review': 'guest.reviewEmailConsent',
      'SMS optin review': 'guest.reviewSmsConsent',
      'Created at': 'guest.customerSince',
      'Has no show': 'guest.importedNoShow',
      // Never the name: the tags column would overwrite every guest's name.
      'Guest tags': 'guest.tags',
      'Allergies tags': 'guest.allergens',
      'Email optin market': 'guest.marketingConsent',
      'Registration date optin mail': 'guest.marketingConsentAt',
    });
  });
});

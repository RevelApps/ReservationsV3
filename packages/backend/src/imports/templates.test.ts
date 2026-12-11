import { describe, expect, it } from 'vitest';
import {
  fingerprintOf,
  matchTemplate,
  mergeChoices,
  normaliseColumn,
  overlap,
  type StoredTemplate,
} from './templates.ts';

// FEAT-025 part 3 (DR-164 e, h): learning templates — matching by column names only, never values.

const template = (over: Partial<StoredTemplate> = {}): StoredTemplate => {
  const header = ['Naam', 'E-mail', 'Datum', 'Status', 'Notitie'];
  return {
    id: '00000000-0000-7000-8000-000000000001',
    version: 1,
    columns: fingerprintOf(header).columns,
    entries: [
      { sourceColumn: 'Naam', targetField: 'guest.name' },
      { sourceColumn: 'E-mail', targetField: 'guest.email' },
      { sourceColumn: 'Datum', targetField: 'reservation.date' },
      { sourceColumn: 'Status', targetField: 'reservation.status' },
      { sourceColumn: 'Notitie', targetField: null },
    ],
    valueMappings: [{ sourceColumn: 'Status', sourceValue: 'Bevestigd', targetValue: 'confirmed' }],
    platform: null,
    ...over,
  };
};

describe('fingerprint', () => {
  it('ignores order, case and spacing; any other name is a different structure', () => {
    const a = fingerprintOf(['Naam', 'E-mail', 'Datum']);
    expect(fingerprintOf(['  datum', 'NAAM ', 'e-mail']).fingerprint).toBe(a.fingerprint);
    expect(fingerprintOf(['Naam', 'Email', 'Datum']).fingerprint).not.toBe(a.fingerprint);
    expect(a.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(normaliseColumn('  Aantal   personen ')).toBe('aantal personen');
  });

  it('overlap is the share of names in common', () => {
    expect(overlap(['a', 'b'], ['a', 'b'])).toBe(1);
    expect(overlap(['a', 'b', 'c'], ['a', 'b', 'd'])).toBe(0.5);
    expect(overlap([], [])).toBe(0);
  });
});

describe('matching a template', () => {
  it('exact: every column follows the template, under the file’s own names; value mappings come along', () => {
    const header = ['NAAM', 'e-mail', 'Datum', 'Status', 'Notitie'];
    const print = fingerprintOf(header);
    const t = template();
    const matched = matchTemplate(header, print, t, [])!;
    expect(matched.match).toBe('exact');
    expect(matched.known.size).toBe(5);
    expect(matched.choices.get('NAAM')).toMatchObject({ targetField: 'guest.name', confidence: 1 });
    expect(matched.choices.get('Notitie')?.targetField).toBeNull();
    expect(matched.valueMappings).toEqual([
      { sourceColumn: 'Status', sourceValue: 'Bevestigd', targetValue: 'confirmed' },
    ]);
  });

  it('partial: a changed structure with enough overlap reuses the known columns; too little overlap is no match', () => {
    const header = ['Naam', 'E-mail', 'Datum', 'Status', 'Notitie', 'Telefoon'];
    const matched = matchTemplate(header, fingerprintOf(header), null, [template()])!;
    expect(matched.match).toBe('partial');
    expect(matched.known.has('Telefoon')).toBe(false);
    const different = ['Klant', 'Wanneer', 'Personen', 'Status'];
    expect(matchTemplate(different, fingerprintOf(different), null, [template()])).toBeNull();
  });

  it('the best candidate wins; a value mapping that no longer fits its field is dropped', () => {
    const header = ['Naam', 'E-mail', 'Datum', 'Status'];
    const weaker = template({
      id: '00000000-0000-7000-8000-000000000002',
      columns: fingerprintOf(['Naam', 'E-mail', 'X', 'Y', 'Z']).columns,
    });
    const wrongValue = template({
      valueMappings: [{ sourceColumn: 'Status', sourceValue: 'Bevestigd', targetValue: 'admin' }],
    });
    const matched = matchTemplate(header, fingerprintOf(header), null, [weaker, wrongValue])!;
    expect(matched.template.id).toBe(wrongValue.id);
    expect(matched.valueMappings).toEqual([]);
  });

  it('two columns that normalise alike: the target goes to the first only', () => {
    const header = ['Naam', 'naam', 'E-mail', 'Datum', 'Status', 'Notitie'];
    const matched = matchTemplate(header, fingerprintOf(header), template(), [])!;
    expect(matched.choices.get('Naam')?.targetField).toBe('guest.name');
    expect(matched.choices.has('naam')).toBe(false);
  });
});

describe('merging with the AI proposal', () => {
  const header = ['Naam', 'E-mail', 'Datum', 'Status', 'Notitie', 'Telefoon', 'Gast'];
  const matched = matchTemplate(header, fingerprintOf(header), null, [template()])!;

  it('known columns follow the template; new columns keep the AI’s choice; a field taken by the template is not given twice', () => {
    const merged = mergeChoices(header, matched, {
      choices: [
        { sourceColumn: 'Naam', targetField: 'guest.firstName', confidence: 0.9, rationale: null },
        { sourceColumn: 'Telefoon', targetField: 'guest.phone', confidence: 0.95, rationale: null },
        { sourceColumn: 'Gast', targetField: 'guest.name', confidence: 0.8, rationale: null },
      ],
      valueMappings: [],
    });
    const target = (column: string) => merged.choices.find((c) => c.sourceColumn === column)?.targetField;
    expect(target('Naam')).toBe('guest.name');
    expect(target('Telefoon')).toBe('guest.phone');
    expect(target('Gast')).toBeNull();
    expect(merged.valueMappings).toHaveLength(1);
  });

  it('without an AI proposal the new columns wait for the person', () => {
    const merged = mergeChoices(header, matched, null);
    expect(merged.choices.find((c) => c.sourceColumn === 'Telefoon')).toMatchObject({
      targetField: null,
      confidence: null,
    });
  });
});

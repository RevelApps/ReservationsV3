import type { ExceptionItem, ImportJob, ImportPreview } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS } from '../../test/reservation-fixtures';

// Block B24 component tests: the dry run in Settings → Data → Import
// (AIMIG-005..009, IMPORT-003..005; DR-102). The server validates, matches
// and plans; these tests check what the screen sends (the version read, the
// occupancy choice, the dietary permission only for whoever holds
// import.dietary, one decision per guest group), that it waits for the dry
// run, and that it shows the figures, the exceptions by cause and only the
// choices the user may make (a merge only with guest.merge).

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const JOB = '0192f0a0-0000-7000-8000-00000000b001';
const MANAGER = [...ALL_PERMISSIONS, 'import.execute'];
const OWNER = [...MANAGER, 'import.dietary', 'guest.merge'];
const CHLOE = '0192f0a0-0000-7000-8000-00000000c002';
const DIRK = '0192f0a0-0000-7000-8000-00000000c003';
const EVA = '0192f0a0-0000-7000-8000-00000000c004';

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

const preview = (overrides: Partial<ImportPreview> = {}): ImportPreview => ({
  run: 1,
  ranAt: '2026-11-19T09:01:00.000Z',
  occupancy: 'without_table',
  dietary: { included: false, lawfulBasis: null, note: null, grantedBy: null, grantedAt: null },
  records: 16,
  guests: { new: 6, existing: 1, updated: 0, merged: 0, contactOnly: 1, possibleDuplicates: 2 },
  reservations: { importable: 8, withoutTable: 3, history: 1, duplicate: 1, skipped: 0 },
  pending: 4,
  invalid: 3,
  mappedAutomatically: 0,
  causes: [
    { cause: 'identity_conflict', count: 2 },
    { cause: 'ambiguous_time', count: 1 },
    { cause: 'invalid', count: 3 },
  ],
  statusConversions: [{ from: 'Bevestigd', to: 'confirmed', count: 13 }],
  unmappedValues: [{ field: 'reservation.status', value: 'Misschien', count: 1 }],
  ready: false,
  ...overrides,
});

function job(overrides: Partial<ImportJob> = {}): ImportJob {
  const columns = ['Datum', 'Tijd', 'Personen', 'Naam', 'E-mail', 'Status', 'Dieet'];
  const fields = [
    'reservation.date',
    'reservation.time',
    'reservation.partySize',
    'guest.name',
    'guest.email',
    'reservation.status',
    'guest.dietary',
  ] as const;
  return {
    id: JOB,
    organisationId: ORG,
    locationId: LOC_A,
    status: 'mapped',
    filename: 'export.csv',
    sourceType: 'csv',
    fileSize: 900,
    fileHash: 'b'.repeat(64),
    sameFileAs: null,
    failure: null,
    ai: {
      outcome: 'off',
      provider: null,
      modelVersion: null,
      rejection: null,
      usage: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: null },
    },
    source: null,
    template: null,
    batch: null,
    notes: [],
    extraction: null,
    categories: null,
    schema: {
      sourceType: 'csv',
      encoding: 'utf-8',
      sheet: null,
      recordCount: 16,
      columns: columns.map((name) => ({ name, inferredType: 'text', samples: [], nullRatio: 0, uniqueRatio: 1 })),
    },
    mapping: {
      version: 1,
      origin: 'manual',
      entries: columns.map((sourceColumn, i) => ({
        sourceColumn,
        targetField: fields[i]!,
        confidence: null,
        level: 'high',
        origin: 'manual',
        rationale: null,
        sampleValid: 1,
        issues: [],
      })),
      valueMappings: [{ sourceColumn: 'Status', sourceValue: 'Bevestigd', targetValue: 'confirmed' }],
      missing: [],
    },
    preview: null,
    commit: null,
    reconciliation: null,
    rollback: null,
    createdAt: '2026-11-19T09:00:00.000Z',
    analyzedAt: '2026-11-19T09:00:05.000Z',
    version: 4,
    ...overrides,
  };
}

const validated = (overrides: Partial<ImportPreview> = {}) =>
  job({ status: 'validated', preview: preview(overrides), version: 5 });

const item = (overrides: Partial<ExceptionItem>): ExceptionItem => ({
  recordId: '0192f0a0-0000-7000-8000-00000000d001',
  rowNumber: 1,
  cause: 'invalid',
  issues: [],
  group: null,
  contact: null,
  reservation: null,
  candidates: [],
  resolution: null,
  occurrences: [],
  occurrence: null,
  ...overrides,
});

const EXCEPTIONS = {
  run: 1,
  next: null,
  items: [
    item({
      recordId: '0192f0a0-0000-7000-8000-00000000d004',
      rowNumber: 4,
      cause: 'identity_conflict',
      group: 'g4',
      contact: { name: 'Chloé Martin', email: 'chloe@new.example.test', phone: '+31623456789' },
      candidates: [
        {
          guestId: CHLOE,
          name: 'Chloé Martin',
          email: 'chloe@old.example.test',
          phone: '+31623456789',
          signals: ['phone'],
          decision: 'pending',
        },
      ],
    }),
    item({
      recordId: '0192f0a0-0000-7000-8000-00000000d005',
      rowNumber: 5,
      cause: 'identity_conflict',
      group: 'g5',
      contact: { name: 'Dirk Visser', email: 'dirk@example.test', phone: '+31634567890' },
      candidates: [
        {
          guestId: DIRK,
          name: 'Dirk Visser',
          email: 'dirk@example.test',
          phone: null,
          signals: ['email'],
          decision: 'pending',
        },
        {
          guestId: EVA,
          name: 'Eva Visser',
          email: null,
          phone: '+31634567890',
          signals: ['phone'],
          decision: 'pending',
        },
      ],
    }),
    item({
      recordId: '0192f0a0-0000-7000-8000-00000000d007',
      rowNumber: 7,
      cause: 'ambiguous_time',
      reservation: { date: '2026-10-25', time: '02:30', partySize: 2, areaOrTable: null },
      occurrences: [
        { occurrence: 'first', at: '2026-10-25T00:30:00.000Z' },
        { occurrence: 'second', at: '2026-10-25T01:30:00.000Z' },
      ],
    }),
    item({
      recordId: '0192f0a0-0000-7000-8000-00000000d008',
      rowNumber: 8,
      cause: 'invalid',
      issues: [{ field: 'reservation.time', code: 'nonexistent_time' }],
    }),
    item({
      recordId: '0192f0a0-0000-7000-8000-00000000d014',
      rowNumber: 14,
      cause: 'identity_conflict',
      group: 'g4',
      contact: { name: 'Chloé Martin', email: 'chloe@new.example.test', phone: null },
    }),
  ],
};

function setup(current: ImportJob, handlers: Record<string, Handler> = {}, permissions = MANAGER) {
  const summary = (() => {
    const { schema: _s, mapping: _m, preview: _p, commit: _c, reconciliation: _r, rollback: _b, ...rest } = current;
    return rest;
  })();
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET ${BASE}/locations`]: () => ok({ items: [] }),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/imports`]: () => ok({ items: [summary] }),
    [`GET ${BASE}/imports/${JOB}`]: () => ok(current),
    [`GET ${BASE}/imports/${JOB}/exceptions`]: () => ok(EXCEPTIONS),
    ...handlers,
  });
}

const openJob = async () => {
  renderApp(`/l/${LOC_A}/settings/import`);
  const row = await screen.findByTestId('import-row');
  fireEvent.click(within(row).getByRole('button', { name: 'Openen' }));
  return screen.findByTestId('import-dryrun');
};

describe('the dry run (block B24; AIMIG-005..009)', () => {
  it('runs with the version read and the occupancy choice; without import.dietary the dietary column is skipped', async () => {
    let current = job();
    const api = setup(job(), {
      [`GET ${BASE}/imports/${JOB}`]: () => ok(current),
      [`POST ${BASE}/imports/${JOB}/dry-run`]: () => {
        current = job({ status: 'validating', version: 5 });
        return { status: 202, body: current };
      },
    });
    const dry = await openJob();
    expect(within(dry).getByTestId('import-dietary-locked')).toHaveTextContent('alleen de eigenaar');
    expect(within(dry).queryByRole('checkbox')).toBeNull();
    fireEvent.click(within(dry).getByRole('radio', { name: 'Reservering overslaan' }));
    fireEvent.click(within(dry).getByRole('button', { name: 'Proefimport starten' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/imports/${JOB}/dry-run`)).toBe(1));
    const call = api.calls.find((c) => c.key === `POST ${BASE}/imports/${JOB}/dry-run`)!;
    expect(call.body).toEqual({ version: 4, occupancy: 'skip', dietary: null });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    expect(await screen.findByText(/De proefimport loopt/)).toBeVisible();
  });

  it('the owner may permit dietary data with a lawful basis; another basis must be explained', async () => {
    const api = setup(
      job(),
      { [`POST ${BASE}/imports/${JOB}/dry-run`]: () => ({ status: 202, body: job({ status: 'validating' }) }) },
      OWNER,
    );
    const dry = await openJob();
    const dietary = within(dry).getByTestId('import-dietary');
    fireEvent.click(within(dietary).getByRole('checkbox', { name: /Allergie- en dieetgegevens/ }));
    fireEvent.click(within(dietary).getByRole('radio', { name: 'Een andere wettelijke grondslag' }));
    const run = within(dry).getByRole('button', { name: 'Proefimport starten' });
    expect(run).toBeDisabled();
    fireEvent.change(within(dietary).getByLabelText(/Grondslag/), { target: { value: 'Overeenkomst met de gast' } });
    fireEvent.click(run);
    await waitFor(() => expect(api.count(`POST ${BASE}/imports/${JOB}/dry-run`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/imports/${JOB}/dry-run`)!.body).toEqual({
      version: 4,
      occupancy: 'without_table',
      dietary: { lawfulBasis: 'other', note: 'Overeenkomst met de gast' },
    });
  });

  it('shows the figures, what is not imported, the conversions and how many rows wait', async () => {
    setup(validated());
    const dry = await openJob();
    const figures = await within(dry).findByTestId('import-preview');
    expect(within(figures).getByTestId('fig-guests-new')).toHaveTextContent('Nieuwe gasten6');
    expect(within(figures).getByTestId('fig-reservations-importable')).toHaveTextContent('Te importeren8');
    expect(within(figures).getByTestId('fig-rows-invalid')).toHaveTextContent('Ongeldig3');
    expect(within(figures).getByTestId('import-not-ready')).toHaveTextContent('4 rijen wachten op je beslissing');
    expect(within(figures).getByTestId('import-dietary-state')).toHaveTextContent('worden niet geïmporteerd');
    expect(within(figures).getByTestId('import-invalid')).toHaveTextContent('3 rijen kunnen niet worden geïmporteerd');
    expect(within(figures).getByText('“Bevestigd” wordt Bevestigd (13 rijen)')).toBeVisible();
    expect(within(dry).getByRole('button', { name: 'Proefimport opnieuw starten' })).toBeVisible();
  });

  it('every row decided says so; the share mapped as proposed is a percentage', async () => {
    setup(validated({ pending: 0, invalid: 0, ready: true, causes: [], unmappedValues: [], mappedAutomatically: 0.9 }));
    const dry = await openJob();
    expect(await within(dry).findByTestId('import-ready')).toHaveTextContent('Geen rij wacht nog op een beslissing');
    expect(within(dry).queryByTestId('import-exceptions')).toBeNull();
    expect(within(dry).queryByTestId('import-invalid')).toBeNull();
    expect(within(dry).getByText('90% van de kolommen is gekoppeld zoals Guestit voorstelde.')).toBeVisible();
  });

  it('after a run with dietary data permitted, the permission stays chosen for the next run', async () => {
    const api = setup(
      job({
        status: 'validated',
        version: 5,
        preview: preview({
          dietary: {
            included: true,
            lawfulBasis: 'consent',
            note: null,
            grantedBy: '0192f0a0-0000-7000-8000-00000000e001',
            grantedAt: '2026-11-19T09:01:00.000Z',
          },
        }),
      }),
      { [`POST ${BASE}/imports/${JOB}/dry-run`]: () => ({ status: 202, body: job({ status: 'validating' }) }) },
      OWNER,
    );
    const dry = await openJob();
    expect(within(dry).getByRole('checkbox', { name: /Allergie- en dieetgegevens/ })).toBeChecked();
    fireEvent.click(within(dry).getByRole('button', { name: 'Proefimport opnieuw starten' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/imports/${JOB}/dry-run`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/imports/${JOB}/dry-run`)!.body).toMatchObject({
      dietary: { lawfulBasis: 'consent', note: null },
    });
  });

  it('maps an unknown value onto a status and saves it with the mapping in force', async () => {
    const api = setup(validated(), { [`POST ${BASE}/imports/${JOB}/map`]: () => ok(job({ version: 6 })) });
    const dry = await openJob();
    const values = await within(dry).findByTestId('import-values');
    fireEvent.change(within(values).getByRole('combobox', { name: 'Betekenis van “Misschien”' }), {
      target: { value: 'request' },
    });
    fireEvent.click(within(values).getByRole('button', { name: 'Waarden opslaan' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/imports/${JOB}/map`)).toBe(1));
    const body = api.calls.find((c) => c.key === `POST ${BASE}/imports/${JOB}/map`)!.body as {
      version: number;
      mappings: unknown[];
      valueMappings: unknown[];
    };
    expect(body.version).toBe(5);
    expect(body.mappings).toHaveLength(7);
    expect(body.valueMappings).toEqual([
      { sourceColumn: 'Status', sourceValue: 'Bevestigd', targetValue: 'confirmed' },
      { sourceColumn: 'Status', sourceValue: 'Misschien', targetValue: 'request' },
    ]);
    expect(await screen.findByText(/Start de proefimport opnieuw/)).toBeVisible();
  });

  it('says plainly when a block or a consent was not read: imported as not blocked, no consent', async () => {
    setup(
      validated({
        notices: [
          { field: 'guest.blocked', code: 'ignored_value', count: 2 },
          { field: 'guest.marketingConsent', code: 'ignored_value', count: 1 },
          { field: 'guest.status', code: 'ignored_value', count: 3 },
        ],
      }),
    );
    const dry = await openJob();
    await within(dry).findByTestId('import-preview');
    const texts = within(dry)
      .getAllByTestId('import-notice-ignored_value')
      .map((el) => el.textContent);
    expect(texts).toEqual([
      'Geblokkeerd: 2 waarden zijn niet te lezen; die gasten worden geïmporteerd als niet geblokkeerd. Controleer ze voor de import.',
      'Toestemming nieuwsbrief: 1 waarde is niet te lezen; voor die gast wordt geen toestemming vastgelegd.',
      expect.stringContaining('3 rijen worden zonder deze waarde geïmporteerd'),
    ]);
  });

  it('maps an unknown salutation and guest status (DR-189); counts new profiles past retention; shows notices', async () => {
    const base = job();
    const extra = [
      ['Civility', 'guest.salutation'],
      ['Guest Status', 'guest.status'],
    ] as const;
    const zenchef: ImportJob = {
      ...base,
      status: 'validated',
      version: 5,
      schema: {
        ...base.schema!,
        columns: [
          ...base.schema!.columns,
          ...extra.map(([name]) => ({
            name,
            inferredType: 'text' as const,
            samples: [],
            nullRatio: 0,
            uniqueRatio: 0.1,
          })),
        ],
      },
      mapping: {
        ...base.mapping!,
        entries: [
          ...base.mapping!.entries,
          ...extra.map(([sourceColumn, targetField]) => ({ ...base.mapping!.entries[0]!, sourceColumn, targetField })),
        ],
      },
      preview: preview({
        guests: {
          new: 6,
          existing: 1,
          updated: 0,
          merged: 0,
          contactOnly: 1,
          possibleDuplicates: 2,
          beyondRetention: 2,
        },
        unmappedValues: [
          { field: 'guest.salutation', value: 'Dr', count: 2 },
          { field: 'guest.status', value: 'VIP', count: 3 },
        ],
        notices: [
          { field: 'guest.emailAlt', code: 'shared_value', count: 3 },
          { field: 'guest.birthday', code: 'ignored_value', count: 2 },
          { field: 'guest.country', code: 'ignored_value', count: 1 },
          { field: 'guest.noteField', code: 'too_long', count: 1 },
          { field: 'guest.notes', code: 'not_filled', count: 4 },
        ],
        newGuestTags: ['No-show', 'VIP 1'],
      }),
    };
    const api = setup(zenchef, { [`POST ${BASE}/imports/${JOB}/map`]: () => ok(job({ version: 6 })) });
    const dry = await openJob();
    expect(await within(dry).findByTestId('import-beyond-retention')).toHaveTextContent(
      '2 nieuwe profielen krijgen een laatste activiteit van vóór de bewaartermijn',
    );
    expect(within(dry).getByTestId('import-notice-shared_value')).toHaveTextContent(
      'Tweede e-mail (alleen zonder eigen e-mail): 3 rijen worden zonder deze waarde geïmporteerd',
    );
    // Every value left out is counted per field before the commit (DR-189).
    expect(
      within(dry)
        .getAllByTestId('import-notice-ignored_value')
        .map((n) => n.textContent),
    ).toEqual([
      'Verjaardag (dag en maand, geen jaar): 2 rijen worden zonder deze waarde geïmporteerd, omdat de waarde niet te lezen is.',
      'Land: 1 rij wordt zonder deze waarde geïmporteerd, omdat de waarde niet te lezen is.',
    ]);
    expect(within(dry).getByTestId('import-notice-too_long')).toHaveTextContent(
      'Regel in gastnotitie: 1 rij wordt zonder deze regels geïmporteerd, omdat de notitie dan te lang wordt.',
    );
    expect(within(dry).getByTestId('import-notice-not_filled')).toHaveTextContent(
      '4 rijen hebben een waarde die niet bij de gast komt, omdat de gast al een andere heeft',
    );
    expect(within(dry).getByTestId('import-new-tags')).toHaveTextContent(
      '2 gasttags bestaan nog niet en komen bij de gasten: No-show, VIP 1.',
    );
    const values = within(dry).getByTestId('import-values');
    const dr = within(values).getByRole('combobox', { name: 'Betekenis van “Dr”' }) as HTMLSelectElement;
    expect(Array.from(dr.options).map((o) => o.value)).toEqual(['', 'mr', 'mrs', 'family', 'company', 'none']);
    expect(within(dr).getByRole('option', { name: 'Mevr.' })).toBeInTheDocument();
    expect(within(dr).getByRole('option', { name: 'Geen' })).toBeInTheDocument();
    const vip = within(values).getByRole('combobox', { name: 'Betekenis van “VIP”' }) as HTMLSelectElement;
    expect(Array.from(vip.options).map((o) => o.value)).toEqual([
      '',
      'excellent',
      'very_good',
      'good',
      'issue',
      'none',
    ]);
    expect(within(vip).getByRole('option', { name: 'Geen tag' })).toBeInTheDocument();
    fireEvent.change(dr, { target: { value: 'none' } });
    fireEvent.change(vip, { target: { value: 'excellent' } });
    fireEvent.click(within(values).getByRole('button', { name: 'Waarden opslaan' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/imports/${JOB}/map`)).toBe(1));
    const body = api.calls.find((c) => c.key === `POST ${BASE}/imports/${JOB}/map`)!.body as {
      valueMappings: unknown[];
    };
    expect(body.valueMappings).toEqual([
      { sourceColumn: 'Status', sourceValue: 'Bevestigd', targetValue: 'confirmed' },
      { sourceColumn: 'Civility', sourceValue: 'Dr', targetValue: 'none' },
      { sourceColumn: 'Guest Status', sourceValue: 'VIP', targetValue: 'excellent' },
    ]);
  });

  it('lists exceptions with their cause; a guest group is decided once; a merge needs guest.merge', async () => {
    setup(validated());
    const dry = await openJob();
    const list = await within(dry).findByTestId('import-exceptions');
    const rows = await within(list).findAllByTestId('import-exception');
    expect(rows.map((row) => row.dataset.row)).toEqual(['4', '5', '7', '8', '14']);
    expect(within(rows[3]!).getByText(/deze tijd bestaat niet/)).toBeVisible();
    expect(within(rows[4]!).getByText('Zelfde gast als rij 4: daar beslist.')).toBeVisible();
    expect(within(rows[4]!).queryByRole('radio')).toBeNull();
    expect(
      within(rows[0]!).getByRole('radio', { name: /Bestaande gast Chloé Martin .* komt overeen op telefoon/ }),
    ).toBeVisible();
    // A Location Manager may link, but not merge.
    expect(within(rows[1]!).queryByRole('radio', { name: /samenvoegen/ })).toBeNull();
    expect(within(rows[1]!).getByText(/recht nodig om gasten samen te voegen/)).toBeVisible();
  });

  it('saves one decision per group and the chosen reading of a double hour', async () => {
    const api = setup(
      validated(),
      { [`POST ${BASE}/imports/${JOB}/resolve`]: () => ok(validated({ pending: 0, ready: true })) },
      OWNER,
    );
    const dry = await openJob();
    const rows = await within(dry).findAllByTestId('import-exception');
    fireEvent.click(within(rows[0]!).getByRole('radio', { name: /Bestaande gast Chloé Martin/ }));
    fireEvent.click(
      within(rows[1]!).getByRole('radio', {
        name: 'Eva Visser samenvoegen met Dirk Visser en koppelen aan Dirk Visser',
      }),
    );
    fireEvent.click(within(rows[2]!).getByRole('radio', { name: /De tweede 02:30/ }));
    fireEvent.click(within(dry).getByRole('button', { name: '3 beslissingen opslaan' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/imports/${JOB}/resolve`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/imports/${JOB}/resolve`)!.body).toEqual({
      version: 5,
      decisions: [
        { kind: 'identity', group: 'g4', resolution: 'link', guestId: CHLOE, mergeGuestId: null },
        { kind: 'identity', group: 'g5', resolution: 'merge', guestId: DIRK, mergeGuestId: EVA },
        { kind: 'time', recordId: '0192f0a0-0000-7000-8000-00000000d007', occurrence: 'second' },
      ],
    });
    expect(await screen.findByText(/Beslissingen opgeslagen/)).toBeVisible();
  });

  it('filters the exceptions by cause', async () => {
    const api = setup(validated());
    const dry = await openJob();
    await within(dry).findAllByTestId('import-exception');
    fireEvent.click(within(dry).getByTestId('cause-ambiguous_time'));
    await waitFor(() => expect(api.count(`GET ${BASE}/imports/${JOB}/exceptions`)).toBe(2));
    expect(within(dry).getByText(/komt twee keer voor in de nacht/)).toBeVisible();
  });

  it('a decision that no longer fits says so', async () => {
    setup(validated(), { [`POST ${BASE}/imports/${JOB}/resolve`]: () => error(409, 'STALE_VERSION') });
    const dry = await openJob();
    const rows = await within(dry).findAllByTestId('import-exception');
    fireEvent.click(within(rows[0]!).getByRole('radio', { name: 'Een nieuwe gast' }));
    fireEvent.click(within(dry).getByRole('button', { name: '1 beslissing opslaan' }));
    expect(await screen.findByText(/De import is intussen gewijzigd/)).toBeVisible();
  });
});

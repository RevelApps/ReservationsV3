import type { ImportJob, MappingEntry, SourceSchema } from '@guestit/contracts';
import { createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS } from '../../test/reservation-fixtures';

// Block B23 component tests: Settings → Data → Import (AIMIG-001..004;
// DR-101). The server reads the file, proposes and checks the mapping; these
// tests check what the screen sends (the raw file, the version read, every
// column once), that it waits for the analysis, explains the AI outcome and
// each level, and keeps a field to one column.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const MANAGER = [...ALL_PERMISSIONS, 'import.execute'];
const JOB = '0192f0a0-0000-7000-8000-00000000a001';

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

const schema: SourceSchema = {
  sourceType: 'csv',
  encoding: 'utf-8',
  sheet: null,
  recordCount: 6,
  columns: [
    { name: 'Datum', inferredType: 'date', samples: ['14-03-2026'], nullRatio: 0, uniqueRatio: 0.5 },
    { name: 'Personen', inferredType: 'phone', samples: ['0612345678'], nullRatio: 0, uniqueRatio: 1 },
    { name: 'Naam', inferredType: 'text', samples: ['Anna de Vries'], nullRatio: 0, uniqueRatio: 1 },
  ],
};

function entry(overrides: Partial<MappingEntry>): MappingEntry {
  return {
    sourceColumn: 'Datum',
    targetField: 'reservation.date',
    confidence: 0.95,
    level: 'high',
    origin: 'ai',
    rationale: null,
    sampleValid: 1,
    issues: [],
    ...overrides,
  };
}

function job(overrides: Partial<ImportJob> = {}): ImportJob {
  return {
    id: JOB,
    organisationId: ORG,
    locationId: LOC_A,
    status: 'analyzed',
    filename: 'export.csv',
    sourceType: 'csv',
    fileSize: 700,
    fileHash: 'a'.repeat(64),
    sameFileAs: null,
    failure: null,
    ai: {
      outcome: 'proposed',
      provider: 'simulated',
      modelVersion: 'simulated-1',
      rejection: null,
      usage: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: null },
    },
    source: null,
    template: null,
    batch: null,
    notes: [],
    extraction: null,
    categories: null,
    schema,
    mapping: {
      version: 1,
      origin: 'ai',
      entries: [
        entry({}),
        entry({
          sourceColumn: 'Personen',
          targetField: 'reservation.partySize',
          level: 'low',
          sampleValid: 0,
          issues: ['type_mismatch', 'sample_invalid'],
        }),
        entry({ sourceColumn: 'Naam', targetField: null, confidence: null, level: 'low', sampleValid: null }),
      ],
      valueMappings: [],
      missing: [],
    },
    createdAt: '2026-11-19T09:00:00.000Z',
    analyzedAt: '2026-11-19T09:00:05.000Z',
    preview: null,
    commit: null,
    reconciliation: null,
    rollback: null,
    version: 2,
    ...overrides,
  };
}

const summary = (j: ImportJob) => {
  const {
    schema: _schema,
    mapping: _mapping,
    preview: _preview,
    commit: _commit,
    reconciliation: _reconciliation,
    rollback: _rollback,
    ...rest
  } = j;
  return rest;
};

function setup(handlers: Record<string, Handler> = {}, permissions = MANAGER) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/imports`]: () => ok({ items: [summary(job())] }),
    [`GET ${BASE}/imports/${JOB}`]: () => ok(job()),
    ...handlers,
  });
}

const open = async () => {
  renderApp(`/l/${LOC_A}/settings/import`);
  return screen.findByRole('heading', { name: 'Gegevens importeren', level: 1 });
};

const openJob = async () => {
  const row = await screen.findByTestId('import-row');
  fireEvent.click(within(row).getByRole('button', { name: 'Openen' }));
  return screen.findByTestId('import-detail');
};

function choose(file: File) {
  const input = screen.getByTestId('import-file') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
}

describe('data import (block B23; AIMIG-001..004)', () => {
  it('says nothing is imported before the dry run is reviewed and lists earlier imports', async () => {
    setup();
    expect(await open()).toBeVisible();
    // Block B25: the import exists now; the note says when it happens.
    expect(screen.getByRole('note')).toHaveTextContent(
      'Er wordt niets geïmporteerd voordat je de proefimport hebt bekeken en op Import starten klikt',
    );
    const row = await screen.findByTestId('import-row');
    expect(within(row).getByText('export.csv')).toBeVisible();
    expect(within(row).getByText('Koppeling nakijken')).toBeVisible();
  });

  it('the menu shows Import only with import.execute', async () => {
    setup(
      {},
      ALL_PERMISSIONS.filter((p) => p !== 'settings.modify'),
    );
    renderApp(`/l/${LOC_A}/settings/general`);
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('link', { name: 'Importeren' })).toBeNull();
  });

  it('uploads the raw file, then asks for the analysis with the version it got, and waits for it', async () => {
    let polls = 0;
    const api = setup({
      [`POST ${BASE}/imports`]: () => ok(job({ status: 'uploaded', version: 0, schema: null, mapping: null })),
      [`POST ${BASE}/imports/${JOB}/analyze`]: () =>
        ok(job({ status: 'analyzing', version: 1, schema: null, mapping: null })),
      [`GET ${BASE}/imports/${JOB}`]: () => {
        polls += 1;
        return ok(polls < 2 ? job({ status: 'analyzing', version: 1, schema: null, mapping: null }) : job());
      },
    });
    await open();
    const file = new File(['Datum;Personen\n14-03-2026;4\n'], 'export.csv', { type: 'text/csv' });
    choose(file);
    expect(await screen.findByText(/wordt geanalyseerd/)).toBeVisible();
    const upload = api.calls.find((c) => c.key === `POST ${BASE}/imports`)!;
    expect(upload.body).toBe(file);
    expect(upload.headers['Content-Type']).toBe('application/octet-stream');
    const fetchMock = vi.mocked(fetch);
    expect(String(fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')![0])).toContain(
      'filename=export.csv',
    );
    const analyze = api.calls.find((c) => c.key === `POST ${BASE}/imports/${JOB}/analyze`)!;
    expect(analyze.body).toEqual({ version: 0 });
    expect(analyze.headers['Idempotency-Key']).toBeTruthy();
    await waitFor(() => expect(screen.getAllByTestId('import-column')).toHaveLength(3), { timeout: 4000 });
  });

  // FEAT-027 (DR-178 c supersedes DR-101 c): old Excel is read now; an old Word file is refused with a way out.
  it('explains a refused old Word file', async () => {
    setup({ [`POST ${BASE}/imports`]: () => error(415, 'IMPORT_DOC') });
    await open();
    choose(new File(['x'], 'brief.doc', { type: 'application/msword' }));
    expect(await screen.findByText(/Sla het bestand op als \.docx of PDF/)).toBeVisible();
  });

  it('shows each column with its proposal, confidence and level; nonsense is Low with the reason', async () => {
    setup();
    await open();
    const detail = await openJob();
    expect(within(detail).getByTestId('import-ai')).toHaveTextContent('Guestit stelt een koppeling voor');
    expect(within(detail).getByText('6 rijen en 3 kolommen gevonden (CSV)')).toBeVisible();
    const [datum, personen, naam] = within(detail).getAllByTestId('import-column');
    expect(within(datum!).getByRole('combobox')).toHaveValue('reservation.date');
    expect(within(datum!).getByText('95%')).toBeVisible();
    expect(within(datum!).getByText('Hoog')).toBeVisible();
    expect(within(personen!).getByText('Laag')).toBeVisible();
    expect(within(personen!).getByText('soort waarde past niet · voorbeeldrijen kloppen niet')).toBeVisible();
    expect(within(naam!).getByRole('combobox')).toHaveValue('');
    expect(within(naam!).getByText('Nakijken')).toBeVisible();
  });

  it('FEAT-027: shows the saved template used and the recognised source, with its certainty, as an estimate', async () => {
    setup({
      [`GET ${BASE}/imports/${JOB}`]: () =>
        ok(
          job({
            ai: { ...job().ai, outcome: 'template' },
            template: { id: JOB, version: 2, match: 'partial', matchedColumns: 2, totalColumns: 3, platform: null },
            source: {
              platform: 'Voorbeeldsysteem',
              recognised: 'Voorbeeldsysteem',
              confidence: 0.84,
              evidence: [],
              ambiguities: [],
              categories: ['reservations'],
            },
            mapping: {
              ...job().mapping!,
              entries: job().mapping!.entries.map((e) => ({ ...e, origin: 'template' as const })),
            },
          }),
        ),
    });
    await open();
    const detail = await openJob();
    expect(within(detail).getByTestId('import-ai')).toHaveTextContent('opgeslagen koppeling is overgenomen');
    expect(within(detail).getByTestId('import-template')).toHaveTextContent('v2 gebruikt voor 2 van 3 kolommen');
    expect(within(detail).getByTestId('import-source')).toHaveTextContent(
      'Herkende bron: Voorbeeldsysteem (84% zeker)',
    );
    expect(within(detail).getByTestId('import-source')).toHaveTextContent('geen gegarandeerde compatibiliteit');
    expect(within(detail).getAllByText('Uit opgeslagen koppeling').length).toBeGreaterThan(0);
  });

  it('FEAT-027: a source below the threshold shows as not recognised', async () => {
    setup({
      [`GET ${BASE}/imports/${JOB}`]: () =>
        ok(
          job({
            source: {
              platform: 'Misschien',
              recognised: null,
              confidence: 0.3,
              evidence: [],
              ambiguities: [],
              categories: [],
            },
          }),
        ),
    });
    await open();
    const detail = await openJob();
    expect(within(detail).getByTestId('import-source')).toHaveTextContent('Bron niet herkend');
    expect(within(detail).queryByText(/Misschien/)).toBeNull();
  });

  it('with the AI off, every column starts unmapped; saving sends every column once with the version read', async () => {
    const api = setup({
      [`GET ${BASE}/imports/${JOB}`]: () =>
        ok(
          job({
            ai: {
              outcome: 'off',
              provider: null,
              modelVersion: null,
              rejection: null,
              usage: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: null },
            },
            mapping: null,
          }),
        ),
      [`POST ${BASE}/imports/${JOB}/map`]: () => ok(job({ status: 'mapped', version: 3 })),
    });
    await open();
    const detail = await openJob();
    expect(within(detail).getByTestId('import-ai')).toHaveTextContent('koppel de kolommen zelf');
    const selects = within(detail).getAllByRole('combobox');
    expect(selects.map((s) => (s as HTMLSelectElement).value)).toEqual(['', '', '']);
    fireEvent.change(within(detail).getByRole('combobox', { name: 'Veld voor kolom Datum' }), {
      target: { value: 'reservation.date' },
    });
    expect(within(detail).getByTestId('import-missing')).toHaveTextContent('Aantal personen');
    fireEvent.click(within(detail).getByRole('button', { name: 'Koppeling opslaan' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/imports/${JOB}/map`)).toBe(1));
    const body = api.calls.find((c) => c.key === `POST ${BASE}/imports/${JOB}/map`)!.body;
    expect(body).toEqual({
      version: 2,
      mappings: [
        { sourceColumn: 'Datum', targetField: 'reservation.date' },
        { sourceColumn: 'Personen', targetField: null },
        { sourceColumn: 'Naam', targetField: null },
      ],
      valueMappings: [],
    });
    expect(await screen.findByText('Koppeling opgeslagen.')).toBeVisible();
  });

  it('DR-194 (D1): a bookings column of another location can only be ignored, and says why', async () => {
    const elders = {
      name: 'Bookings number Elders',
      inferredType: 'integer' as const,
      samples: ['12'],
      nullRatio: 0,
      uniqueRatio: 1,
      otherLocation: true,
    };
    const withOther = job({
      schema: { ...schema, columns: [...schema.columns, elders] },
      mapping: {
        ...job().mapping!,
        entries: [
          ...job().mapping!.entries,
          entry({ sourceColumn: elders.name, targetField: null, confidence: null, level: 'high', sampleValid: null }),
        ],
      },
    });
    setup({ [`GET ${BASE}/imports/${JOB}`]: () => ok(withOther) });
    await open();
    const detail = await openJob();
    const select = within(detail).getByRole('combobox', { name: 'Veld voor kolom Bookings number Elders' });
    expect(select).toHaveValue('');
    expect(select).toBeDisabled();
    expect(within(select).getAllByRole('option')).toHaveLength(1);
    const row = within(detail).getAllByTestId('import-column')[3]!;
    expect(within(row).getByText('Boekingen van een andere locatie: worden niet geïmporteerd.')).toBeVisible();
  });

  it('a field taken by one column cannot be chosen for another; a change is marked', async () => {
    setup();
    await open();
    const detail = await openJob();
    const naam = within(detail).getByRole('combobox', { name: 'Veld voor kolom Naam' });
    const taken = within(naam).getByRole('option', { name: 'Datum' }) as HTMLOptionElement;
    expect(taken.disabled).toBe(true);
    fireEvent.change(naam, { target: { value: 'guest.name' } });
    const row = within(detail).getAllByTestId('import-column')[2]!;
    expect(within(row).getByText('Gewijzigd')).toBeVisible();
  });

  it('a stale save says so', async () => {
    setup({ [`POST ${BASE}/imports/${JOB}/map`]: () => error(409, 'STALE_VERSION') });
    await open();
    const detail = await openJob();
    fireEvent.click(within(detail).getByRole('button', { name: 'Koppeling opslaan' }));
    expect(await screen.findByText(/De import is intussen gewijzigd/)).toBeVisible();
  });

  it('a save while a file of the upload is being imported says so', async () => {
    setup({ [`POST ${BASE}/imports/${JOB}/map`]: () => error(409, 'IMPORT_BATCH_COMMITTING') });
    await open();
    const detail = await openJob();
    fireEvent.click(within(detail).getByRole('button', { name: 'Koppeling opslaan' }));
    expect(await screen.findByText(/Een bestand van deze upload wordt geïmporteerd/)).toBeVisible();
  });

  it('a file that cannot be read shows why; the same file again is pointed out', async () => {
    setup({
      [`GET ${BASE}/imports/${JOB}`]: () =>
        ok(job({ status: 'failed', failure: 'xml_unsafe', schema: null, mapping: null, sameFileAs: JOB })),
    });
    await open();
    const detail = await openJob();
    expect(within(detail).getByRole('alert')).toHaveTextContent('om veiligheidsredenen niet gelezen');
    expect(within(detail).getByText(/eerder geüpload/)).toBeVisible();
    expect(within(detail).queryByRole('button', { name: 'Koppeling opslaan' })).toBeNull();
  });
});

describe('value mappings of the Zenchef guest fields (DR-189)', () => {
  it('keeps the salutation and guest-status mappings of columns still mapped; drops those of a column taken off', async () => {
    const columns = ['Naam', 'Civility', 'Guest Status'];
    const zenchef = job({
      schema: {
        ...schema,
        columns: columns.map((name) => ({ name, inferredType: 'text', samples: [], nullRatio: 0, uniqueRatio: 0.1 })),
      },
      mapping: {
        version: 1,
        origin: 'ai',
        entries: [
          entry({ sourceColumn: 'Naam', targetField: 'guest.name' }),
          entry({ sourceColumn: 'Civility', targetField: 'guest.salutation' }),
          entry({ sourceColumn: 'Guest Status', targetField: 'guest.status' }),
        ],
        valueMappings: [
          { sourceColumn: 'Civility', sourceValue: 'Ms', targetValue: 'mrs' },
          { sourceColumn: 'Guest Status', sourceValue: 'Normal', targetValue: 'none' },
        ],
        missing: [],
      },
    });
    const api = setup({
      [`GET ${BASE}/imports`]: () => ok({ items: [summary(zenchef)] }),
      [`GET ${BASE}/imports/${JOB}`]: () => ok(zenchef),
      [`POST ${BASE}/imports/${JOB}/map`]: () => ok({ ...zenchef, status: 'mapped', version: 3 }),
    });
    await open();
    const detail = await openJob();
    const civility = within(detail).getByRole('combobox', { name: 'Veld voor kolom Civility' });
    expect(civility).toHaveValue('guest.salutation');
    expect(within(civility).getByRole('option', { name: 'Aanhef' })).toBeInTheDocument();
    expect(within(detail).getByRole('combobox', { name: 'Veld voor kolom Guest Status' })).toHaveValue('guest.status');
    const saved = () =>
      api.calls
        .filter((c) => c.key === `POST ${BASE}/imports/${JOB}/map`)
        .map((c) => (c.body as { valueMappings: unknown[] }).valueMappings);
    fireEvent.click(within(detail).getByRole('button', { name: 'Koppeling opslaan' }));
    await waitFor(() => expect(saved()).toHaveLength(1));
    expect(saved()[0]).toEqual(zenchef.mapping!.valueMappings);

    // The editor shows the saved job again: read the column's field anew.
    fireEvent.change(await within(detail).findByRole('combobox', { name: 'Veld voor kolom Civility' }), {
      target: { value: '' },
    });
    fireEvent.click(within(detail).getByRole('button', { name: 'Koppeling opslaan' }));
    await waitFor(() => expect(saved()).toHaveLength(2));
    expect(saved()[1]).toEqual([{ sourceColumn: 'Guest Status', sourceValue: 'Normal', targetValue: 'none' }]);
  });
});

describe('dropping a file on the upload box', () => {
  const drop = (target: Element, files: File[], extra: Record<string, unknown> = {}) => {
    const event = createEvent.drop(target, { dataTransfer: { files, types: ['Files'], ...extra } });
    fireEvent(target, event);
    return event;
  };
  const box = () => screen.getByTestId('import-drop');
  const uploaded = (api: ReturnType<typeof setup>) => api.calls.filter((c) => c.key === `POST ${BASE}/imports`);

  it('uploads a dropped file the same way as a chosen one', async () => {
    const api = setup({
      [`POST ${BASE}/imports`]: () => ok(job({ status: 'uploaded', version: 0, schema: null, mapping: null })),
      [`POST ${BASE}/imports/${JOB}/analyze`]: () =>
        ok(job({ status: 'analyzing', version: 1, schema: null, mapping: null })),
    });
    await open();
    fireEvent.dragOver(box(), { dataTransfer: { files: [], types: ['Files'] } });
    expect(box()).toHaveClass('drag');
    const file = new File(['Datum;Personen\n14-03-2026;4\n'], 'export.csv', { type: 'text/csv' });
    expect(drop(box(), [file]).defaultPrevented).toBe(true);
    await waitFor(() => expect(uploaded(api)).toHaveLength(1));
    expect(uploaded(api)[0]!.body).toBe(file);
    expect(box()).not.toHaveClass('drag');
    // Clicking the box still opens the file chooser: the label stays tied to the input.
    expect(box()).toHaveAttribute('for', screen.getByTestId('import-file').id);
  });

  it('refuses a folder and says to drop files', async () => {
    const api = setup();
    await open();
    drop(box(), [new File([''], 'map')], { items: [{ webkitGetAsEntry: () => ({ isDirectory: true }) }] });
    expect(await screen.findByText('Sleep bestanden, geen map.')).toBeVisible();
    expect(uploaded(api)).toHaveLength(0);
  });

  it('keeps a file dropped beside the box from opening in the tab, only while the screen is open', async () => {
    setup();
    const { router } = renderApp(`/l/${LOC_A}/settings/import`);
    await screen.findByRole('heading', { name: 'Gegevens importeren', level: 1 });
    const file = new File(['a'], 'a.csv', { type: 'text/csv' });
    expect(drop(document.body, [file]).defaultPrevented).toBe(true);
    const over = createEvent.dragOver(document.body, { dataTransfer: { files: [], types: ['Files'] } });
    fireEvent(document.body, over);
    expect(over.defaultPrevented).toBe(true);
    // A drag that holds no file (text) is left alone.
    expect(drop(document.body, [], { types: ['text/plain'] }).defaultPrevented).toBe(false);
    await router.navigate(`/l/${LOC_A}/settings/general`);
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Gegevens importeren' })).toBeNull());
    expect(drop(document.body, [file]).defaultPrevented).toBe(false);
  });
});

import type { ImportJob, ReservationType, ServiceListSummary } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS } from '../../test/reservation-fixtures';

// FEAT-040 (DR-200): Reservations → "Reserveringen inladen". The server reads
// and checks the lists; these tests check what the screen does with many days:
// one upload per file, a refused file does not stop the others, the days are
// imported in order of date with the chosen type, nothing is imported before
// the button is pressed, and a day that needs a choice waits.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const PATH = `/l/${LOC_A}/reservations/import`;
const MANAGER = [...ALL_PERMISSIONS, 'import.execute'];
const TYPE = '0192f0a0-0000-7000-8000-00000000c001';

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

const list = (date: string, extra: Partial<ServiceListSummary> = {}): ServiceListSummary => ({
  platform: 'Zenchef',
  date,
  reservations: 5,
  guests: 15,
  printedGuests: 15,
  severalTables: 0,
  checkRemarks: 0,
  blockers: [],
  ...extra,
});

const id = (n: number) => `0192f0a0-0000-7000-8000-00000000e00${n}`;

function jobOf(n: number, summary: ServiceListSummary, overrides: Partial<ImportJob> = {}): ImportJob {
  return {
    id: id(n),
    organisationId: ORG,
    locationId: LOC_A,
    status: 'uploaded',
    filename: `dag-${n}.pdf`,
    sourceType: 'pdf',
    fileSize: 900,
    fileHash: 'c'.repeat(64),
    sameFileAs: null,
    failure: null,
    ai: {
      outcome: 'template',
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
      sourceType: 'pdf',
      encoding: 'utf-8',
      sheet: null,
      recordCount: summary.reservations,
      columns: [{ name: 'Datum', inferredType: 'date', samples: [], nullRatio: 0, uniqueRatio: 1 }],
      serviceList: summary,
    },
    mapping: {
      version: 1,
      origin: 'ai',
      entries: [
        {
          sourceColumn: 'Datum',
          targetField: 'reservation.date',
          confidence: 1,
          level: 'high',
          origin: 'ai',
          rationale: null,
          sampleValid: 1,
          issues: [],
        },
      ],
      valueMappings: [],
      missing: [],
    },
    preview: {
      run: 1,
      ranAt: '2026-12-23T09:01:00.000Z',
      occupancy: 'without_table',
      dietary: { included: false, lawfulBasis: null, note: null, grantedBy: null, grantedAt: null },
      records: summary.reservations,
      guests: { new: 5, existing: 0, updated: 0, merged: 0, contactOnly: 0, possibleDuplicates: 0 },
      reservations: { importable: summary.reservations, withoutTable: 0, history: 0, duplicate: 0, skipped: 0 },
      pending: 0,
      invalid: 0,
      mappedAutomatically: 0,
      causes: [],
      statusConversions: [],
      unmappedValues: [],
      ready: true,
    },
    commit: null,
    reconciliation: null,
    rollback: null,
    createdAt: '2026-12-23T09:00:00.000Z',
    analyzedAt: '2026-12-23T09:00:05.000Z',
    version: 1,
    ...overrides,
  };
}

const committed = (job: ImportJob): ImportJob => ({
  ...job,
  status: 'committed',
  commit: {
    run: 1,
    total: 5,
    done: 5,
    guests: { created: 5, updated: 0, merged: 0 },
    reservations: { created: 5 },
    skipped: 0,
    failed: 0,
    committedBy: '0192f0a0-0000-7000-8000-00000000f001',
    startedAt: '2026-12-23T09:02:00.000Z',
    finishedAt: '2026-12-23T09:02:04.000Z',
    stopReason: null,
    resumable: false,
  },
});

const type: ReservationType = {
  id: TYPE,
  name: 'Kerstlunch',
  colour: '#a8761f',
  active: true,
  translations: {},
  availability: { zoneIds: [], days: [], validFrom: '2026-12-25', validUntil: '2026-12-25' },
  visibility: 'public',
  position: 0,
  usage: 0,
  version: 1,
};

type Refusal = ReturnType<typeof error>;

/** Each upload answers with the next day; every later step of a job succeeds at once. */
function setup(days: (ImportJob | Refusal)[], permissions: string[] = MANAGER, extra: Record<string, Handler> = {}) {
  const queue = [...days];
  const handlers: Record<string, Handler> = {
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reservation-types`]: () => ok({ items: [type] }),
    [`GET ${BASE}/imports`]: () => ok({ items: [] }),
    [`POST ${BASE}/imports`]: () => {
      const next = queue.shift()!;
      return 'status' in next && 'body' in next ? next : ok(next);
    },
  };
  for (const day of days) {
    if ('body' in day) continue;
    const at = `${BASE}/imports/${day.id}`;
    handlers[`GET ${at}`] = () => ok({ ...day, status: 'validated' });
    handlers[`POST ${at}/analyze`] = () => ok({ ...day, status: 'analyzed' });
    handlers[`POST ${at}/map`] = () => ok({ ...day, status: 'mapped' });
    handlers[`POST ${at}/dry-run`] = () => ok({ ...day, status: 'validated' });
    handlers[`POST ${at}/commit`] = () => ok(committed(day));
  }
  return fakeApi({ ...handlers, ...extra });
}

const files = (...names: string[]) => names.map((name) => new File(['%PDF-1.4'], name, { type: 'application/pdf' }));
const choose = async (chosen: File[]) =>
  fireEvent.change(await screen.findByTestId('service-list-files'), { target: { files: chosen } });
const button = () => screen.getByTestId('service-list-import');

describe('loading the lists of many days', () => {
  it('reads every file, keeps going after a refused one, and imports by date with the chosen type', async () => {
    const { calls } = setup([
      jobOf(1, list('2026-12-26')),
      error(422, 'IMPORT_NOT_SERVICE_LIST'),
      jobOf(2, list('2026-12-25', { severalTables: 2, blockers: [{ time: '11:30', tables: 27 }] })),
    ]);
    renderApp(PATH);
    await choose(files('b.pdf', 'brief.pdf', 'a.pdf'));
    await waitFor(() => expect(button()).toBeEnabled());

    const rows = screen.getAllByTestId('service-list-day');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('27 tafels dichtgezet');
    expect(rows[0]).toHaveTextContent('2 reserveringen komen zonder tafel');
    expect(rows[2]).toHaveTextContent('Dit is geen afgedrukte lijst uit Zenchef.');
    expect(button()).toHaveTextContent('10 reserveringen inladen');
    const uploads = calls.filter((call) => call.key.startsWith(`POST ${BASE}/imports`));
    expect(uploads.some((call) => call.key.endsWith('/commit'))).toBe(false);

    fireEvent.change(within(rows[0]!).getByRole('combobox'), { target: { value: TYPE } });
    fireEvent.click(button());
    await waitFor(() => expect(screen.getAllByText('Ingeladen')).toHaveLength(2));
    const order = calls.filter((call) => call.key.endsWith('/commit')).map((call) => call.key);
    expect(order).toEqual([`POST ${BASE}/imports/${id(2)}/commit`, `POST ${BASE}/imports/${id(1)}/commit`]);
    const checks = calls.filter((call) => call.key === `POST ${BASE}/imports/${id(2)}/dry-run`);
    expect(checks.at(-1)!.body).toMatchObject({
      types: { splitAt: '00:00', beforeTypeId: null, fromTypeId: TYPE },
    });
  });

  it('the same day twice is taken once', async () => {
    const twin = jobOf(2, list('2026-12-25'));
    const { calls } = setup([jobOf(1, list('2026-12-25')), twin], MANAGER, {
      [`POST ${BASE}/imports/${twin.id}/cancel`]: () => ok({ ...twin, status: 'cancelled' }),
    });
    renderApp(PATH);
    await choose(files('a.pdf', 'a-kopie.pdf'));
    await screen.findByText('Deze dag zit er al bij.');
    await waitFor(() => expect(button()).toHaveTextContent('5 reserveringen inladen'));
    expect(calls.some((call) => call.key.endsWith(`${twin.id}/cancel`))).toBe(true);
  });

  it('a day with guests to decide on waits; it is not imported by itself', async () => {
    const day = jobOf(1, list('2026-12-25'));
    const waiting = { ...day, status: 'validated' as const, preview: { ...day.preview!, pending: 1, ready: false } };
    const { calls } = setup([day], MANAGER, {
      [`POST ${BASE}/imports/${day.id}/dry-run`]: () => ok(waiting),
      [`GET ${BASE}/imports/${day.id}`]: () => ok(waiting),
      [`GET ${BASE}/imports/${day.id}/exceptions`]: () => ok({ items: [], nextCursor: null }),
    });
    renderApp(PATH);
    await choose(files('a.pdf'));
    await waitFor(() => expect(button()).toBeEnabled());
    fireEvent.click(button());
    await screen.findByText('Keuze nodig');
    expect(calls.some((call) => call.key.endsWith('/commit'))).toBe(false);
  });

  it('without the import permission there is no upload', async () => {
    setup([], [...ALL_PERMISSIONS]);
    renderApp(PATH);
    await screen.findByRole('alert');
    expect(screen.queryByTestId('service-list-files')).toBeNull();
  });
});

import type { ImportJob, ImportReportRow, ReservationType, ServiceListSummary } from '@guestit/contracts';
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

  // DR-213 (review 2026-12-24, 83-1..83-3, 83-5): nothing falls away in silence.
  describe('says what is not loaded, and what an undo leaves', () => {
    const DAY = '2026-12-25';
    const row = (n: number, time: string, name: string, extra: Partial<ImportReportRow>): ImportReportRow => ({
      rowNumber: n,
      guestAction: 'new',
      reservationAction: 'create',
      result: null,
      code: null,
      rollback: null,
      rollbackCode: null,
      issues: [],
      booking: { date: DAY, time, partySize: n, name },
      kept: false,
      ...extra,
    });
    const otherStatus = (n: number, time: string, name: string, extra: Partial<ImportReportRow> = {}) =>
      row(n, time, name, {
        reservationAction: 'error',
        issues: [{ field: 'reservation.status', code: 'unmapped_value' }],
        ...extra,
      });
    const reportOf = (job: ImportJob, rows: ImportReportRow[]) =>
      ok({
        importId: job.id,
        filename: job.filename,
        sourceType: 'pdf',
        fileHash: job.fileHash,
        status: job.status,
        mapping: { version: 1, entries: [] },
        preview: job.preview,
        commit: job.commit,
        durationSeconds: 1,
        reconciliation: null,
        rollback: job.rollback,
        rowsTotal: 5,
        rows,
      });
    /** A day with reservations of a status that is not known; the report follows the job. */
    const unknown = (words: Record<string, number>) => {
      const day = jobOf(1, list(DAY));
      const count = Object.values(words).reduce((sum, n) => sum + n, 0);
      day.mapping!.entries.push({
        ...day.mapping!.entries[0]!,
        sourceColumn: 'Status',
        targetField: 'reservation.status',
      });
      day.preview = {
        ...day.preview!,
        invalid: count,
        unmappedValues: Object.entries(words).map(([value, n]) => ({ field: 'reservation.status', value, count: n })),
      };
      return day;
    };
    const at = (day: ImportJob) => `${BASE}/imports/${day.id}`;

    it('asks what an unknown status means, once for all days, before anything is imported', async () => {
      const day = unknown({ Geweigerd: 2 });
      const told = { ...day, status: 'mapped' as const, version: 7 };
      const { calls } = setup([day], MANAGER, {
        [`GET ${at(day)}/report`]: () =>
          reportOf(day, [otherStatus(2, '18:00', 'Testgast Een'), otherStatus(4, '19:00', 'Testgast Twee')]),
        [`POST ${at(day)}/map`]: (body) =>
          ok((body as { valueMappings: unknown[] }).valueMappings.length > 0 ? told : { ...day, status: 'mapped' }),
      });
      renderApp(PATH);
      await choose(files('a.pdf'));
      const question = await screen.findByRole('combobox', { name: /2 reserveringen hebben.*“Geweigerd”/ });
      const [first] = screen.getAllByTestId('service-list-day');
      expect(first).toHaveTextContent('18:00 Testgast Een, 2 personen: andere status in Zenchef');
      expect(first).toHaveTextContent('19:00 Testgast Twee, 4 personen: andere status in Zenchef');
      // No answer yet: nothing can be loaded, and the button counts what is sure.
      await waitFor(() => expect(question).toBeEnabled());
      expect(button()).toBeDisabled();
      expect(button()).toHaveTextContent('3 reserveringen inladen');
      expect(first).toHaveTextContent('Keuze nodig');

      fireEvent.change(question, { target: { value: 'leave' } });
      expect(button()).toBeEnabled();
      expect(first).toHaveTextContent('Klaar om in te laden');
      expect(first).toHaveTextContent(
        '18:00 Testgast Een, 2 personen: wordt niet ingeladen (andere status in Zenchef)',
      );
      fireEvent.change(question, { target: { value: 'request' } });
      expect(button()).toHaveTextContent('5 reserveringen inladen');
      expect(first).not.toHaveTextContent('Testgast Een');

      fireEvent.click(button());
      await screen.findByText('Ingeladen');
      const saved = calls.filter((call) => call.key === `POST ${at(day)}/map`);
      expect(saved).toHaveLength(2);
      expect(saved[1]!.body).toMatchObject({
        valueMappings: [{ sourceColumn: 'Status', sourceValue: 'Geweigerd', targetValue: 'request' }],
      });
      // The check after it uses the saved answer.
      expect(calls.filter((call) => call.key === `POST ${at(day)}/dry-run`).at(-1)!.body).toMatchObject({ version: 7 });
    });

    it('two status words are two questions; what is left out is named after loading too', async () => {
      const day = unknown({ Geweigerd: 1, Wachtlijst: 1 });
      const done = { ...committed(day) };
      done.commit = { ...done.commit!, done: 5, reservations: { created: 4 }, failed: 1 };
      let loaded = false;
      const { calls } = setup([day], MANAGER, {
        [`GET ${at(day)}/report`]: () =>
          loaded
            ? reportOf(done, [otherStatus(2, '18:00', 'Testgast Een', { result: 'error', code: 'invalid' })])
            : reportOf(day, [otherStatus(2, '18:00', 'Testgast Een'), otherStatus(4, '19:00', 'Testgast Twee')]),
        [`POST ${at(day)}/commit`]: () => {
          loaded = true;
          return ok(done);
        },
      });
      renderApp(PATH);
      await choose(files('a.pdf'));
      fireEvent.change(await screen.findByRole('combobox', { name: /“Geweigerd”/ }), { target: { value: 'leave' } });
      expect(button()).toBeDisabled();
      fireEvent.change(screen.getByRole('combobox', { name: /“Wachtlijst”/ }), { target: { value: 'confirmed' } });
      await waitFor(() => expect(button()).toBeEnabled());
      expect(button()).toHaveTextContent('4 reserveringen inladen');
      fireEvent.click(button());
      await screen.findByText('Ingeladen');
      const [first] = screen.getAllByTestId('service-list-day');
      expect(first).toHaveTextContent('18:00 Testgast Een, 2 personen: niet ingeladen (andere status in Zenchef)');
      expect(first).not.toHaveTextContent('Testgast Twee');
      expect(first).toHaveTextContent('4 reserveringen toegevoegd.');
      expect(first).not.toHaveTextContent('overgeslagen');
      expect(calls.filter((call) => call.key === `POST ${at(day)}/map`).at(-1)!.body).toMatchObject({
        valueMappings: [{ sourceColumn: 'Status', sourceValue: 'Wachtlijst', targetValue: 'confirmed' }],
      });
    });

    /** One loaded day, undone; the report then has these rows. */
    async function undone(rows: ImportReportRow[] | null, skipped = 0) {
      const day = jobOf(1, list(DAY));
      const back: ImportJob = {
        ...committed(day),
        status: 'rolled_back',
        rollback: {
          reason: 'x',
          rolledBackBy: null,
          startedAt: '2026-12-23T10:00:00.000Z',
          finishedAt: '2026-12-23T10:00:01.000Z',
          reverted: 10 - skipped,
          skipped,
          unchanged: 0,
          failed: 0,
          stopReason: null,
        },
      };
      const next = jobOf(2, list(DAY));
      const { calls } = setup([day, next], MANAGER, {
        [`POST ${at(day)}/rollback`]: () => ok(back),
        [`GET ${at(day)}/report`]: () => (rows ? reportOf(back, rows) : error(500, 'INTERNAL')),
      });
      renderApp(PATH);
      await choose(files('a.pdf'));
      await waitFor(() => expect(button()).toBeEnabled());
      fireEvent.click(button());
      fireEvent.click(await screen.findByRole('button', { name: 'Ongedaan maken' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Annuleren' }));
      return calls;
    }
    const stays = (n: number, time: string, name: string) =>
      row(n, time, name, { result: 'created', rollback: 'skipped', rollbackCode: 'changed', kept: true });

    it('names the reservations an undo leaves, and the day can be loaded again', async () => {
      await undone([stays(4, '19:00', 'Testgast Twee')], 1);
      await screen.findByText('Deels ongedaan gemaakt');
      const [first] = screen.getAllByTestId('service-list-day');
      expect(first).toHaveTextContent('19:00 Testgast Twee, 4 personen: blijft staan');
      expect(first).toHaveTextContent('Reserveringen die na het inladen zijn gewijzigd, blijven staan.');
      expect(first).toHaveTextContent('4 reserveringen geannuleerd.');
      await choose(files('a.pdf'));
      await waitFor(() => expect(screen.getAllByTestId('service-list-day')).toHaveLength(2));
      await waitFor(() => expect(button()).toHaveTextContent('5 reserveringen inladen'));
      expect(screen.queryByText('Deze dag zit er al bij.')).toBeNull();
    });

    it('folds a long list of names, with the number in view', async () => {
      await undone(
        [1, 2, 3, 4, 5, 6].map((n) => stays(n, `1${n}:00`, `Testgast ${n}`)),
        6,
      );
      const more = await screen.findByText('6 reserveringen blijven staan');
      expect(more.closest('details')).not.toHaveAttribute('open');
      expect(within(more.closest('details')!).getAllByRole('listitem', { hidden: true })).toHaveLength(6);
    });

    it('an undo that took everything back says so, also when only a guest was left as it is', async () => {
      await undone(
        [row(2, '18:00', 'Testgast Een', { result: 'created', rollback: 'skipped', rollbackCode: 'changed' })],
        1,
      );
      await screen.findByText('Ongedaan gemaakt');
      const [first] = screen.getAllByTestId('service-list-day');
      expect(first).toHaveTextContent('5 reserveringen geannuleerd.');
      expect(first).not.toHaveTextContent('Testgast Een');
    });

    it('does not claim a full undo when the names cannot be read', async () => {
      await undone(null, 1);
      await screen.findByText('Deels ongedaan gemaakt');
      const [first] = screen.getAllByTestId('service-list-day');
      expect(first).toHaveTextContent('Reserveringen die na het inladen zijn gewijzigd, blijven staan.');
      expect(first).not.toHaveTextContent('geannuleerd');
    });

    it('counts what was there already, and does not name it', async () => {
      const day = jobOf(1, list(DAY, { reservations: 3 }));
      const done = { ...committed(day) };
      done.commit = { ...done.commit!, total: 3, done: 3, reservations: { created: 2 }, skipped: 1 };
      setup([day], MANAGER, {
        [`POST ${at(day)}/commit`]: () => ok(done),
        [`GET ${at(day)}/report`]: () =>
          reportOf(done, [row(4, '19:00', 'Testgast Twee', { result: 'duplicate', code: 'already_imported' })]),
      });
      renderApp(PATH);
      await choose(files('a.pdf'));
      await waitFor(() => expect(button()).toBeEnabled());
      fireEvent.click(button());
      await screen.findByText('Ingeladen');
      const [first] = screen.getAllByTestId('service-list-day');
      expect(first).toHaveTextContent('2 reserveringen toegevoegd. 1 stond er al in.');
      expect(first).not.toHaveTextContent('Testgast Twee');
    });

    it('a list with another layout has its own message; an unreadable phone is told', async () => {
      const day = jobOf(1, list(DAY));
      day.preview = { ...day.preview!, notices: [{ field: 'guest.phone', code: 'ignored_value', count: 1 }] };
      setup([error(422, 'IMPORT_SERVICE_LIST_LAYOUT'), day]);
      renderApp(PATH);
      await choose(files('b.pdf', 'a.pdf'));
      await screen.findByText(/Deze lijst ziet er anders uit dan we kennen/);
      expect(
        await screen.findByText('1 telefoonnummer is niet leesbaar; wat er staat, komt in de notitie'),
      ).toBeInTheDocument();
    });
  });

  it('without the import permission there is no upload', async () => {
    setup([], [...ALL_PERMISSIONS]);
    renderApp(PATH);
    await screen.findByRole('alert');
    expect(screen.queryByTestId('service-list-files')).toBeNull();
  });
});

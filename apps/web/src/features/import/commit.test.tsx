import type { ImportJob, ImportPreview, ImportProgress } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS } from '../../test/reservation-fixtures';

// Block B25 component tests: the import itself in Settings → Data → Import
// (AIMIG-010..013, IMPORT-006..009; ADR 0006; DR-103). The server writes,
// reconciles and rolls back; these tests check what the screen sends (the
// version read, the duplicate confirmation only after the server asked for
// it, a reason with the rollback), that it follows the progress, offers
// resume only for an interrupted import, and shows the result, the
// reconciliation, the report download and what the rollback skipped.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const JOB = '0192f0a0-0000-7000-8000-00000000e001';
const MANAGER = [...ALL_PERMISSIONS, 'import.execute'];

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
  guests: { new: 7, existing: 2, updated: 0, merged: 1, contactOnly: 1, possibleDuplicates: 0 },
  reservations: { importable: 12, withoutTable: 3, history: 1, duplicate: 1, skipped: 0 },
  pending: 0,
  invalid: 3,
  mappedAutomatically: 0,
  causes: [{ cause: 'invalid', count: 3 }],
  statusConversions: [],
  unmappedValues: [],
  ready: true,
  ...overrides,
});

const progress = (overrides: Partial<ImportProgress> = {}): ImportProgress => ({
  run: 1,
  total: 16,
  done: 16,
  guests: { created: 7, updated: 0, merged: 1 },
  reservations: { created: 12 },
  skipped: 1,
  failed: 3,
  committedBy: '0192f0a0-0000-7000-8000-00000000f001',
  startedAt: '2026-11-19T09:02:00.000Z',
  finishedAt: '2026-11-19T09:02:04.000Z',
  stopReason: null,
  resumable: false,
  ...overrides,
});

const RECONCILED = {
  checkedAt: '2026-11-19T09:02:04.000Z',
  items: [
    { item: 'rows' as const, expected: 16, actual: 16 },
    { item: 'guests_created' as const, expected: 7, actual: 7 },
    { item: 'guests_updated' as const, expected: 0, actual: 0 },
    { item: 'guests_merged' as const, expected: 1, actual: 1 },
    { item: 'reservations_created' as const, expected: 12, actual: 12 },
  ],
  differences: 0,
};

function job(overrides: Partial<ImportJob> = {}): ImportJob {
  return {
    id: JOB,
    organisationId: ORG,
    locationId: LOC_A,
    status: 'validated',
    filename: 'export.csv',
    sourceType: 'csv',
    fileSize: 900,
    fileHash: 'c'.repeat(64),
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
      columns: [{ name: 'Datum', inferredType: 'date', samples: [], nullRatio: 0, uniqueRatio: 1 }],
    },
    mapping: {
      version: 1,
      origin: 'manual',
      entries: [
        {
          sourceColumn: 'Datum',
          targetField: 'reservation.date',
          confidence: null,
          level: 'high',
          origin: 'manual',
          rationale: null,
          sampleValid: 1,
          issues: [],
        },
      ],
      valueMappings: [],
      missing: [],
    },
    preview: preview(),
    commit: null,
    reconciliation: null,
    rollback: null,
    createdAt: '2026-11-19T09:00:00.000Z',
    analyzedAt: '2026-11-19T09:00:05.000Z',
    version: 6,
    ...overrides,
  };
}

function setup(current: () => ImportJob, handlers: Record<string, Handler> = {}) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions: MANAGER })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/imports`]: () => {
      const { schema: _s, mapping: _m, preview: _p, commit: _c, reconciliation: _r, rollback: _b, ...rest } = current();
      return ok({ items: [rest] });
    },
    [`GET ${BASE}/imports/${JOB}`]: () => ok(current()),
    [`GET ${BASE}/imports/${JOB}/exceptions`]: () => ok({ run: 1, next: null, items: [] }),
    ...handlers,
  });
}

const openCommit = async () => {
  renderApp(`/l/${LOC_A}/settings/import`);
  const row = await screen.findByTestId('import-row');
  fireEvent.click(within(row).getByRole('button', { name: 'Openen' }));
  return screen.findByTestId('import-commit');
};

describe('the import (block B25; AIMIG-010..013)', () => {
  it('starts with the version read; a file imported before asks to confirm, then sends the confirmation', async () => {
    let current = job();
    let attempts = 0;
    const api = setup(() => current, {
      [`POST ${BASE}/imports/${JOB}/commit`]: (body) => {
        attempts += 1;
        if (!(body as { confirmDuplicate: boolean }).confirmDuplicate) return error(409, 'DUPLICATE_IMPORT');
        current = job({ status: 'committing', commit: progress({ done: 0, finishedAt: null }), version: 7 });
        return { status: 202, body: current };
      },
    });
    const section = await openCommit();
    expect(within(section).getByText(/Gasten krijgen geen bericht/)).toBeVisible();
    fireEvent.click(within(section).getByRole('button', { name: 'Import starten' }));
    const duplicate = await within(section).findByTestId('import-duplicate');
    expect(duplicate).toHaveTextContent('Dit bestand is al eerder geïmporteerd');
    const first = api.calls.find((c) => c.key === `POST ${BASE}/imports/${JOB}/commit`)!;
    expect(first.body).toEqual({ version: 6, confirmDuplicate: false });
    expect(first.headers['Idempotency-Key']).toBeTruthy();
    fireEvent.click(within(duplicate).getByRole('button', { name: 'Toch importeren' }));
    await waitFor(() => expect(attempts).toBe(2));
    const second = api.calls.filter((c) => c.key === `POST ${BASE}/imports/${JOB}/commit`)[1]!;
    expect(second.body).toEqual({ version: 6, confirmDuplicate: true });
    expect(second.headers['Idempotency-Key']).not.toBe(first.headers['Idempotency-Key']);
    expect(await screen.findByTestId('import-progress')).toHaveTextContent('Bezig met importeren: 0 van 16 rijen.');
  });

  it('cannot start while a row waits for a decision', async () => {
    const current = job({ preview: preview({ pending: 2, ready: false }) });
    setup(() => current);
    const section = await openCommit();
    expect(within(section).getByTestId('import-commit-blocked')).toHaveTextContent('Neem eerst alle beslissingen');
    expect(within(section).getByRole('button', { name: 'Import starten' })).toBeDisabled();
  });

  it('follows the progress until the import is done, then shows the result and the reconciliation', async () => {
    let polls = 0;
    setup(() => {
      polls += 1;
      return polls < 3
        ? job({ status: 'committing', commit: progress({ done: 8, finishedAt: null }) })
        : job({ status: 'committed', commit: progress(), reconciliation: RECONCILED, version: 8 });
    });
    renderApp(`/l/${LOC_A}/settings/import`);
    const row = await screen.findByTestId('import-row');
    fireEvent.click(within(row).getByRole('button', { name: 'Openen' }));
    const bar = await screen.findByRole('progressbar', { name: 'Voortgang van de import' });
    expect(bar).toHaveAttribute('aria-valuenow', '8');
    const result = await screen.findByTestId('import-result', {}, { timeout: 4000 });
    expect(within(result).getByTestId('result-guestsCreated')).toHaveTextContent('7');
    expect(within(result).getByTestId('result-reservations')).toHaveTextContent('12');
    expect(within(result).getByTestId('result-failed')).toHaveTextContent('3');
    const recon = within(result).getByTestId('import-reconciliation');
    expect(recon).toHaveTextContent('Alles klopt met het bronbestand.');
    // The mapping and the dry run are fixed once committed.
    expect(screen.queryByTestId('import-dryrun')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Koppeling opslaan' })).toBeNull();
  });

  it('marks the differences of the reconciliation', async () => {
    const reconciliation = {
      ...RECONCILED,
      items: RECONCILED.items.map((i) => (i.item === 'reservations_created' ? { ...i, actual: 11 } : i)),
      differences: 1,
    };
    setup(() => job({ status: 'committed', commit: progress(), reconciliation }));
    const section = await openCommit();
    const recon = within(section).getByTestId('import-reconciliation');
    expect(recon).toHaveTextContent('1 verschil met het bronbestand');
    const diff = within(recon).getByText('Reserveringen').closest('tr')!;
    expect(diff).toHaveClass('impdiff');
  });

  it('an interrupted import offers resume, with the version read', async () => {
    let current = job({
      status: 'interrupted',
      commit: progress({ done: 5, finishedAt: null, stopReason: 'stopped', resumable: true }),
    });
    const api = setup(() => current, {
      [`POST ${BASE}/imports/${JOB}/resume`]: () => {
        current = job({ status: 'committing', commit: progress({ done: 5, finishedAt: null }), version: 8 });
        return { status: 202, body: current };
      },
    });
    const section = await openCommit();
    expect(within(section).getByTestId('import-interrupted')).toHaveTextContent('onderbroken na 5 van 16 rijen');
    fireEvent.click(within(section).getByRole('button', { name: 'Hervatten' }));
    await waitFor(() => expect(api.count(`POST ${BASE}/imports/${JOB}/resume`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/imports/${JOB}/resume`)!.body).toEqual({ version: 6 });
  });

  it('an interrupted import that cannot be resumed says so and offers only the rollback', async () => {
    const current = job({
      status: 'interrupted',
      commit: progress({ done: 5, finishedAt: null, stopReason: 'dry_run_stale', resumable: false }),
    });
    setup(() => current);
    const section = await openCommit();
    const box = within(section).getByTestId('import-interrupted');
    expect(box).toHaveTextContent('Deze import kan niet worden hervat');
    expect(within(box).queryByRole('button', { name: 'Hervatten' })).toBeNull();
    expect(within(box).getByRole('button', { name: 'Terugdraaien' })).toHaveClass('btn');
  });

  it('rolls back only with a reason and downloads the CSV report', async () => {
    let current = job({ status: 'committed', commit: progress(), reconciliation: RECONCILED });
    const api = setup(() => current, {
      [`POST ${BASE}/imports/${JOB}/rollback`]: () => {
        current = job({
          status: 'rolling_back',
          commit: progress(),
          reconciliation: RECONCILED,
          rollback: {
            reason: 'Verkeerd bestand',
            rolledBackBy: null,
            startedAt: '2026-11-19T10:00:00.000Z',
            finishedAt: null,
            reverted: 0,
            skipped: 0,
            unchanged: 0,
            failed: 0,
            stopReason: null,
          },
          version: 8,
        });
        return { status: 202, body: current };
      },
      [`GET ${BASE}/imports/${JOB}/report`]: () => ok('row,result'),
    });
    const createObjectURL = vi.fn(() => 'blob:report');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const section = await openCommit();
    fireEvent.click(within(section).getByRole('button', { name: 'Rapport downloaden (CSV)' }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
    const fetched = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
    expect(fetched.some((url) => url.endsWith(`/imports/${JOB}/report?format=csv`))).toBe(true);

    fireEvent.click(within(section).getByRole('button', { name: 'Terugdraaien' }));
    const form = within(section).getByTestId('import-rollback-form');
    const confirm = within(form).getByRole('button', { name: 'Import terugdraaien' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(form).getByLabelText(/Reden/), { target: { value: '  Verkeerd bestand ' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(api.count(`POST ${BASE}/imports/${JOB}/rollback`)).toBe(1));
    const call = api.calls.find((c) => c.key === `POST ${BASE}/imports/${JOB}/rollback`)!;
    expect(call.body).toEqual({ version: 6, reason: 'Verkeerd bestand' });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    expect(await screen.findByText('Bezig met terugdraaien…')).toBeVisible();
  });

  it('after the rollback: what was skipped is said, the reason shown, and no second rollback offered', async () => {
    setup(() =>
      job({
        status: 'rolled_back',
        commit: progress(),
        reconciliation: RECONCILED,
        rollback: {
          reason: 'Verkeerd bestand',
          rolledBackBy: null,
          startedAt: '2026-11-19T10:00:00.000Z',
          finishedAt: '2026-11-19T10:00:03.000Z',
          reverted: 18,
          skipped: 2,
          unchanged: 1,
          failed: 0,
          stopReason: null,
        },
      }),
    );
    const section = await openCommit();
    const rollback = within(section).getByTestId('import-rollback-result');
    expect(rollback).toHaveTextContent('Reden: Verkeerd bestand');
    expect(within(rollback).getByTestId('rollback-reverted')).toHaveTextContent('18');
    expect(within(rollback).getByTestId('import-rollback-skipped')).toHaveTextContent(
      '2 onderdelen zijn niet teruggedraaid omdat iemand ze na de import heeft gewijzigd',
    );
    expect(within(section).queryByRole('button', { name: 'Terugdraaien' })).toBeNull();
    expect(within(section).getByRole('button', { name: 'Rapport downloaden (CSV)' })).toBeVisible();
  });
});

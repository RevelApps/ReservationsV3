import type { ImportJob } from '@guestit/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS } from '../../test/reservation-fixtures';

// FEAT-027 part 6 component tests: several files as one upload, the stages, the parts of an
// upload, the permission to read a document with AI, cancelling, what a file held and left out,
// the overbooking of the preview and the AI cost in the history.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const MANAGER = [...ALL_PERMISSIONS, 'import.execute'];
const A = '0192f0a0-0000-7000-8000-00000000b001';
const B = '0192f0a0-0000-7000-8000-00000000b002';
const BATCH = '0192f0a0-0000-7000-8000-00000000bb01';

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function job(overrides: Partial<ImportJob> = {}): ImportJob {
  return {
    id: A,
    organisationId: ORG,
    locationId: LOC_A,
    status: 'uploaded',
    filename: 'gasten.csv',
    sourceType: 'csv',
    fileSize: 700,
    fileHash: 'a'.repeat(64),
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
    schema: null,
    mapping: null,
    createdAt: '2026-11-19T09:00:00.000Z',
    analyzedAt: null,
    preview: null,
    commit: null,
    reconciliation: null,
    rollback: null,
    version: 0,
    ...overrides,
  };
}

const summary = (j: ImportJob) => {
  const {
    schema: _s,
    mapping: _m,
    preview: _p,
    commit: _c,
    reconciliation: _r,
    rollback: _b,
    categories: _k,
    ...rest
  } = j;
  return rest;
};

function setup(current: ImportJob, handlers: Record<string, Handler> = {}) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions: MANAGER })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/imports`]: () => ok({ items: [summary(current)] }),
    [`GET ${BASE}/imports/${current.id}`]: () => ok(current),
    ...handlers,
  });
}

const open = async () => {
  renderApp(`/l/${LOC_A}/settings/import`);
  await screen.findByRole('heading', { name: 'Gegevens importeren', level: 1 });
};
const openJob = async () => {
  const row = await screen.findByTestId('import-row');
  fireEvent.click(within(row).getByRole('button', { name: 'Openen' }));
  return screen.findByTestId('import-detail');
};

describe('the import wizard (FEAT-027)', () => {
  it('several files are one upload: the first starts a batch, the next join it; every part is analysed', async () => {
    const batch = (index: number) => ({
      id: BATCH,
      part: index === 0 ? 'gasten.csv' : 'boekingen.csv',
      index,
      jobs: [
        { id: A, part: 'gasten.csv', status: 'uploaded' as const },
        ...(index === 1 ? [{ id: B, part: 'boekingen.csv', status: 'uploaded' as const }] : []),
      ],
    });
    const api = setup(job(), {
      [`POST ${BASE}/imports`]: () => {
        const first = api.count(`POST ${BASE}/imports`) === 1;
        return ok(first ? job({ batch: batch(0) }) : job({ id: B, filename: 'boekingen.csv', batch: batch(1) }));
      },
      [`POST ${BASE}/imports/${A}/analyze`]: () => ok(job({ status: 'analyzing', version: 1 })),
      [`POST ${BASE}/imports/${B}/analyze`]: () => ok(job({ id: B, status: 'analyzing', version: 1 })),
    });
    await open();
    const files = [new File(['a'], 'gasten.csv'), new File(['b'], 'boekingen.csv')];
    fireEvent.change(screen.getByTestId('import-file'), { target: { files } });
    await waitFor(() => expect(api.count(`POST ${BASE}/imports/${B}/analyze`)).toBe(1));
    expect(api.count(`POST ${BASE}/imports/${A}/analyze`)).toBe(1);
    const urls = vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => init?.method === 'POST')
      .map(([url]) => String(url));
    expect(urls[0]).toContain('group=true');
    expect(urls[1]).toContain(`batchId=${BATCH}`);
  });

  it('shows the stages and the parts of an upload; a part opens with one click', async () => {
    const parts = {
      id: BATCH,
      part: 'Reserveringen',
      index: 0,
      jobs: [
        { id: A, part: 'Reserveringen', status: 'analyzed' as const },
        { id: B, part: 'Gasten', status: 'analyzing' as const },
      ],
    };
    const api = setup(job({ status: 'awaiting_consent', batch: parts, sourceType: 'xls' }), {
      [`GET ${BASE}/imports/${B}`]: () => ok(job({ id: B, status: 'analyzing', batch: parts })),
    });
    await open();
    const detail = await openJob();
    const stages = within(detail).getByTestId('import-stages');
    expect(within(stages).getByText('Analyseren').closest('li')).toHaveAttribute('aria-current', 'step');
    const chips = within(within(detail).getByTestId('import-batch')).getAllByRole('button');
    expect(chips.map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    fireEvent.click(chips[1]!);
    await waitFor(() => expect(api.count(`GET ${BASE}/imports/${B}`)).toBeGreaterThan(0));
  });

  it('a document is read by AI only after the explicit permission; the request says so', async () => {
    const api = setup(job({ status: 'awaiting_consent', sourceType: 'pdf', filename: 'brief.pdf', version: 3 }), {
      [`POST ${BASE}/imports/${A}/extract`]: () => ok(job({ status: 'analyzing', sourceType: 'pdf', version: 4 })),
    });
    await open();
    const detail = await openJob();
    const consent = within(detail).getByTestId('import-consent');
    expect(within(consent).getByText(/zonder maskering/)).toBeVisible();
    const allow = within(consent).getByTestId('import-consent-allow');
    expect(allow).toBeDisabled();
    fireEvent.click(within(consent).getByRole('checkbox'));
    fireEvent.click(allow);
    await waitFor(() => expect(api.count(`POST ${BASE}/imports/${A}/extract`)).toBe(1));
    const call = api.calls.find((c) => c.key === `POST ${BASE}/imports/${A}/extract`)!;
    expect(call.body).toEqual({ version: 3, consent: true });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
  });

  it('cancels after a confirmation, with the version read', async () => {
    const api = setup(job({ status: 'analyzed', version: 5 }), {
      [`POST ${BASE}/imports/${A}/cancel`]: () => ok(job({ status: 'cancelled', version: 6 })),
    });
    await open();
    const detail = await openJob();
    fireEvent.click(within(detail).getByTestId('import-cancel'));
    fireEvent.click(await within(detail).findByTestId('import-cancel-confirm'));
    await waitFor(() => expect(api.count(`POST ${BASE}/imports/${A}/cancel`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${BASE}/imports/${A}/cancel`)!.body).toEqual({ version: 5 });
  });

  it('reports what was skipped, what AI read, what is not imported, and the AI cost in the history', async () => {
    setup(
      job({
        status: 'analyzed',
        sourceType: 'sql',
        notes: [{ code: 'sql_statement_skipped', count: 4 }],
        extraction: { consentedAt: '2026-11-19T09:01:00.000Z', pages: null, records: 12, unsupported: ['spaarpunten'] },
        categories: { found: ['reservations', 'tables'], notImported: ['tables'] },
        ai: {
          outcome: 'proposed',
          provider: 'anthropic',
          modelVersion: 'claude-opus-5-5',
          rejection: null,
          usage: { calls: 1, inputTokens: 1200, outputTokens: 300, costUsd: 0.0135 },
        },
      }),
    );
    await open();
    expect(await screen.findByTestId('import-row-ai')).toHaveTextContent(/1500 tokens, ongeveer \$0\.01/);
    const detail = await openJob();
    const findings = within(detail).getByTestId('import-findings');
    expect(within(findings).getByText(/Overgeslagen SQL-opdrachten: 4/)).toBeVisible();
    expect(within(findings).getByText(/gelezen records: 12/)).toBeVisible();
    expect(within(findings).getByText(/spaarpunten/)).toBeVisible();
    expect(within(findings).getByText(/bevat ook: tafels/)).toBeVisible();
  });

  it('shows the services the import takes over their limit before the commit (informational)', async () => {
    const preview = {
      run: 1,
      ranAt: '2026-11-19T09:01:00.000Z',
      occupancy: 'without_table' as const,
      dietary: { included: false, lawfulBasis: null, note: null, grantedBy: null, grantedAt: null },
      records: 4,
      guests: { new: 4, existing: 0, updated: 0, merged: 0, contactOnly: 0, possibleDuplicates: 0 },
      reservations: { importable: 4, withoutTable: 4, history: 0, duplicate: 0, skipped: 0 },
      pending: 0,
      invalid: 0,
      mappedAutomatically: 0,
      causes: [],
      statusConversions: [],
      unmappedValues: [],
      ready: true,
    };
    setup(job({ status: 'validated', preview, version: 7 }), {
      [`GET ${BASE}/imports/${A}/overbooking`]: () =>
        ok({
          run: 1,
          servicesChecked: 2,
          services: [
            {
              businessDate: '2026-10-14',
              serviceId: '0192f0a0-0000-7000-8000-00000000c001',
              serviceName: 'Diner',
              limit: 4,
              existing: 0,
              imported: 6,
              over: 2,
            },
          ],
          overbookedServices: 1,
          guestsInOverbookedServices: 6,
          unlimited: 0,
        }),
    });
    await open();
    const detail = await openJob();
    const over = await within(detail).findByTestId('import-overbooking');
    expect(within(over).getByText(/Diner: 6 gasten, limiet 4 \(\+2\)/)).toBeVisible();
    expect(within(over).getByText(/toch geïmporteerd/)).toBeVisible();
  });
});

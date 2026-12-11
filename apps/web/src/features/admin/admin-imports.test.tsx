import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, ok, ORG, renderApp, session } from '../../test/harness';

// FEAT-025 part 7 component tests: the AI import in the Guestit Admin console —
// the kill switch (step-up, stale version), usage and cost, failed imports and
// templates; platform_admin only (import.execute on a Guestit role).

const LOC = '0192f0a0-0000-7000-8000-00000000b001';
const JOB = '0192f0a0-0000-7000-8000-00000000c001';
const TPL = '0192f0a0-0000-7000-8000-00000000c002';

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function platformMe(role: 'support' | 'platform_admin') {
  return {
    user: { id: '0192f0a0-0000-7000-8000-0000000000d9', email: 'g@test.invalid', name: 'Gina Guestit', locale: 'nl' },
    session: session(),
    memberships: [
      {
        membershipId: '0192f0a0-0000-7000-8000-0000000000e9',
        scope: 'platform',
        organisationId: null,
        locationId: null,
        role: { key: role, name: role },
        permissions:
          role === 'support' ? ['organisation.read', 'support.access'] : ['organisation.read', 'import.execute'],
      },
    ],
  };
}

const setting = (aiEnabled: boolean, version: number) => ({
  aiEnabled,
  version,
  updatedAt: '2026-09-24T10:00:00.000Z',
});
const usage = {
  since: '2026-08-25T10:00:00.000Z',
  items: [
    {
      organisationId: ORG,
      organisationName: 'De Haven',
      imports: 12,
      failed: 2,
      aiCalls: 9,
      inputTokens: 40000,
      outputTokens: 6000,
      costUsd: 0.42,
      unpricedCalls: 1,
      lastImportAt: '2026-09-24T09:00:00.000Z',
    },
  ],
  totals: { imports: 12, aiCalls: 9, inputTokens: 40000, outputTokens: 6000, costUsd: 0.42 },
};
const failed = {
  items: [
    {
      id: JOB,
      organisationId: ORG,
      organisationName: 'De Haven',
      locationId: LOC,
      locationName: 'De Haven Utrecht',
      sourceType: 'xml',
      failure: 'xml_unsafe',
      aiOutcome: null,
      createdAt: '2026-09-24T09:00:00.000Z',
    },
  ],
};
const templates = {
  items: [
    {
      id: TPL,
      organisationId: ORG,
      organisationName: 'De Haven',
      version: 2,
      status: 'active',
      platform: 'formitable',
      columns: 8,
      mappedColumns: 6,
      uses: 4,
      lastUsedAt: '2026-09-20T09:00:00.000Z',
      createdAt: '2026-09-01T09:00:00.000Z',
    },
  ],
};
const reads = {
  'GET /admin/organisations': () => ok({ items: [] }),
  'GET /admin/imports/usage': () => ok(usage),
  'GET /admin/imports/failed': () => ok(failed),
  'GET /admin/imports/templates': () => ok(templates),
};
const requestedUrls = () => vi.mocked(fetch).mock.calls.map(([input]) => String(input));

describe('AI import in the console', () => {
  it('shows usage and cost, failed imports and templates; the menu has the page', async () => {
    fakeApi({
      'GET /me': () => ok(platformMe('platform_admin')),
      'GET /admin/imports/settings': () => ok(setting(true, 1)),
      ...reads,
    });
    renderApp('/admin/imports');
    expect(await screen.findByRole('heading', { name: 'AI-import', level: 1 })).toBeInTheDocument();
    expect(await screen.findByTestId('import-ai-state')).toHaveTextContent('AI aan');
    const usageTable = await screen.findByTestId('import-usage');
    const haven = within(usageTable).getByText('De Haven', { selector: 'b' }).closest('tr')!;
    expect(haven).toHaveTextContent('12');
    expect(haven).toHaveTextContent('0,42');
    expect(haven).toHaveTextContent('(+1 zonder prijs)');
    const failedTable = await screen.findByTestId('import-failed');
    expect(failedTable).toHaveTextContent('XML');
    expect(failedTable).toHaveTextContent('De Haven Utrecht');
    const templateTable = await screen.findByTestId('import-templates');
    expect(templateTable).toHaveTextContent('formitable');
    expect(templateTable).toHaveTextContent('6 van 8');
    expect(templateTable).toHaveTextContent('Actief');

    fireEvent.change(screen.getByLabelText('Periode'), { target: { value: '90' } });
    await waitFor(() => expect(requestedUrls().some((url) => url.endsWith('/admin/imports/usage?days=90'))).toBe(true));
    const nav = screen.getByRole('navigation', { name: 'Guestit Beheer' });
    expect(within(nav).getByRole('link', { name: 'AI-import' })).toBeInTheDocument();
  });

  it('turning AI off asks for step-up first and sends the version', async () => {
    let stepped = false;
    let current = setting(true, 3);
    const api = fakeApi({
      'GET /me': () => ok(platformMe('platform_admin')),
      'GET /admin/imports/settings': () => ok(current),
      ...reads,
      'POST /auth/step-up': () => {
        stepped = true;
        return ok({ csrfToken: 'x', session: session() });
      },
      'PUT /admin/imports/settings': () => {
        if (!stepped) return error(403, 'STEP_UP_REQUIRED');
        current = setting(false, 4);
        return ok(current);
      },
    });
    renderApp('/admin/imports');
    fireEvent.click(await screen.findByRole('button', { name: 'AI uitzetten' }));
    fireEvent.change(await screen.findByLabelText('Wachtwoord'), { target: { value: 'secret password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Bevestigen' }));
    await waitFor(() => expect(screen.getByTestId('import-ai-state')).toHaveTextContent('AI uit'));
    expect(api.calls.filter((c) => c.key === 'PUT /admin/imports/settings').at(-1)!.body).toEqual({
      aiEnabled: false,
      version: 3,
    });
    expect(screen.getByRole('button', { name: 'AI aanzetten' })).toBeInTheDocument();
  });

  it('a stale switch says so and reloads the state', async () => {
    let current = setting(true, 3);
    fakeApi({
      'GET /me': () => ok(platformMe('platform_admin')),
      'GET /admin/imports/settings': () => ok(current),
      ...reads,
      'PUT /admin/imports/settings': () => {
        current = setting(false, 4);
        return error(409, 'STALE_VERSION');
      },
    });
    renderApp('/admin/imports');
    fireEvent.click(await screen.findByRole('button', { name: 'AI uitzetten' }));
    expect(await screen.findByText(/Iemand anders heeft de schakelaar gewijzigd/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('import-ai-state')).toHaveTextContent('AI uit'));
  });

  it('support has no menu item and gets the no-access text; nothing is requested', async () => {
    fakeApi({ 'GET /me': () => ok(platformMe('support')), 'GET /admin/organisations': () => ok({ items: [] }) });
    renderApp('/admin/imports');
    expect(await screen.findByText('Alleen een platformbeheerder van Guestit ziet de AI-import.')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Guestit Beheer' });
    expect(within(nav).queryByRole('link', { name: 'AI-import' })).not.toBeInTheDocument();
    expect(requestedUrls().some((url) => url.includes('/admin/imports'))).toBe(false);
  });
});

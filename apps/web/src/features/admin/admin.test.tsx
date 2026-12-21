import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, me, ok, ORG, renderApp, session } from '../../test/harness';
import { consoleOnly, consoleRights, minutesLeft, reasonOk, slugify } from './model';

// Block B27a component tests: the Guestit Admin console (ADM-001; register DR-79).

const ORG_B = '0192f0a0-0000-7000-8000-00000000a0b2';
const GRANT = '0192f0a0-0000-7000-8000-00000000a0c1';

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function platformMe(role: 'support' | 'platform_admin') {
  return {
    user: {
      id: '0192f0a0-0000-7000-8000-0000000000d9',
      email: 'guestit@test.invalid',
      name: 'Gina Guestit',
      locale: 'nl',
    },
    session: session(),
    memberships: [
      {
        membershipId: '0192f0a0-0000-7000-8000-0000000000e9',
        scope: 'platform',
        organisationId: null,
        locationId: null,
        role: { key: role, name: role },
        permissions:
          role === 'support'
            ? ['organisation.read', 'support.access']
            : [
                'organisation.create',
                'organisation.read',
                'support.manage',
                'external_link.verify',
                'integration.manage',
                'trial.convert',
                'import.execute',
              ],
      },
    ],
  };
}

const organisation = (id: string, name: string, town: string) => ({
  id,
  name,
  slug: name.toLowerCase().replace(/\s+/g, '-'),
  country: 'NL',
  channel: 'admin',
  createdAt: '2026-11-01T10:00:00.000Z',
  archived: false,
  locationCount: 1,
  firstLocationId: null,
  town,
  owner: { email: `owner@${town.toLowerCase()}.invalid`, status: 'invited' },
  trial: {
    state: 'active',
    trialEndsAt: null,
    graceEndsAt: null,
    deletionDueAt: null,
    convertedAt: null,
    duplicateReason: null,
    version: 1,
  },
});

const access = (status: 'live' | 'expired' | 'revoked') => ({
  id: GRANT,
  organisationId: ORG,
  organisationName: 'De Haven',
  user: { id: '0192f0a0-0000-7000-8000-0000000000d9', name: 'Gina Guestit', email: 'guestit@test.invalid' },
  reason: 'Guest cannot find booking',
  grantedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
  expiresAt: new Date(Date.now() + 50 * 60_000).toISOString(),
  revokedAt: status === 'revoked' ? new Date().toISOString() : null,
  status,
});

function setup(role: 'support' | 'platform_admin', handlers: Record<string, Handler> = {}) {
  return fakeApi({
    'GET /me': () => ok(platformMe(role)),
    'GET /admin/organisations': () =>
      ok({ items: [organisation(ORG, 'De Haven', 'Utrecht'), organisation(ORG_B, 'Bistro Zuid', 'Zwolle')] }),
    'GET /admin/support-access/mine': () => ok({ items: [] }),
    'GET /admin/support-access': () => ok({ items: [] }),
    ...handlers,
  });
}

describe('the console rail (Codex 1585c92)', () => {
  const media = (narrow: boolean) =>
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: narrow && query.includes('820px'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
  it.each([
    [true, 'bow', 30],
    [false, 'wordmark', 132],
  ])('narrow %s: the mark is the %s at %i px', async (narrow, kind, width) => {
    media(narrow);
    setup('platform_admin');
    renderApp('/admin');
    const mark = await waitFor(() => {
      const found = document.querySelector('.guestit-admin-brand img[data-guestit-mark]');
      expect(found).not.toBeNull();
      return found!;
    });
    expect(mark).toHaveAttribute('data-guestit-mark', kind);
    expect(mark).toHaveAttribute('width', String(width));
  });
});

describe('model', () => {
  it('reads the console rights from the platform memberships only', () => {
    const admin = consoleRights(platformMe('platform_admin') as never);
    expect(admin).toEqual({
      member: true,
      read: true,
      create: true,
      access: false,
      manage: true,
      verify: true,
      integrations: true,
      convert: true,
      // Block B36: the SMS usage report.
      usage: true,
      // FEAT-027 part 7: the AI import page.
      imports: true,
    });
    const support = consoleRights(platformMe('support') as never);
    expect(support).toMatchObject({
      read: true,
      access: true,
      verify: false,
      integrations: false,
      convert: false,
      usage: false,
      imports: false,
    });
    const staff = consoleRights(me({ permissions: ['organisation.read'] }) as never);
    expect(staff.member).toBe(false);
    expect(staff.read).toBe(false);
    expect(consoleOnly(platformMe('support') as never)).toBe(true);
    expect(consoleOnly(me() as never)).toBe(false);
  });

  it('slugs, reasons and minutes left', () => {
    expect(slugify('  Café De Haven & Co!  ')).toBe('cafe-de-haven-co');
    expect(reasonOk('  ok  ')).toBe(false);
    expect(reasonOk('Check a booking')).toBe(true);
    const now = new Date('2026-11-17T10:00:00Z');
    expect(minutesLeft('2026-11-17T10:30:30Z', now)).toBe(31);
    expect(minutesLeft('2026-11-17T09:00:00Z', now)).toBe(0);
  });
});

describe('the Guestit Admin console', () => {
  it('a restaurant user without a platform membership gets the not-found page', async () => {
    fakeApi({ 'GET /me': () => ok(me()) });
    renderApp('/admin');
    expect(await screen.findByRole('heading', { name: 'Pagina niet gevonden' })).toBeInTheDocument();
  });

  it('a console-only user lands in the console from /', async () => {
    setup('support');
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Organisaties', level: 1 })).toBeInTheDocument();
  });

  it('support lists organisations without the create button and opens access from a row', async () => {
    setup('support');
    renderApp('/admin');
    const table = await screen.findByRole('table', { name: 'Organisaties' });
    expect(within(table).getByText('De Haven')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Nieuwe organisatie/ })).not.toBeInTheDocument();
    const row = within(table).getByText('Bistro Zuid').closest('tr')!;
    fireEvent.click(within(row).getByRole('link', { name: /Supporttoegang/ }));
    const select = await screen.findByLabelText(/^Organisatie/);
    expect(select).toHaveValue(ORG_B);
  });

  it('creating shows the duplicate warning with its matches, then creates with a reason', async () => {
    const api = setup('platform_admin', {
      'POST /admin/organisations': (body) => {
        const request = body as { duplicateReason?: string };
        if (!request.duplicateReason)
          return {
            status: 409,
            body: {
              error: {
                type: 'conflict',
                code: 'ORGANISATION_POSSIBLE_DUPLICATE',
                message: 'x',
                duplicates: [{ organisationId: ORG, name: 'De Haven', town: 'Utrecht', signal: 'name_and_town' }],
              },
            },
          };
        return { status: 201, body: { organisationId: ORG_B, locationId: ORG_B } };
      },
    });
    renderApp('/admin');
    fireEvent.click(await screen.findByRole('button', { name: /Nieuwe organisatie/ }));
    fireEvent.change(screen.getByLabelText(/^Naam\*?$/), { target: { value: 'De Haven' } });
    expect(screen.getByLabelText(/^Organisatiecode/)).toHaveValue('de-haven');
    expect(screen.getByLabelText(/^Openbaar reserveringsadres/)).toHaveValue('de-haven');
    fireEvent.change(screen.getByLabelText(/^Plaats/), { target: { value: 'Utrecht' } });
    fireEvent.change(screen.getByLabelText(/^E-mailadres van de eigenaar/), { target: { value: 'new@test.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Organisatie aanmaken' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Dit lijkt op een bestaande organisatie');
    expect(alert).toHaveTextContent('dezelfde naam in dezelfde plaats');
    const anyway = screen.getByRole('button', { name: 'Toch aanmaken' });
    expect(anyway).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^Reden om toch aan te maken/), {
      target: { value: 'Other company, checked by phone' },
    });
    fireEvent.click(anyway);
    await waitFor(() => expect(api.count('POST /admin/organisations')).toBe(2));
    const last = api.calls.filter((c) => c.key === 'POST /admin/organisations')[1]!;
    expect(last.body).toMatchObject({
      organisation: { name: 'De Haven', slug: 'de-haven', country: 'NL' },
      firstLocation: { name: 'De Haven', publicSlug: 'de-haven', address: { town: 'Utrecht' } },
      ownerEmail: 'new@test.invalid',
      duplicateReason: 'Other company, checked by phone',
    });
    // The 409 is explained on the form, not as "someone else changed this".
    expect(screen.queryByText(/is gewijzigd/)).not.toBeInTheDocument();
  });

  it('asks for the password when the server wants a step-up, then opens support access', async () => {
    let stepped = false;
    const api = setup('support', {
      'POST /auth/step-up': () => {
        stepped = true;
        return ok({ csrfToken: 'x', session: session() });
      },
      'POST /admin/support-access': () =>
        stepped ? { status: 201, body: access('live') } : error(403, 'STEP_UP_REQUIRED'),
    });
    renderApp(`/admin/support?organisation=${ORG}`);
    const reason = await screen.findByLabelText(/^Reden/);
    const open = screen.getByRole('button', { name: 'Toegang openen' });
    fireEvent.change(reason, { target: { value: 'Hi' } });
    expect(open).toBeDisabled();
    fireEvent.change(reason, { target: { value: 'Guest cannot find booking' } });
    fireEvent.change(screen.getByLabelText('Duur'), { target: { value: '480' } });
    fireEvent.click(open);
    fireEvent.change(await screen.findByLabelText('Wachtwoord'), { target: { value: 'secret password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Bevestigen' }));
    await waitFor(() => expect(api.count('POST /admin/support-access')).toBe(2));
    expect(api.calls.find((c) => c.key === 'POST /admin/support-access')!.body).toEqual({
      organisationId: ORG,
      reason: 'Guest cannot find booking',
      minutes: 480,
    });
  });

  it('a live access shows the time left, a link to the workspace and ends early', async () => {
    let ended = false;
    const api = setup('support', {
      'GET /admin/support-access/mine': () => ok({ items: [access(ended ? 'revoked' : 'live')] }),
      [`POST /admin/support-access/${GRANT}/end`]: () => {
        ended = true;
        return ok(access('revoked'));
      },
    });
    renderApp('/admin/support');
    const table = await screen.findByRole('table', { name: 'Mijn supporttoegang' });
    expect(within(table).getByText('Actief')).toBeInTheDocument();
    expect(within(table).getByText(/nog \d+ minuten/)).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: 'Naar de werkplek' })).toHaveAttribute('href', '/select-location');
    fireEvent.click(within(table).getByRole('button', { name: 'Nu beëindigen' }));
    await waitFor(() => expect(api.count(`POST /admin/support-access/${GRANT}/end`)).toBe(1));
    expect(await within(table).findByText('Beëindigd')).toBeInTheDocument();
  });

  it('a platform_admin sees every access and revokes one; no open form', async () => {
    const api = setup('platform_admin', {
      'GET /admin/support-access': () => ok({ items: [access('live')] }),
      [`POST /admin/support-access/${GRANT}/revoke`]: () => ok(access('revoked')),
    });
    renderApp('/admin/support');
    const table = await screen.findByRole('table', { name: 'Alle supporttoegang' });
    expect(within(table).getByText('Gina Guestit')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Toegang openen' })).not.toBeInTheDocument();
    fireEvent.click(within(table).getByRole('button', { name: 'Intrekken' }));
    await waitFor(() => expect(api.count(`POST /admin/support-access/${GRANT}/revoke`)).toBe(1));
  });
});

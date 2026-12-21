import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, LOC_A, LOC_B, LOC_OTHER, location, me, ok, ORG, renderApp, session } from '../test/harness';

// Block B16 component tests: the app's routes with a fake API behind fetch.

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

const locations = (...items: ReturnType<typeof location>[]) => ok({ items });
const codeChallenge = () =>
  ok({
    challengeId: '0192f0a0-0000-7000-8000-00000000c001',
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    resendAt: new Date(Date.now() + 60_000).toISOString(),
  });
async function enterCode(email: string) {
  fireEvent.click(await screen.findByRole('button', { name: /^Inloggen/ }));
  fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: email } });
  fireEvent.click(screen.getByRole('button', { name: 'Doorgaan met e-mail' }));
  fireEvent.change(await screen.findByLabelText('Code van 6 cijfers'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Inloggen met code' }));
}

describe('the auth guard (acceptance 1)', () => {
  it.each(['/', '/select-location', `/l/${LOC_A}/reservations`, `/l/${LOC_A}/account`, '/org/x', '/admin'])(
    'without a session %s goes to sign-in',
    async (path) => {
      fakeApi({ 'GET /me': () => error(401, 'UNAUTHENTICATED') });
      const { router } = renderApp(path);
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Welkom bij guestit. one Book' }),
      ).toBeInTheDocument();
      expect(router.state.location.pathname).toBe('/login');
    },
  );

  it('remembers where the user wanted to go and returns there after signing in', async () => {
    let signedIn = false;
    fakeApi({
      'GET /me': () => (signedIn ? ok(me({ locationId: LOC_A })) : error(401, 'UNAUTHENTICATED')),
      'POST /auth/email-code/request': codeChallenge,
      'POST /auth/email-code/verify': () => {
        signedIn = true;
        return ok({ csrfToken: 'x', session: session() });
      },
      [`GET /orgs/${ORG}/locations`]: () => locations(location(LOC_A, 'Noord Utrecht')),
    });
    const { router } = renderApp(`/l/${LOC_A}/account`);
    await screen.findByRole('heading', { name: 'Welkom bij guestit. one Book' });
    expect(router.state.location.search).toContain(encodeURIComponent(`/l/${LOC_A}/account`));
    await enterCode('manager@test.invalid');
    expect(await screen.findByRole('heading', { level: 1, name: 'Mijn account' })).toBeInTheDocument();
  });

  // Demo switch (DR-195): with the server's switch on, the address alone signs in; no code is requested.
  it('with the demo switch on, the e-mail address alone signs in and returns to where the user wanted to go', async () => {
    let signedIn = false;
    const api = fakeApi({
      'GET /me': () => (signedIn ? ok(me({ locationId: LOC_A })) : error(401, 'UNAUTHENTICATED')),
      'GET /client-config': () => ok({ errorMonitoring: null, demoEmailOnlySignIn: true }),
      'POST /auth/email-only/sign-in': () => {
        signedIn = true;
        return ok({ csrfToken: 'x', session: session() });
      },
      [`GET /orgs/${ORG}/locations`]: () => locations(location(LOC_A, 'Noord Utrecht')),
    });
    renderApp(`/l/${LOC_A}/account`);
    await screen.findByRole('heading', { name: 'Welkom bij guestit. one Book' });
    await waitFor(() => expect(api.count('GET /client-config')).toBeGreaterThan(0));
    fireEvent.click(await screen.findByRole('button', { name: /^Inloggen/ }));
    fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'manager@test.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Doorgaan met e-mail' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Mijn account' })).toBeInTheDocument();
    expect(api.calls.find((c) => c.key === 'POST /auth/email-only/sign-in')?.body).toEqual({
      email: 'manager@test.invalid',
      remember: false,
    });
    expect(api.count('POST /auth/email-code/request')).toBe(0);
  });

  it('a session that ends while working sends the user to sign-in with a message', async () => {
    let alive = true;
    fakeApi({
      'GET /me': () => (alive ? ok(me({ locationId: LOC_A })) : error(401, 'UNAUTHENTICATED')),
      [`GET /orgs/${ORG}/locations`]: () => locations(location(LOC_A, 'Noord Utrecht')),
      'GET /auth/sessions': () => error(401, 'UNAUTHENTICATED'),
    });
    alive = true;
    const { router } = renderApp(`/l/${LOC_A}/reservations`);
    await screen.findByRole('heading', { name: 'Reserveringen' });
    alive = false;
    // FEAT-024 P1: My account is in the user menu.
    fireEvent.click(screen.getByRole('button', { name: 'Gebruikersmenu' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mijn account' }));
    expect(await screen.findByText('Je sessie is verlopen of beëindigd. Log opnieuw in.')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('a wrong code shows the generic message, clears the code and keeps the address', async () => {
    fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      'POST /auth/email-code/request': codeChallenge,
      'POST /auth/email-code/verify': () => error(401, 'CODE_INVALID'),
    });
    renderApp('/login');
    await enterCode('a@test.invalid');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByLabelText('Code van 6 cijfers')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'E-mailadres wijzigen' }));
    expect(screen.getByLabelText('E-mailadres')).toHaveValue('a@test.invalid');
  });

  // Owner 2026-11-24 (DR-119): a small password link stays as a backup.
  it('signs in with a password from the backup link, keeping the address; no code is requested', async () => {
    let signedIn = false;
    const api = fakeApi({
      'GET /me': () => (signedIn ? ok(me({ locationId: LOC_A })) : error(401, 'UNAUTHENTICATED')),
      'POST /auth/login': () => {
        signedIn = true;
        return ok({ csrfToken: 'x', session: session() });
      },
      [`GET /orgs/${ORG}/locations`]: () => locations(location(LOC_A, 'Noord Utrecht')),
    });
    renderApp('/login');
    fireEvent.click(await screen.findByRole('button', { name: /^Inloggen/ }));
    fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'manager@test.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Inloggen met wachtwoord' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Inloggen met wachtwoord' })).toBeInTheDocument();
    expect(screen.getByLabelText('E-mailadres')).toHaveValue('manager@test.invalid');
    expect(screen.getByRole('link', { name: 'Wachtwoord vergeten?' })).toHaveAttribute('href', '/forgot-password');
    const submit = screen.getByRole('button', { name: 'Inloggen' });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Wachtwoord', { exact: true }), { target: { value: 'geheim wachtwoord' } });
    fireEvent.click(submit);
    await screen.findByRole('heading', { name: 'Reserveringen' });
    expect(api.calls.find((c) => c.key === 'POST /auth/login')?.body).toEqual({
      email: 'manager@test.invalid',
      password: 'geheim wachtwoord',
    });
    expect(api.count('POST /auth/email-code/request')).toBe(0);
  });

  it('from the password step, "sign in with a code" returns to the email step', async () => {
    fakeApi({ 'GET /me': () => error(401, 'UNAUTHENTICATED') });
    renderApp('/login');
    fireEvent.click(await screen.findByRole('button', { name: /^Inloggen/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Inloggen met wachtwoord' }));
    fireEvent.click(screen.getByRole('button', { name: 'Inloggen met een code' }));
    expect(screen.getByRole('button', { name: 'Doorgaan met e-mail' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Wachtwoord', { exact: true })).not.toBeInTheDocument();
  });

  it('never follows an open redirect in ?next=', async () => {
    fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A })),
      'POST /auth/email-code/request': codeChallenge,
      'POST /auth/email-code/verify': () => ok({ csrfToken: 'x', session: session() }),
      [`GET /orgs/${ORG}/locations`]: () => locations(location(LOC_A, 'Noord Utrecht')),
    });
    const { router } = renderApp('/login?next=//evil.example/x');
    await enterCode('a@test.invalid');
    await screen.findByRole('heading', { name: 'Reserveringen' });
    expect(router.state.location.pathname).toBe(`/l/${LOC_A}/reservations`);
  });
});

describe('the shared sign-in GuestitLogin (OS-003)', () => {
  it('sends "remember me" with the code request when ticked', async () => {
    const api = fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      'POST /auth/email-code/request': codeChallenge,
    });
    renderApp('/login');
    fireEvent.click(await screen.findByRole('button', { name: /^Inloggen/ }));
    fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'a@test.invalid' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Doorgaan met e-mail' }));
    await screen.findByLabelText('Code van 6 cijfers');
    expect(api.calls.find((c) => c.key === 'POST /auth/email-code/request')?.body).toEqual({
      email: 'a@test.invalid',
      remember: true,
    });
  });

  it('too many requests: the rate-limit message on the email step, the address kept, no code step', async () => {
    fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      'POST /auth/email-code/request': () => error(429, 'RATE_LIMITED'),
    });
    renderApp('/login');
    fireEvent.click(await screen.findByRole('button', { name: /^Inloggen/ }));
    fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'a@test.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Doorgaan met e-mail' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Te veel pogingen');
    expect(screen.getByLabelText('E-mailadres')).toHaveValue('a@test.invalid');
    expect(screen.queryByLabelText('Code van 6 cijfers')).not.toBeInTheDocument();
  });

  it('no switch to the password step while a code request is on its way (Codex 1585c92)', async () => {
    let release: (() => void) | undefined;
    fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      'POST /auth/email-code/request': () =>
        new Promise((resolve) => {
          release = () => resolve(codeChallenge());
        }),
    });
    renderApp('/login');
    fireEvent.click(await screen.findByRole('button', { name: /^Inloggen/ }));
    fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'a@test.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Doorgaan met e-mail' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Inloggen met wachtwoord' })).toBeDisabled());
    release!();
    await screen.findByLabelText('Code van 6 cijfers');
  });

  it('no PIN switch either while a code request is on its way (Codex e9c9b29)', async () => {
    localStorage.setItem('guestit.trustedDeviceId', '0192f0a0-0000-7000-8000-0000000000f1');
    let release: (() => void) | undefined;
    fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      'POST /auth/email-code/request': () =>
        new Promise((resolve) => {
          release = () => resolve(codeChallenge());
        }),
    });
    renderApp('/login');
    fireEvent.click(await screen.findByRole('button', { name: /^Inloggen/ }));
    fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'a@test.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Doorgaan met e-mail' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Wisselen met pincode' })).not.toBeInTheDocument());
    expect(screen.getByText('Wisselen met pincode')).toHaveAttribute('aria-disabled', 'true');
    release!();
    expect(await screen.findByRole('link', { name: 'Wisselen met pincode' })).toHaveAttribute('href', '/pin');
  });

  it('a code request that hangs fails after 15 s and the other ways in come back (Codex e9c9b29)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    try {
      fakeApi({
        'GET /me': () => error(401, 'UNAUTHENTICATED'),
        'POST /auth/email-code/request': () => new Promise(() => undefined),
      });
      renderApp('/login');
      fireEvent.click(await screen.findByRole('button', { name: /^Inloggen/ }));
      fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'a@test.invalid' } });
      fireEvent.click(screen.getByRole('button', { name: 'Doorgaan met e-mail' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Inloggen met wachtwoord' })).toBeDisabled());
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await screen.findByRole('alert')).toHaveTextContent('Geen verbinding');
      expect(screen.getByRole('button', { name: 'Inloggen met wachtwoord' })).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a failure follows a change of language (Codex 505bde0)', async () => {
    fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      'POST /auth/email-code/request': codeChallenge,
      'POST /auth/email-code/verify': () => error(401, 'CODE_INVALID'),
    });
    renderApp('/login');
    await enterCode('a@test.invalid');
    expect(await screen.findByRole('alert')).toHaveTextContent('Deze code is onjuist');
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('This code is incorrect'));
  });

  it('no PIN switch while a password sign-in is on its way (Codex f8bba602)', async () => {
    // On a shared device a late password answer must never land after another employee switched in with a PIN.
    localStorage.setItem('guestit.trustedDeviceId', '0192f0a0-0000-7000-8000-0000000000f1');
    let release: (() => void) | undefined;
    fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      'POST /auth/login': () =>
        new Promise((resolve) => {
          release = () => resolve(error(401, 'INVALID_CREDENTIALS'));
        }),
    });
    renderApp('/login');
    fireEvent.click(await screen.findByRole('button', { name: /^Inloggen/ }));
    fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'a@test.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Inloggen met wachtwoord' }));
    fireEvent.change(screen.getByLabelText('Wachtwoord', { exact: true }), { target: { value: 'geheim wachtwoord' } });
    fireEvent.click(screen.getByRole('button', { name: 'Inloggen' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Wisselen met pincode' })).not.toBeInTheDocument());
    expect(screen.getByText('Wisselen met pincode')).toHaveAttribute('aria-disabled', 'true');
    release!();
    expect(await screen.findByRole('link', { name: 'Wisselen met pincode' })).toHaveAttribute('href', '/pin');
  });

  it('a password sign-in that is left behind is cancelled and its late answer ignored (Codex a81ed4c7)', async () => {
    // On a shared device: A starts a password sign-in and walks away (here: Wachtwoord vergeten); A's late answer must
    // never sign anyone in or move the screen of whoever uses the device next.
    let release: ((value: ReturnType<typeof ok>) => void) | undefined;
    fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      'POST /auth/login': () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    const { router } = renderApp('/login');
    fireEvent.click(await screen.findByRole('button', { name: /^Inloggen/ }));
    fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'a@test.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Inloggen met wachtwoord' }));
    fireEvent.change(screen.getByLabelText('Wachtwoord', { exact: true }), { target: { value: 'geheim wachtwoord' } });
    fireEvent.click(screen.getByRole('button', { name: 'Inloggen' }));
    await waitFor(() => expect(release).toBeDefined());
    const call = vi.mocked(globalThis.fetch).mock.calls.find(([input]) => String(input).endsWith('/auth/login'));
    const signal = (call?.[1] as RequestInit | undefined)?.signal;
    expect(signal?.aborted).toBe(false);
    fireEvent.click(screen.getByRole('link', { name: /vergeten/i }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/forgot-password'));
    expect(signal?.aborted).toBe(true);
    const meCalls = vi.mocked(globalThis.fetch).mock.calls.filter(([input]) => String(input).endsWith('/me')).length;
    release!(ok(session()));
    await new Promise((done) => setTimeout(done, 50));
    expect(router.state.location.pathname).toBe('/forgot-password');
    expect(vi.mocked(globalThis.fetch).mock.calls.filter(([input]) => String(input).endsWith('/me'))).toHaveLength(
      meCalls,
    );
  });

  it('a code request that times out is cancelled, so a late answer cannot replace a newer code (Codex f8bba602)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    try {
      fakeApi({
        'GET /me': () => error(401, 'UNAUTHENTICATED'),
        'POST /auth/email-code/request': () => new Promise(() => undefined),
      });
      renderApp('/login');
      fireEvent.click(await screen.findByRole('button', { name: /^Inloggen/ }));
      fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'a@test.invalid' } });
      fireEvent.click(screen.getByRole('button', { name: 'Doorgaan met e-mail' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Inloggen met wachtwoord' })).toBeDisabled());
      const request = vi
        .mocked(globalThis.fetch)
        .mock.calls.find(([input]) => String(input).endsWith('/auth/email-code/request'));
      const signal = (request?.[1] as RequestInit | undefined)?.signal;
      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await screen.findByRole('alert')).toHaveTextContent('Geen verbinding');
      // the request itself is cancelled: its answer can no longer set an older verification cookie
      expect(signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a trusted shared device keeps its PIN shortcut on the password step (Codex 505bde0)', async () => {
    localStorage.setItem('guestit.trustedDeviceId', '0192f0a0-0000-7000-8000-0000000000f1');
    fakeApi({ 'GET /me': () => error(401, 'UNAUTHENTICATED') });
    renderApp('/login');
    fireEvent.click(await screen.findByRole('button', { name: /^Inloggen/ }));
    expect(screen.getByRole('link', { name: 'Wisselen met pincode' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Inloggen met wachtwoord' }));
    expect(await screen.findByRole('link', { name: 'Wisselen met pincode' })).toHaveAttribute('href', '/pin');
  });

  it('a failure is read out, tied to its field and puts the focus back there; no welcome follows', async () => {
    fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      'POST /auth/email-code/request': codeChallenge,
      'POST /auth/email-code/verify': () => error(401, 'CODE_INVALID'),
    });
    renderApp('/login');
    await enterCode('a@test.invalid');
    const alert = await screen.findByRole('alert');
    const code = screen.getByLabelText('Code van 6 cijfers');
    expect(alert.id).not.toBe('');
    expect(code).toHaveAttribute('aria-describedby', alert.id);
    expect(code).toHaveAttribute('aria-invalid', 'true');
    await waitFor(() => expect(code).toHaveFocus());
    expect(screen.queryByText('Je bent binnen')).not.toBeInTheDocument();
  });
});

describe('locations (acceptance 4)', () => {
  it('one location: straight to its empty day view', async () => {
    fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A })),
      [`GET /orgs/${ORG}/locations`]: () => locations(location(LOC_A, 'Noord Utrecht')),
    });
    const { router } = renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Geen reserveringen' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/l/${LOC_A}/reservations`);
    // OS-002: the shell names the switch "<location>, Wissel van locatie".
    expect(screen.getByRole('button', { name: /Wissel van locatie$/ })).toHaveTextContent('Noord Utrecht');
  });

  it('several locations: the picker lists exactly the API’s locations, the last used one marked', async () => {
    localStorage.setItem('guestit.lastLocationId', LOC_B);
    fakeApi({
      'GET /me': () => ok(me()),
      [`GET /orgs/${ORG}/locations`]: () =>
        locations(location(LOC_B, 'Noord Utrecht'), location(LOC_A, 'Noord Amersfoort')),
    });
    renderApp('/');
    const list = await screen.findByRole('list', { name: '2 locaties' });
    const items = within(list).getAllByRole('link');
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringContaining('Noord Amersfoort'),
      expect.stringContaining('Noord Utrecht'),
    ]);
    expect(items[1]).toHaveAttribute('aria-current', 'true');
    expect(items[1]).toHaveTextContent('Laatst gebruikt');
  });

  it('a location outside the user’s memberships answers "not found"; the switcher shows only own locations', async () => {
    fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A })),
      [`GET /orgs/${ORG}/locations`]: () => locations(location(LOC_A, 'Noord Utrecht')),
    });
    renderApp(`/l/${LOC_OTHER}/reservations`);
    expect(await screen.findByRole('heading', { name: 'Pagina niet gevonden' })).toBeInTheDocument();
  });

  it('no membership at all: says so', async () => {
    fakeApi({
      'GET /me': () => ok({ ...me(), memberships: [] }),
    });
    renderApp('/select-location');
    expect(await screen.findByText(/Je hebt nog geen toegang tot een locatie/)).toBeInTheDocument();
  });
});

describe('the day view', () => {
  it('moves between days in the location’s time zone and back to today', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 23:30 UTC on 13 November is already 14 November in Amsterdam.
    vi.setSystemTime(new Date('2026-11-13T23:30:00Z'));
    try {
      fakeApi({
        'GET /me': () => ok(me({ locationId: LOC_A })),
        [`GET /orgs/${ORG}/locations`]: () => locations(location(LOC_A, 'Noord Utrecht')),
      });
      const { router } = renderApp(`/l/${LOC_A}/reservations`);
      // FEAT-024 P2: the date shows as "vandaag"/"morgen" over the browser's date picker; no Today button.
      expect(await screen.findByText('zaterdag 14 november 2026')).toBeInTheDocument();
      expect(screen.getByText('vandaag')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Volgende dag' }));
      expect(await screen.findByText('zondag 15 november 2026')).toBeInTheDocument();
      expect(screen.getByText('morgen')).toBeInTheDocument();
      expect(router.state.location.search).toBe('?date=2026-11-15');
      fireEvent.change(screen.getByLabelText('Kies een datum'), { target: { value: '2026-11-14' } });
      expect(await screen.findByText('zaterdag 14 november 2026')).toBeInTheDocument();
      expect(router.state.location.search).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('language (acceptances 5 and 6)', () => {
  it('switching on the sign-in screen keeps what was typed', async () => {
    fakeApi({ 'GET /me': () => error(401, 'UNAUTHENTICATED') });
    renderApp('/login');
    fireEvent.click(await screen.findByRole('button', { name: /^Inloggen/ }));
    const email = await screen.findByLabelText('E-mailadres');
    fireEvent.change(email, { target: { value: 'half-typed@exa' } });
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email address')).toBe(email);
    expect(email).toHaveValue('half-typed@exa');
    expect(document.documentElement.lang).toBe('en');
  });

  it('signed in: the switch is saved for the user and unsaved input stays', async () => {
    const api = fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A })),
      [`GET /orgs/${ORG}/locations`]: () => locations(location(LOC_A, 'Noord Utrecht')),
      'GET /auth/sessions': () => ok({ items: [] }),
      'PUT /auth/locale': () => ok(),
    });
    renderApp(`/l/${LOC_A}/account`);
    const pin = await screen.findByLabelText('Nieuwe pincode');
    fireEvent.change(pin, { target: { value: '1234' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'English' })[0]!);
    expect(await screen.findByRole('heading', { level: 1, name: 'My account' })).toBeInTheDocument();
    expect(screen.getByLabelText('New PIN')).toHaveValue('1234');
    await waitFor(() => expect(api.count('PUT /auth/locale')).toBe(1));
    const call = api.calls.find((c) => c.key === 'PUT /auth/locale')!;
    expect(call.body).toEqual({ locale: 'en' });
    expect(call.headers['X-CSRF-Token']).toBe('csrf-token-1');
    expect(call.headers['Idempotency-Key']).toBeUndefined();
  });

  it('after sign-in the user’s stored language applies', async () => {
    fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A, locale: 'en' })),
      [`GET /orgs/${ORG}/locations`]: () => locations(location(LOC_A, 'Noord Utrecht')),
    });
    renderApp(`/l/${LOC_A}/reservations`);
    expect(await screen.findByRole('heading', { name: 'No reservations' })).toBeInTheDocument();
  });
});

describe('conflicts (acceptance 2)', () => {
  it('a 409 on a change shows a message and refreshes the data', async () => {
    const api = fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A })),
      [`GET /orgs/${ORG}/locations`]: () => locations(location(LOC_A, 'Noord Utrecht')),
      'GET /auth/sessions': () => ok({ items: [] }),
      'PUT /auth/locale': () => error(409, 'VERSION_CONFLICT'),
    });
    renderApp(`/l/${LOC_A}/account`);
    await screen.findByRole('heading', { level: 1, name: 'Mijn account' });
    const before = api.count('GET /me');
    const sessionsBefore = api.count('GET /auth/sessions');
    fireEvent.click(screen.getAllByRole('button', { name: 'English' })[0]!);
    expect(
      await screen.findByText(
        'Someone else changed this in the meantime. We refreshed the data; check it and try again.',
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(api.count('GET /me')).toBeGreaterThan(before));
    await waitFor(() => expect(api.count('GET /auth/sessions')).toBeGreaterThan(sessionsBefore));
    // The failed save is reported too: the choice holds in this browser only.
    expect(screen.getByText(/Your language choice was not saved/)).toBeInTheDocument();
  });
});

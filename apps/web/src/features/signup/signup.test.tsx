import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, LOC_A, location, me, ok, ORG, renderApp, session } from '../../test/harness';
import type { TurnstileApi } from '../../lib/captcha/Turnstile';
import { permissionsAt } from '../../lib/session/permissions';
import { daysLeft, reasonOk, trialNotice } from './model';

// Block B28a component tests: the sign-up form, the verification link with
// its duplicate choice, the trial banner and the getting-started checklist
// (FEAT-002 ONB-001 to ONB-006; register DR-81).

const REG = '0192f0a0-0000-7000-8000-00000000c001';
const TOKEN = 'tok_abcdefghijklmnopqrstuvwxyz0123';
const OTHER_ORG = '0192f0a0-0000-7000-8000-00000000a0c2';

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const settings = (provider: 'unconfigured' | 'test' | 'turnstile' = 'unconfigured') =>
  ok({
    captcha: provider === 'turnstile' ? { provider, siteKey: 'test-site-key' } : { provider },
    countries: ['NL', 'BE', 'DE', 'GB', 'FR'],
  });

function fillForm() {
  fireEvent.change(screen.getByLabelText('Naam van het restaurant'), { target: { value: ' Café Zonnig ' } });
  fireEvent.change(screen.getByLabelText('Plaats'), { target: { value: 'Gouda' } });
  fireEvent.change(screen.getByLabelText('Land'), { target: { value: 'BE' } });
  fireEvent.change(screen.getByLabelText('Je naam'), { target: { value: 'Sanne de Vries' } });
  fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'sanne@test.invalid' } });
}

describe('the sign-up form (ONB-001)', () => {
  it('is reachable from sign-in, sends one request without an Idempotency-Key and always answers "check your inbox"', async () => {
    const api = fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      'GET /onboarding/settings': () => settings(),
      'POST /onboarding/registrations': () => ({ status: 202, body: { status: 'accepted' } }),
    });
    const { router } = renderApp('/login');
    fireEvent.click(await screen.findByRole('link', { name: /Restaurant aanmelden/ }));
    expect(router.state.location.pathname).toBe('/signup');
    expect(await screen.findByRole('heading', { name: 'Registreer je restaurant', level: 1 })).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: 'Registreren' });
    expect(submit).toBeDisabled();
    fillForm();
    fireEvent.click(submit);
    expect(
      await screen.findByText('Kijk in je inbox: we hebben een e-mail gestuurd naar sanne@test.invalid.'),
    ).toBeInTheDocument();
    const call = api.calls.find((c) => c.key === 'POST /onboarding/registrations')!;
    expect(call.body).toEqual({
      restaurantName: 'Café Zonnig',
      town: 'Gouda',
      country: 'BE',
      name: 'Sanne de Vries',
      email: 'sanne@test.invalid',
      locale: 'nl',
    });
    expect(call.headers['Idempotency-Key']).toBeUndefined();
    expect(api.count('POST /onboarding/registrations')).toBe(1);
  });

  it('shows email validation next to the field without asking for a password', async () => {
    fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      'GET /onboarding/settings': () => settings(),
      'POST /onboarding/registrations': () =>
        error(422, 'VALIDATION_FAILED', [{ field: 'email', code: 'invalid', message: 'invalid email' }]),
    });
    renderApp('/signup');
    await screen.findByLabelText('Naam van het restaurant');
    fillForm();
    fireEvent.click(screen.getByRole('button', { name: 'Registreren' }));
    const email = screen.getByLabelText('E-mailadres');
    await waitFor(() => expect(email).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.queryByLabelText(/^Kies een wachtwoord/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Kijk in je inbox/)).not.toBeInTheDocument();
  });

  it('asks for the captcha only after a refusal, then repeats the request with the answer', async () => {
    let calls = 0;
    const api = fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      'GET /onboarding/settings': () => settings('test'),
      'POST /onboarding/registrations': () => {
        calls += 1;
        return calls === 1 ? error(403, 'CAPTCHA_REQUIRED') : { status: 202, body: { status: 'accepted' } };
      },
    });
    renderApp('/signup');
    await screen.findByLabelText('Naam van het restaurant');
    fillForm();
    fireEvent.click(screen.getByRole('button', { name: 'Registreren' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ik ben geen robot' }));
    expect(await screen.findByText(/Kijk in je inbox/)).toBeInTheDocument();
    const [first, second] = api.calls.filter((c) => c.key === 'POST /onboarding/registrations');
    expect(first!.headers['X-Captcha-Token']).toBeUndefined();
    expect(second!.headers['X-Captcha-Token']).toBeTruthy();
  });

  it('with Turnstile (DR-77 a): the widget appears only after a refusal; each refusal gets a fresh widget', async () => {
    const solved: Array<(token: string) => void> = [];
    const render = vi.fn<TurnstileApi['render']>((_box, options) => {
      solved.push(options.callback);
      return `widget-${solved.length}`;
    });
    const remove = vi.fn();
    window.turnstile = { render, remove };
    try {
      let calls = 0;
      const api = fakeApi({
        'GET /me': () => error(401, 'UNAUTHENTICATED'),
        'GET /onboarding/settings': () => settings('turnstile'),
        'POST /onboarding/registrations': () => {
          calls += 1;
          return calls < 3 ? error(403, 'CAPTCHA_REQUIRED') : { status: 202, body: { status: 'accepted' } };
        },
      });
      renderApp('/signup');
      await screen.findByLabelText('Naam van het restaurant');
      expect(render).not.toHaveBeenCalled();
      fillForm();
      fireEvent.click(screen.getByRole('button', { name: 'Registreren' }));
      await waitFor(() => expect(render).toHaveBeenCalledTimes(1));
      expect(render.mock.calls[0]![1]).toMatchObject({ sitekey: 'test-site-key' });
      act(() => solved[0]!('turnstile-token-1'));
      // Refused again: the used token is dropped with its widget and a new one is shown.
      await waitFor(() => expect(render).toHaveBeenCalledTimes(2));
      expect(remove).toHaveBeenCalledWith('widget-1');
      act(() => solved[1]!('turnstile-token-2'));
      expect(await screen.findByText(/Kijk in je inbox/)).toBeInTheDocument();
      const tries = api.calls.filter((c) => c.key === 'POST /onboarding/registrations');
      expect(tries.map((c) => c.headers['X-Captcha-Token'])).toEqual([
        undefined,
        'turnstile-token-1',
        'turnstile-token-2',
      ]);
    } finally {
      delete window.turnstile;
    }
  });

  it('a widget that solves itself is retried once automatically; then the visitor starts it (DR-77)', async () => {
    let n = 0;
    const render = vi.fn<TurnstileApi['render']>((_box, options) => {
      n += 1;
      options.callback(`turnstile-token-${n}`);
      return `widget-${n}`;
    });
    window.turnstile = { render, remove: vi.fn() };
    try {
      const api = fakeApi({
        'GET /me': () => error(401, 'UNAUTHENTICATED'),
        'GET /onboarding/settings': () => settings('turnstile'),
        'POST /onboarding/registrations': () => error(403, 'CAPTCHA_REQUIRED'),
      });
      renderApp('/signup');
      await screen.findByLabelText('Naam van het restaurant');
      fillForm();
      fireEvent.click(screen.getByRole('button', { name: 'Registreren' }));
      const retry = await screen.findByRole('button', { name: 'Opnieuw bevestigen' });
      expect(render).toHaveBeenCalledTimes(2);
      const sent = () =>
        api.calls.filter((c) => c.key === 'POST /onboarding/registrations').map((c) => c.headers['X-Captcha-Token']);
      expect(sent()).toEqual([undefined, 'turnstile-token-1', 'turnstile-token-2']);
      fireEvent.click(retry);
      await waitFor(() => expect(render).toHaveBeenCalledTimes(3));
      expect(await screen.findByRole('button', { name: 'Opnieuw bevestigen' })).toBeVisible();
      expect(sent()).toHaveLength(4);
    } finally {
      delete window.turnstile;
    }
  });
});

describe('the verification link (ONB-003; DR-81 c)', () => {
  const openLink = (hash = `#id=${REG}&token=${TOKEN}`) =>
    window.history.replaceState(null, '', `/signup/verify${hash}`);

  it('takes the token out of the address bar; starting the trial signs in and enters the workspace', async () => {
    let signedIn = false;
    const api = fakeApi({
      'GET /me': () =>
        signedIn ? ok(me({ permissions: ['location.read', 'reservation.read'] })) : error(401, 'UNAUTHENTICATED'),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Café Zonnig')] }),
      [`POST /onboarding/registrations/${REG}/verify`]: () => {
        signedIn = true;
        return {
          status: 201,
          body: {
            outcome: 'provisioned',
            organisationId: ORG,
            locationId: LOC_A,
            csrfToken: 'csrf-token-2',
            session: me().session,
          },
        };
      },
    });
    openLink();
    const { router } = renderApp('/signup/verify');
    const start = await screen.findByRole('button', { name: 'Start mijn proefperiode' });
    expect(window.location.hash).toBe('');
    // Opening the link alone changes nothing: an email scanner does not start a trial.
    expect(api.count(`POST /onboarding/registrations/${REG}/verify`)).toBe(0);
    fireEvent.click(start);
    await waitFor(() => expect(router.state.location.pathname).not.toBe('/signup/verify'));
    expect(api.calls.find((c) => c.key === `POST /onboarding/registrations/${REG}/verify`)!.body).toEqual({
      token: TOKEN,
    });
  });

  it('offers the look-alike restaurants: ask one for access, or provision anyway with a reason', async () => {
    const duplicate = {
      outcome: 'duplicate',
      restaurantName: 'De Haven',
      town: 'Utrecht',
      matches: [{ organisationId: OTHER_ORG, name: 'De Haven', town: 'Utrecht' }],
    };
    const api = fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      [`POST /onboarding/registrations/${REG}/verify`]: () => ok(duplicate),
      [`POST /onboarding/registrations/${REG}/access-request`]: () => ({
        status: 202,
        body: { outcome: 'access_requested' },
      }),
    });
    openLink();
    renderApp('/signup/verify');
    fireEvent.click(await screen.findByRole('button', { name: 'Start mijn proefperiode' }));
    expect(await screen.findByText('We kennen al een restaurant zoals De Haven in Utrecht.')).toBeInTheDocument();
    const matches = screen.getByRole('list', { name: 'Vergelijkbare restaurants' });
    expect(within(matches).getByText('Utrecht')).toBeInTheDocument();
    const provision = screen.getByRole('button', { name: 'Richt mijn restaurant in' });
    expect(provision).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Waarin verschilt je restaurant?'), { target: { value: 'abc' } });
    expect(provision).toBeDisabled();

    fireEvent.click(within(matches).getByRole('button', { name: 'Vraag toegang' }));
    expect(
      await screen.findByText(
        'We hebben de beheerders van De Haven gevraagd je uit te nodigen. Je krijgt een e-mail zodra ze dat doen.',
      ),
    ).toBeInTheDocument();
    expect(api.calls.find((c) => c.key.endsWith('/access-request'))!.body).toEqual({
      token: TOKEN,
      organisationId: OTHER_ORG,
    });
  });

  it('provisions a different restaurant with the written reason', async () => {
    const api = fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      [`POST /onboarding/registrations/${REG}/verify`]: () =>
        ok({
          outcome: 'duplicate',
          restaurantName: 'De Haven',
          town: 'Utrecht',
          matches: [{ organisationId: OTHER_ORG, name: 'De Haven', town: 'Utrecht' }],
        }),
      [`POST /onboarding/registrations/${REG}/provision`]: () => error(403, 'REGISTRATION_PROVISIONING_LIMIT'),
    });
    openLink();
    renderApp('/signup/verify');
    fireEvent.click(await screen.findByRole('button', { name: 'Start mijn proefperiode' }));
    fireEvent.change(await screen.findByLabelText('Waarin verschilt je restaurant?'), {
      target: { value: '  Aan de Oudegracht  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Richt mijn restaurant in' }));
    expect(await screen.findByText(/te veel restaurants geregistreerd/)).toBeInTheDocument();
    expect(api.calls.find((c) => c.key.endsWith('/provision'))!.body).toEqual({
      token: TOKEN,
      duplicateReason: 'Aan de Oudegracht',
    });
  });

  it('a link without a token, an expired link and a used link each say what to do next', async () => {
    fakeApi({ 'GET /me': () => error(401, 'UNAUTHENTICATED') });
    openLink('');
    const first = renderApp('/signup/verify');
    expect(await screen.findByText(/Deze link werkt niet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Opnieuw registreren' })).toHaveAttribute('href', '/signup');
    first.unmount();

    fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      [`POST /onboarding/registrations/${REG}/verify`]: () => error(409, 'REGISTRATION_CLOSED'),
    });
    openLink();
    renderApp('/signup/verify');
    fireEvent.click(await screen.findByRole('button', { name: 'Start mijn proefperiode' }));
    expect(await screen.findByText(/Deze registratie is al afgerond/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Naar inloggen' })).toHaveAttribute('href', '/login');
  });
});

describe('the trial in the workspace (decision B5; ONB-006)', () => {
  const trialMe = () => ({
    ...me({ permissions: ['location.read', 'reservation.read', 'settings.modify'] }),
    trials: [
      {
        organisationId: ORG,
        state: 'trial',
        trialEndsAt: new Date(Date.now() + 12 * 24 * 60 * 60 * 1000 - 60_000).toISOString(),
        graceEndsAt: new Date(Date.now() + 19 * 24 * 60 * 60 * 1000).toISOString(),
      },
    ],
  });
  const scope = `/orgs/${ORG}/locations/${LOC_A}`;

  // FEAT-024 P10 (DR-161 ad): the checklist became the prototype's "almost there" banner over the five server-kept steps.
  it('shows the days left and how many setup steps are open, with Get started and Later', async () => {
    const steps = (done: string[]) => ({
      items: ['zones', 'hours', 'widget', 'emails', 'users'].map((key) => ({
        key,
        done: done.includes(key),
        manual: key === 'widget' || key === 'emails',
        doneAt: null,
      })),
      done: done.length,
      total: 5,
    });
    fakeApi({
      'GET /me': () => ok(trialMe()),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Café Zonnig')] }),
      [`GET ${scope}/setup-steps`]: () => ok(steps(['zones'])),
    });
    window.sessionStorage.clear();
    renderApp(`/l/${LOC_A}/reservations`);
    // FEAT-024 P1: the trial is a badge in the top bar, as in the prototype.
    expect(await screen.findByText('Proefperiode · nog 12 dagen')).toBeInTheDocument();
    const banner = await screen.findByRole('region', { name: 'Aan de slag' });
    expect(banner).toHaveTextContent('Je bent er bijna — 4 van de 5 stappen open');
    fireEvent.click(within(banner).getByRole('button', { name: 'Later' }));
    expect(screen.queryByRole('region', { name: 'Aan de slag' })).not.toBeInTheDocument();
    window.sessionStorage.clear();
  });

  it('a customer sees neither the banner nor the checklist', async () => {
    const api = fakeApi({
      'GET /me': () => ok(me({ permissions: ['location.read', 'reservation.read', 'settings.modify'] })),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'De Haven')] }),
    });
    renderApp(`/l/${LOC_A}/reservations`);
    expect(await screen.findByRole('button', { name: 'Gebruikersmenu' })).toBeInTheDocument();
    expect(screen.queryByText(/proefperiode/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Aan de slag' })).not.toBeInTheDocument();
    expect(api.count(`GET ${scope}/tables`)).toBe(0);
  });
});

describe('a read-only trial (block B28b; DR-83 a, c)', () => {
  const readOnlyMe = (state: 'read_only' | 'deletion_scheduled' = 'read_only') => ({
    ...me({
      permissions: ['location.read', 'reservation.read', 'reservation.create', 'settings.modify', 'guest.export'],
    }),
    trials: [
      {
        organisationId: ORG,
        state,
        trialEndsAt: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString(),
        graceEndsAt: new Date(Date.now() - 13 * 24 * 60 * 60 * 1000).toISOString(),
      },
    ],
  });

  it('keeps only reading and exporting in the screens; the server decides anyway', () => {
    const granted = permissionsAt(readOnlyMe() as never, { id: LOC_A, organisationId: ORG });
    expect([...granted].sort()).toEqual(['guest.export', 'location.read', 'reservation.read']);
    const deletionDue = permissionsAt(readOnlyMe('deletion_scheduled') as never, { id: LOC_A, organisationId: ORG });
    expect(deletionDue.has('reservation.create')).toBe(false);
    const customer = permissionsAt(me({ locationId: LOC_A, permissions: ['reservation.create'] }) as never, {
      id: LOC_A,
      organisationId: ORG,
    });
    expect(customer.has('reservation.create')).toBe(true);
  });

  it('says read-only, hides the checklist and downloads the data after the password', async () => {
    const createObjectURL = vi.fn(() => 'blob:export');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    let stepped = false;
    const api = fakeApi({
      'GET /me': () => ok(readOnlyMe()),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Café Zonnig')] }),
      'POST /auth/step-up': () => {
        stepped = true;
        return ok({ csrfToken: 'x', session: session() });
      },
      [`GET /orgs/${ORG}/export`]: () => (stepped ? ok({}) : error(403, 'STEP_UP_REQUIRED')),
    });
    renderApp(`/l/${LOC_A}/reservations`);
    const text = await screen.findByText(/Je restaurant is alleen nog leesbaar\./);
    const banner = text.closest('.trial-banner') as HTMLElement;
    expect(screen.queryByRole('region', { name: 'Aan de slag' })).not.toBeInTheDocument();
    fireEvent.click(within(banner).getByRole('button', { name: 'Gegevens downloaden' }));
    fireEvent.change(await screen.findByLabelText('Wachtwoord'), { target: { value: 'secret password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Bevestigen' }));
    await waitFor(() => expect(api.count(`GET /orgs/${ORG}/export`)).toBe(2));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Je gegevens zijn gedownload.')).toBeInTheDocument();
  });
});

describe('model', () => {
  const now = new Date('2026-11-18T10:00:00Z');
  it('counts whole days up and never below zero', () => {
    expect(daysLeft('2026-11-18T10:00:01Z', now)).toBe(1);
    expect(daysLeft('2026-11-19T10:00:00Z', now)).toBe(1);
    expect(daysLeft('2026-11-19T10:00:01Z', now)).toBe(2);
    expect(daysLeft('2026-11-17T10:00:00Z', now)).toBe(0);
  });
  it('picks the banner text per state', () => {
    const trial = {
      organisationId: ORG,
      trialEndsAt: '2026-11-20T10:00:00Z',
      graceEndsAt: '2026-11-27T10:00:00Z',
    };
    expect(trialNotice({ ...trial, state: 'trial' }, now)).toEqual({ key: 'trial.banner.trial', days: 2 });
    expect(trialNotice({ ...trial, state: 'grace' }, now)).toEqual({ key: 'trial.banner.grace', days: 9 });
    expect(trialNotice({ ...trial, state: 'read_only' }, now).key).toBe('trial.banner.readOnly');
  });
  it('a reason needs five characters', () => {
    expect(reasonOk('abcd')).toBe(false);
    expect(reasonOk('  abcd  ')).toBe(false);
    expect(reasonOk('abcde')).toBe(true);
    expect(reasonOk('x'.repeat(501))).toBe(false);
  });
});

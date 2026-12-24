import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, LOC_A, LOC_B, location, me, ok, ORG, renderApp, session } from '../test/harness';

// Block B16 acceptances 3 and 7: keyboard operation and focus restoration on
// the base panels; step-up and PIN switching without pop-up dialogs.

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

const twoLocations = () => ok({ items: [location(LOC_A, 'Noord Amersfoort'), location(LOC_B, 'Noord Utrecht')] });

describe('menus (acceptance 3)', () => {
  it('the location switch opens with the keyboard, moves with arrows, closes with Escape and returns focus', async () => {
    fakeApi({ 'GET /me': () => ok(me()), [`GET /orgs/${ORG}/locations`]: twoLocations });
    const { router } = renderApp(`/l/${LOC_A}/reservations`);
    const trigger = await screen.findByRole('button', { name: 'Noord Amersfoort, Wissel van locatie' });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const items = await screen.findAllByRole('menuitemradio');
    expect(items).toHaveLength(2);
    await waitFor(() => expect(items[0]).toHaveFocus());
    expect(items[0]).toHaveAttribute('aria-checked', 'true');
    fireEvent.keyDown(items[0]!, { key: 'ArrowDown' });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(items[1]!, { key: 'ArrowDown' });
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(items[0]!, { key: 'End' });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(items[1]!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    // Choosing a location switches to it.
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Noord Utrecht' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_B}/reservations`));
  });

  it('the user menu signs out', async () => {
    let signedIn = true;
    const api = fakeApi({
      'GET /me': () => (signedIn ? ok(me()) : error(401, 'UNAUTHENTICATED')),
      [`GET /orgs/${ORG}/locations`]: twoLocations,
      'POST /auth/logout': () => {
        signedIn = false;
        return ok();
      },
    });
    const { router } = renderApp(`/l/${LOC_A}/reservations`);
    fireEvent.click(await screen.findByRole('button', { name: 'Gebruikersmenu' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Uitloggen' }));
    expect(await screen.findByText('Je bent uitgelogd.')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(api.count('POST /auth/logout')).toBe(1);
  });
});

describe('step-up inline (acceptance 7)', () => {
  it('confirms an email session with a code, retries the action and restores focus', async () => {
    let steppedUp = false;
    const api = fakeApi({
      'GET /me': () => ok({ ...me({ locationId: LOC_A }), session: session({ authMethod: 'email' }) }),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
      'GET /auth/sessions': () => ok({ items: [] }),
      'PUT /auth/pin': () => (steppedUp ? ok() : error(403, 'STEP_UP_REQUIRED')),
      'POST /auth/step-up/email-code/request': () =>
        ok({
          challengeId: '0192f0a0-0000-7000-8000-00000000c001',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
          resendAt: new Date(Date.now() + 60_000).toISOString(),
        }),
      'POST /auth/step-up/email-code/verify': (body) => {
        if ((body as { loginCode: string }).loginCode !== '987654') return error(401, 'CODE_INVALID');
        steppedUp = true;
        return ok({ csrfToken: 'x', session: session({ authMethod: 'email' }) });
      },
    });
    renderApp(`/l/${LOC_A}/account`);
    fireEvent.change(await screen.findByLabelText('Nieuwe pincode'), { target: { value: '135790' } });
    expect(screen.queryByLabelText('Nieuw wachtwoord')).not.toBeInTheDocument();
    const submit = screen.getByRole('button', { name: 'Pincode opslaan' });
    submit.focus();
    fireEvent.click(submit);
    const send = await screen.findByRole('button', { name: 'Doorgaan met e-mail' });
    await waitFor(() => expect(send).toHaveFocus());
    fireEvent.click(send);
    const code = await screen.findByLabelText('Code van 6 cijfers');
    await waitFor(() => expect(code).toHaveFocus());
    fireEvent.change(code, { target: { value: '000000' } });
    fireEvent.keyDown(code, { key: 'Enter' });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fireEvent.change(code, { target: { value: '987654' } });
    fireEvent.keyDown(code, { key: 'Enter' });
    await waitFor(() => expect(api.count('PUT /auth/pin')).toBe(2));
    await waitFor(() => expect(submit).toHaveFocus());
    expect(api.count('POST /auth/step-up')).toBe(0);
  });

  it('asks for the password in the page, focuses it, and repeats the action after confirming', async () => {
    let steppedUp = false;
    const api = fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A })),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
      'GET /auth/sessions': () => ok({ items: [] }),
      'PUT /auth/password': () =>
        steppedUp ? ok({ csrfToken: 'x', session: session() }) : error(403, 'STEP_UP_REQUIRED'),
      'POST /auth/step-up': (body) => {
        if ((body as { password: string }).password !== 'my current password') return error(401, 'INVALID_CREDENTIALS');
        steppedUp = true;
        return ok({ csrfToken: 'x', session: session() });
      },
    });
    renderApp(`/l/${LOC_A}/account`);
    fireEvent.change(await screen.findByLabelText('Nieuw wachtwoord'), {
      target: { value: 'a brand new password 2026' },
    });
    fireEvent.change(screen.getByLabelText('Herhaal nieuw wachtwoord'), {
      target: { value: 'a brand new password 2026' },
    });
    const submit = screen.getByRole('button', { name: 'Wachtwoord wijzigen' });
    submit.focus();
    fireEvent.click(submit);

    const panel = await screen.findByRole('region', { name: 'Bevestig met je wachtwoord' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const password = screen.getByLabelText('Wachtwoord', { selector: 'input' });
    await waitFor(() => expect(password).toHaveFocus());
    expect(panel).toContainElement(password);

    // A wrong password keeps the panel open with a message.
    fireEvent.change(password, { target: { value: 'not it at all' } });
    fireEvent.click(screen.getByRole('button', { name: 'Bevestigen' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    fireEvent.change(password, { target: { value: 'my current password' } });
    fireEvent.keyDown(password, { key: 'Enter' });
    expect(await screen.findByText(/Je wachtwoord is gewijzigd/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Bevestig met je wachtwoord' })).not.toBeInTheDocument();
    expect(api.count('PUT /auth/password')).toBe(2);
    await waitFor(() => expect(submit).toHaveFocus());
  });

  it('Escape closes the panel without doing anything and focus returns to the action', async () => {
    const api = fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A })),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
      'GET /auth/sessions': () => ok({ items: [] }),
      'PUT /auth/password': () => error(403, 'STEP_UP_REQUIRED'),
    });
    renderApp(`/l/${LOC_A}/account`);
    fireEvent.change(await screen.findByLabelText('Nieuw wachtwoord'), {
      target: { value: 'a brand new password 2026' },
    });
    fireEvent.change(screen.getByLabelText('Herhaal nieuw wachtwoord'), {
      target: { value: 'a brand new password 2026' },
    });
    const submit = screen.getByRole('button', { name: 'Wachtwoord wijzigen' });
    submit.focus();
    fireEvent.click(submit);
    const password = await screen.findByLabelText('Wachtwoord', { selector: 'input' });
    fireEvent.keyDown(password, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Bevestig met je wachtwoord' })).toBeNull());
    await waitFor(() => expect(submit).toHaveFocus());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(api.count('PUT /auth/password')).toBe(1);
  });

  it('trusting this device remembers it for the PIN screen', async () => {
    fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A, permissions: ['location.read', 'device.trust'] })),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
      'GET /auth/sessions': () => ok({ items: [] }),
      'POST /auth/devices': () =>
        ok({
          id: '0192f0a0-0000-7000-8000-0000000000f1',
          organisationId: ORG,
          locationId: LOC_A,
          label: 'iPad entree',
          trustedAt: '2026-11-13T09:00:00.000Z',
        }),
    });
    renderApp(`/l/${LOC_A}/account`);
    fireEvent.change(await screen.findByLabelText('Naam van het apparaat'), { target: { value: 'iPad entree' } });
    fireEvent.click(screen.getByRole('button', { name: 'Dit apparaat vertrouwen' }));
    expect(await screen.findByText(/Dit apparaat is vertrouwd voor Noord Utrecht/)).toBeInTheDocument();
    expect(localStorage.getItem('guestit.trustedDeviceId')).toBe('0192f0a0-0000-7000-8000-0000000000f1');
  });
});

describe('PIN switch (acceptance 7)', () => {
  const DEVICE = '0192f0a0-0000-7000-8000-0000000000f1';
  const HOST = '0192f0a0-0000-7000-8000-0000000000d2';

  it('lists the people of the device, takes a PIN and opens the day view', async () => {
    localStorage.setItem('guestit.trustedDeviceId', DEVICE);
    let switched = false;
    const api = fakeApi({
      'GET /me': () => (switched ? ok(me({ locationId: LOC_A })) : error(401, 'UNAUTHENTICATED')),
      [`GET /auth/devices/${DEVICE}/staff`]: () => ok({ items: [{ userId: HOST, name: 'Hanna Host' }] }),
      'POST /auth/pin-switch': (body) => {
        if ((body as { pin: string }).pin !== '135790') return error(401, 'PIN_INVALID');
        switched = true;
        return ok({ csrfToken: 'x', session: session({ authMethod: 'pin', activeLocationId: LOC_A }) });
      },
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    });
    const { router } = renderApp('/pin');
    fireEvent.click(await screen.findByRole('button', { name: /Hanna Host/ }));
    const pin = await screen.findByLabelText('Pincode van Hanna Host');
    await waitFor(() => expect(pin).toHaveFocus());
    fireEvent.change(pin, { target: { value: '12a34' } });
    expect(pin).toHaveValue('1234');
    fireEvent.change(pin, { target: { value: '111111' } });
    fireEvent.click(screen.getByRole('button', { name: 'Wisselen' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(pin).toHaveValue('');
    fireEvent.change(pin, { target: { value: '135790' } });
    fireEvent.click(screen.getByRole('button', { name: 'Wisselen' }));
    expect(await screen.findByRole('heading', { name: 'Geen reserveringen' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/l/${LOC_A}/reservations`);
    expect(
      api.calls.find((c) => c.key === 'POST /auth/pin-switch' && (c.body as { pin: string }).pin === '135790'),
    ).toBeTruthy();
  });

  it('without a trusted device it explains and offers the password sign-in', async () => {
    fakeApi({});
    renderApp('/pin');
    expect(await screen.findByText(/niet vertrouwd/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Inloggen met e-mail' })).toHaveAttribute('href', '/login');
  });

  it('a device whose trust was revoked is forgotten', async () => {
    localStorage.setItem('guestit.trustedDeviceId', DEVICE);
    fakeApi({ [`GET /auth/devices/${DEVICE}/staff`]: () => error(403, 'DEVICE_NOT_TRUSTED') });
    renderApp('/pin');
    expect(await screen.findByText(/niet vertrouwd/)).toBeInTheDocument();
    expect(localStorage.getItem('guestit.trustedDeviceId')).toBeNull();
  });
});

describe('links from emails', () => {
  const CHALLENGE = '01990000-0000-7000-8000-000000000001';
  it('the link of the code e-mail signs in at once and leaves no code in the address bar', async () => {
    window.history.replaceState(null, '', `/login#id=${CHALLENGE}&code=482915`);
    let signedIn = false;
    const api = fakeApi({
      'POST /auth/email-code/verify': () => {
        signedIn = true;
        return ok({ csrfToken: 'x', session: session() });
      },
      'GET /me': () => (signedIn ? ok(me({ locationId: LOC_A })) : error(401, 'UNAUTHENTICATED')),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    });
    const { router } = renderApp('/login');
    expect(window.location.hash).toBe('');
    await waitFor(() => expect(router.state.location.pathname).toBe(`/l/${LOC_A}/reservations`));
    expect(api.calls.filter((c) => c.key === 'POST /auth/email-code/verify').map((c) => c.body)).toEqual([
      { challengeId: CHALLENGE, loginCode: '482915' },
    ]);
  });

  it('the link in another browser explains itself and offers a new code', async () => {
    window.history.replaceState(null, '', `/login#id=${CHALLENGE}&code=482915`);
    fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      'POST /auth/email-code/verify': () => error(401, 'CODE_INVALID'),
    });
    renderApp('/login');
    expect(await screen.findByText(/werkt alleen in de browser waarin/)).toBeInTheDocument();
    expect(screen.getByLabelText('E-mailadres')).toBeInTheDocument();
  });

  it('reset password reads the token from the fragment, removes it from the address bar and signs in afresh', async () => {
    const token = 'a'.repeat(43);
    window.history.replaceState(null, '', `/reset-password#token=${token}`);
    const api = fakeApi({ 'POST /auth/password/reset': () => ok() });
    const { router } = renderApp('/reset-password');
    expect(window.location.hash).toBe('');
    fireEvent.change(await screen.findByLabelText('Nieuw wachtwoord'), { target: { value: 'short' } });
    expect(screen.getByRole('button', { name: 'Wachtwoord opslaan' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Nieuw wachtwoord'), { target: { value: 'a brand new password 2026' } });
    fireEvent.click(screen.getByRole('button', { name: 'Wachtwoord opslaan' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(await screen.findByText(/Je wachtwoord is gewijzigd/)).toBeInTheDocument();
    expect(api.calls[0]!.body).toEqual({ token, newPassword: 'a brand new password 2026' });
  });

  it('shows the password rules the API refused', async () => {
    window.history.replaceState(null, '', `/reset-password#token=${'b'.repeat(43)}`);
    fakeApi({
      'POST /auth/password/reset': () => error(422, 'PASSWORD_POLICY', [{ field: 'newPassword', code: 'common' }]),
    });
    renderApp('/reset-password');
    fireEvent.change(await screen.findByLabelText('Nieuw wachtwoord'), { target: { value: 'password1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Wachtwoord opslaan' }));
    const input = screen.getByLabelText('Nieuw wachtwoord');
    await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'));
  });

  it('accept invitation without a token says the link is incomplete', async () => {
    window.history.replaceState(null, '', '/accept-invitation');
    fakeApi({});
    renderApp('/accept-invitation');
    expect(await screen.findByText(/uitnodigingslink is onvolledig/)).toBeInTheDocument();
  });

  it('accept invitation signs in and lands in the workspace', async () => {
    window.history.replaceState(null, '', `/accept-invitation#token=${'c'.repeat(43)}`);
    let accepted = false;
    const api = fakeApi({
      'POST /auth/invitations/accept': () => {
        accepted = true;
        return ok({ csrfToken: 'x', session: session() });
      },
      'GET /me': () => (accepted ? ok(me({ locationId: LOC_A })) : error(401, 'UNAUTHENTICATED')),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    });
    renderApp('/accept-invitation');
    fireEvent.change(await screen.findByLabelText('Wachtwoord'), { target: { value: 'a brand new password 2026' } });
    fireEvent.click(screen.getByRole('button', { name: /Accepteren/ }));
    expect(await screen.findByRole('heading', { name: 'Geen reserveringen' })).toBeInTheDocument();
    expect(api.calls.find((c) => c.key === 'POST /auth/invitations/accept')!.body).toEqual({
      token: 'c'.repeat(43),
      password: 'a brand new password 2026',
    });
  });
});

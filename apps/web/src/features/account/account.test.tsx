import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, LOC_A, location, me, ok, ORG, renderApp, session, type Handler } from '../../test/harness';
import { sessionDevice } from './session-device';

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function setup(handlers: Record<string, Handler> = {}) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    'GET /auth/sessions': () => ok({ items: [] }),
    ...handlers,
  });
}

describe('account dashboard', () => {
  it('requires matching passwords before any write, retains rejected values and clears both after success', async () => {
    let accepted = false;
    const api = setup({
      'PUT /auth/password': () =>
        accepted
          ? ok({ csrfToken: 'x', session: session() })
          : error(422, 'PASSWORD_POLICY', [{ field: 'newPassword', code: 'common' }]),
    });
    renderApp(`/l/${LOC_A}/account`);
    const password = await screen.findByLabelText('Nieuw wachtwoord');
    const confirmation = screen.getByLabelText('Herhaal nieuw wachtwoord');
    const button = screen.getByRole('button', { name: 'Wachtwoord wijzigen' });
    fireEvent.change(password, { target: { value: 'a new unique phrase 2026' } });
    fireEvent.change(confirmation, { target: { value: 'a different phrase' } });
    expect(confirmation).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('De wachtwoorden komen niet overeen.')).toBeInTheDocument();
    fireEvent.submit(password.closest('form')!);
    expect(api.count('PUT /auth/password')).toBe(0);
    fireEvent.change(confirmation, { target: { value: 'a new unique phrase 2026' } });
    fireEvent.click(button);
    await waitFor(() => expect(password).toHaveAttribute('aria-invalid', 'true'));
    expect(password).toHaveValue('a new unique phrase 2026');
    expect(confirmation).toHaveValue('a new unique phrase 2026');
    accepted = true;
    fireEvent.click(button);
    await waitFor(() => expect(password).toHaveValue(''));
    expect(confirmation).toHaveValue('');
    expect(api.count('PUT /auth/password')).toBe(2);
    expect(api.calls.find((c) => c.key === 'PUT /auth/password')!.body).toEqual({
      newPassword: 'a new unique phrase 2026',
    });
  });

  it('supports pasted PINs and prevents another write while saving', async () => {
    let finish!: (result: ReturnType<typeof ok>) => void;
    const api = setup({
      'PUT /auth/pin': () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    renderApp(`/l/${LOC_A}/account`);
    const pin = await screen.findByLabelText('Nieuwe pincode');
    const region = screen.getByRole('region', { name: 'Pincode' });
    expect(pin).toHaveAttribute('type', 'password');
    fireEvent.change(pin, { target: { value: '12 34 56' } });
    expect(pin).toHaveValue('123456');
    fireEvent.click(within(region).getByRole('button', { name: 'Tonen' }));
    expect(pin).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByRole('button', { name: 'Pincode opslaan' }));
    await waitFor(() => expect(api.count('PUT /auth/pin')).toBe(1));
    fireEvent.submit(pin.closest('form')!);
    expect(api.count('PUT /auth/pin')).toBe(1);
    expect(pin).toBeDisabled();
    await act(async () => finish(ok()));
    await waitFor(() => expect(pin).toHaveValue(''));
  });

  it('keeps unsaved input when switching language and renders real session information only', async () => {
    let locale: 'nl' | 'en' = 'nl';
    setup({
      'GET /me': () => ok(me({ locationId: LOC_A, locale })),
      'PUT /auth/locale': (body) => {
        locale = (body as { locale: 'en' }).locale;
        return ok();
      },
    });
    renderApp(`/l/${LOC_A}/account`);
    fireEvent.change(await screen.findByLabelText('Nieuw wachtwoord'), { target: { value: 'an unfinished phrase' } });
    const details = screen.getByRole('region', { name: 'Gegevens' });
    fireEvent.click(within(details).getByRole('button', { name: 'English' }));
    expect(await screen.findByLabelText('New password')).toHaveValue('an unfinished phrase');
    expect(screen.getByRole('region', { name: 'Your profile' })).toHaveTextContent('Mila Manager');
    expect(screen.getByRole('region', { name: 'Security' })).toHaveTextContent('Password');
    expect(screen.queryByText('PIN set')).not.toBeInTheDocument();
  });

  it('preserves PIN-session and device-trust permission restrictions', async () => {
    setup({ 'GET /me': () => ok({ ...me({ locationId: LOC_A }), session: session({ authMethod: 'pin' }) }) });
    renderApp(`/l/${LOC_A}/account`);
    await screen.findByRole('heading', { name: 'Mijn account' });
    expect(screen.queryByLabelText('Nieuwe pincode')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dit apparaat vertrouwen' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Beveiliging' })).toHaveTextContent('Pincode');
  });

  it('shows the current session first, exposes raw details on demand and revokes only the chosen session', async () => {
    const current = {
      ...session(),
      current: true,
      createdAt: '2026-11-13T09:00:00.000Z',
      lastSeenAt: '2026-11-21T12:00:00.000Z',
      ip: null,
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/157.0.0.0 Safari/537.36',
    };
    const other = { ...current, id: '0192f0a0-0000-7000-8000-0000000000c2', current: false, userAgent: null };
    let items = [other, current];
    const api = setup({
      'GET /auth/sessions': () => ok({ items }),
      [`DELETE /auth/sessions/${other.id}`]: () => {
        items = [current];
        return ok();
      },
    });
    renderApp(`/l/${LOC_A}/account`);
    await screen.findByText('Onbekend apparaat');
    const list = screen.getByRole('region', { name: 'Actieve sessies' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Deze sessie');
    expect(within(rows[0]!).queryByRole('button')).not.toBeInTheDocument();
    expect(within(rows[0]!).getByText(current.userAgent)).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Beëindig sessie op Onbekend apparaat' }));
    await screen.findByText('Geen andere sessies.');
    expect(api.count(`DELETE /auth/sessions/${other.id}`)).toBe(1);
    expect(api.count(`DELETE /auth/sessions/${current.id}`)).toBe(0);
  });

  it('shows failed session reads with a retry instead of a successful empty state', async () => {
    setup({ 'GET /auth/sessions': () => error(403, 'FORBIDDEN') });
    renderApp(`/l/${LOC_A}/account`);
    const region = await screen.findByRole('region', { name: 'Actieve sessies' });
    expect(await within(region).findByRole('alert')).toBeInTheDocument();
    expect(within(region).getByRole('button', { name: 'Opnieuw proberen' })).toBeInTheDocument();
    expect(within(region).queryByText('Geen andere sessies.')).not.toBeInTheDocument();
  });
});

it('recognises iOS and Edge browser identifiers without inventing an exact device model', () => {
  expect(
    sessionDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) CriOS/157.0 Mobile Safari/604.1'),
  ).toEqual({ device: 'iphone', browser: 'chrome', icon: 'mobile' });
  expect(sessionDevice('Mozilla/5.0 (Windows NT 10.0) Chrome/157.0 Safari/537.36 Edg/157.0').browser).toBe('edge');
  expect(sessionDevice(null)).toEqual({ device: 'unknown', browser: 'unknown', icon: 'monitor' });
});

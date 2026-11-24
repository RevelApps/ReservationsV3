import { fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from '../../lib/i18n';
import { error, fakeApi, ok, renderApp } from '../../test/harness';
import { DEMO_INBOX, DemoCode } from './DemoCode';

afterEach(() => vi.unstubAllGlobals());

describe('demo inbox card (DR-120)', () => {
  it('is off unless the dev server is started with VITE_DEMO_INBOX=on', () => {
    expect(DEMO_INBOX).toBe(false);
  });

  it('shows the emailed code and fills it in on request', async () => {
    const api = fakeApi({ 'GET /__demo/login-code': () => ok({ code: '074186', at: '2026-11-24T12:35:29Z' }) });
    const onUse = vi.fn();
    render(
      <I18nextProvider i18n={createI18n()}>
        <DemoCode email="staff@test.invalid" since={new Date('2026-11-24T12:35:28Z')} onUse={onUse} />
      </I18nextProvider>,
    );
    expect(await screen.findByText('074186')).toBeInTheDocument();
    expect(screen.getByText('Code die naar staff@test.invalid is gemaild:')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Code invullen' }));
    expect(onUse).toHaveBeenCalledWith('074186');
    expect(screen.queryByText('074186')).not.toBeInTheDocument();
    expect(api.count('GET /__demo/login-code')).toBe(1);
  });

  it('without the switch the sign-in code step never asks the demo inbox', async () => {
    const api = fakeApi({
      'GET /me': () => error(401, 'UNAUTHENTICATED'),
      'POST /auth/email-code/request': () =>
        ok({
          challengeId: '0192f0a0-0000-7000-8000-00000000c001',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
          resendAt: new Date(Date.now() + 60_000).toISOString(),
        }),
    });
    renderApp('/login');
    fireEvent.click(await screen.findByRole('button', { name: /^Inloggen/ }));
    fireEvent.change(screen.getByLabelText('E-mailadres'), { target: { value: 'a@test.invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Doorgaan met e-mail' }));
    expect(await screen.findByLabelText('Code van 6 cijfers')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Demo-inbox' })).not.toBeInTheDocument();
    expect(api.count('GET /__demo/login-code')).toBe(0);
  });
});

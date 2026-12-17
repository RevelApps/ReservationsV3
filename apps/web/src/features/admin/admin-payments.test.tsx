import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, ok, ORG, renderApp, session } from '../../test/harness';

// FEAT-025 (register DR-171 j): Guestit Admin → Payments, a restaurant's own
// PAY. sales location. It routes money, so only a Guestit role with
// trial.convert sees it; the server decides every request.

const LOC = '0192f0a0-0000-7000-8000-00000000b001';
const SETTINGS = `/admin/locations/${LOC}/payment-settings`;

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

function platformMe(permissions: string[]) {
  return {
    user: { id: '0192f0a0-0000-7000-8000-0000000000d9', email: 'g@test.invalid', name: 'Gina Guestit', locale: 'nl' },
    session: session(),
    memberships: [
      {
        membershipId: '0192f0a0-0000-7000-8000-0000000000e9',
        scope: 'platform',
        organisationId: null,
        locationId: null,
        role: { key: 'platform_admin', name: 'platform_admin' },
        permissions,
      },
    ],
  };
}

const settings = (overrides: Record<string, unknown> = {}) => ({
  organisationId: ORG,
  locationId: LOC,
  provider: 'paynl',
  paynlServiceId: null,
  defaultServiceId: true,
  testMode: true,
  version: 0,
  ...overrides,
});

function setup(permissions: string[], handlers: Record<string, Handler> = {}) {
  return fakeApi({
    'GET /me': () => ok(platformMe(permissions)),
    'GET /admin/organisations': () => ok({ items: [] }),
    'GET /admin/locations': () =>
      ok({
        items: [
          {
            id: LOC,
            organisationId: ORG,
            organisationName: 'De Haven',
            name: 'De Haven',
            town: 'Utrecht',
            address: 'Oudegracht 1, 3511 AA',
            phone: null,
            archived: false,
          },
        ],
      }),
    ...handlers,
  });
}

describe('Guestit Admin → Payments (DR-171 j)', () => {
  it('a platform admin sets a location’s SL code with the version and a key; the format is checked first', async () => {
    let current = settings();
    const api = setup(['organisation.read', 'trial.convert'], {
      [`GET ${SETTINGS}`]: () => ok(current),
      [`PUT ${SETTINGS}`]: (body) => {
        current = settings({ ...(body as object), version: 1 });
        return ok(current);
      },
    });
    renderApp('/admin/payments');
    expect(await screen.findByRole('heading', { name: 'Betalingen', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('Nog niet bevestigd door PAY.');
    fireEvent.change(screen.getByLabelText(/^Vestiging/), { target: { value: LOC } });
    const form = within(await screen.findByTestId('admin-payments-form'));
    expect(form.getByTestId('admin-payments-status')).toHaveTextContent('Betaalprovider: PAY.');
    expect(form.getByText(/Testmodus van PAY\. staat aan/)).toBeInTheDocument();
    const save = form.getByRole('button', { name: 'Opslaan' });
    expect(save).toBeDisabled();
    fireEvent.change(form.getByLabelText('SL-code'), { target: { value: 'SL-27-4193' } });
    expect(form.getByRole('alert')).toHaveTextContent('Gebruik de vorm SL-1234-5678.');
    expect(save).toBeDisabled();
    fireEvent.change(form.getByLabelText('SL-code'), { target: { value: 'sl-2750-4193' } });
    fireEvent.click(save);
    await waitFor(() => expect(api.count(`PUT ${SETTINGS}`)).toBe(1));
    const call = api.calls.find((c) => c.key === `PUT ${SETTINGS}`)!;
    expect(call.body).toEqual({ paynlServiceId: 'SL-2750-4193', version: 0 });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    expect(await screen.findByText('De verkooplocatie is opgeslagen.')).toBeInTheDocument();
  });

  it('clears an own code back to the default; a stale version is explained', async () => {
    const api = setup(['organisation.read', 'trial.convert'], {
      [`GET ${SETTINGS}`]: () => ok(settings({ paynlServiceId: 'SL-2750-4193', version: 2, testMode: false })),
      [`PUT ${SETTINGS}`]: () => error(409, 'STALE_VERSION'),
    });
    renderApp('/admin/payments');
    fireEvent.change(await screen.findByLabelText(/^Vestiging/), { target: { value: LOC } });
    const form = within(await screen.findByTestId('admin-payments-form'));
    expect(form.getByLabelText('SL-code')).toHaveValue('SL-2750-4193');
    fireEvent.click(form.getByRole('button', { name: 'Eigen code verwijderen' }));
    await waitFor(() => expect(api.count(`PUT ${SETTINGS}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `PUT ${SETTINGS}`)!.body).toEqual({ paynlServiceId: null, version: 2 });
    expect(await screen.findByText(/Iemand anders heeft dit net gewijzigd/)).toBeInTheDocument();
  });

  it('without trial.convert there is no menu item and the page says so; nothing is read', async () => {
    const api = setup(['organisation.read', 'support.access']);
    renderApp('/admin/payments');
    expect(await screen.findByText('Je hebt geen toegang tot de betaalinstellingen.')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Guestit Beheer' });
    expect(within(nav).queryByRole('link', { name: 'Betalingen' })).not.toBeInTheDocument();
    expect(api.calls.some((c) => c.key.includes('/payment-settings'))).toBe(false);
  });
});

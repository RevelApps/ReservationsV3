import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, ok, ORG, renderApp, session } from '../../test/harness';

// Block B36 component tests: the SMS usage report of the Guestit Admin console
// (SYS-005; register DR-100 c) — per restaurant the messages and segments of a
// month with the totals; open or closed; platform_admin only.

const LOC = '0192f0a0-0000-7000-8000-00000000b001';
const LOC_B = '0192f0a0-0000-7000-8000-00000000b002';
const ORG_B = '0192f0a0-0000-7000-8000-00000000a0b2';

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
          role === 'support' ? ['organisation.read', 'support.access'] : ['organisation.read', 'trial.convert'],
      },
    ],
  };
}

const line = (
  locationId: string,
  organisationId: string,
  name: string,
  messages: number,
  segments: number,
  closedAt: string | null,
  marketing: [number, number] = [0, 0],
) => ({
  organisationId,
  organisationName: name,
  locationId,
  locationName: name,
  messages,
  segments,
  marketingMessages: marketing[0],
  marketingSegments: marketing[1],
  closedAt,
});

const october = {
  month: '2026-10',
  status: 'open',
  items: [line(LOC, ORG, 'De Haven', 3, 4, null, [2, 2])],
  totals: { messages: 3, segments: 4 },
};
const september = {
  month: '2026-09',
  status: 'closed',
  items: [
    line(LOC, ORG, 'De Haven', 120, 151, '2026-10-05T02:20:00.000Z'),
    line(LOC_B, ORG_B, 'Bistro Zuid', 1040, 1310, '2026-10-05T02:20:00.000Z'),
  ],
  totals: { messages: 1160, segments: 1461 },
};

const requestedUrls = () => vi.mocked(fetch).mock.calls.map(([input]) => String(input));

describe('SMS usage', () => {
  it('shows the current month open, then a closed month with its lines and totals', async () => {
    fakeApi({
      'GET /me': () => ok(platformMe('platform_admin')),
      'GET /admin/organisations': () => ok({ items: [] }),
      'GET /admin/sms-usage': () =>
        ok(requestedUrls().some((url) => url.includes('month=2026-09')) ? september : october),
    });
    renderApp('/admin/sms-usage');
    expect(await screen.findByRole('heading', { name: 'Sms-verbruik', level: 1 })).toBeInTheDocument();
    expect(await screen.findByTestId('sms-usage-status')).toHaveTextContent('Open');
    expect(screen.getByRole('note')).toHaveTextContent('late meldingen van de provider tellen nog mee');
    expect(screen.getByLabelText('Maand')).toHaveValue('2026-10');
    // FEAT-026 P2 (DR-176): the campaign SMS shown apart, as part of the line.
    expect(await screen.findByText('2 sms · 2 segmenten')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Maand'), { target: { value: '2026-09' } });
    await waitFor(() => expect(screen.getByTestId('sms-usage-status')).toHaveTextContent('Afgesloten'));
    expect(requestedUrls().some((url) => url.endsWith('/admin/sms-usage?month=2026-09'))).toBe(true);
    const table = screen.getByRole('table', { name: 'Sms-verbruik' });
    const zuid = within(table).getByText('Bistro Zuid', { selector: 'b' }).closest('tr')!;
    expect(zuid).toHaveTextContent('1.040');
    expect(zuid).toHaveTextContent('1.310');
    expect(screen.getByTestId('sms-usage-total-messages')).toHaveTextContent('1.160');
    expect(screen.getByTestId('sms-usage-total-segments')).toHaveTextContent('1.461');
    expect(screen.getByRole('note')).toHaveTextContent('afgesloten op 5 okt 2026');
    // The menu has the report.
    const nav = screen.getByRole('navigation', { name: 'Guestit Beheer' });
    expect(within(nav).getByRole('link', { name: 'Sms-verbruik' })).toBeInTheDocument();
  });

  it('a month without usage says so', async () => {
    fakeApi({
      'GET /me': () => ok(platformMe('platform_admin')),
      'GET /admin/sms-usage': () =>
        ok({ month: '2026-10', status: 'open', items: [], totals: { messages: 0, segments: 0 } }),
    });
    renderApp('/admin/sms-usage');
    expect(await screen.findByText('Geen sms-verbruik in deze maand.')).toBeInTheDocument();
  });

  it('support has no menu item and gets the no-access text; nothing is requested', async () => {
    fakeApi({
      'GET /me': () => ok(platformMe('support')),
      'GET /admin/organisations': () => ok({ items: [] }),
    });
    renderApp('/admin/sms-usage');
    expect(await screen.findByText('Je hebt geen toegang tot het sms-verbruik.')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Guestit Beheer' });
    expect(within(nav).queryByRole('link', { name: 'Sms-verbruik' })).not.toBeInTheDocument();
    expect(requestedUrls().some((url) => url.includes('/admin/sms-usage'))).toBe(false);
  });
});

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, LOC_A, location, me, ok, ORG, renderApp } from '../../test/harness';
import { ALL_PERMISSIONS } from '../../test/reservation-fixtures';

// FEAT-014 item 7, FEAT-017 (DR-145, DR-155): Messages lists the guests'
// texts with unread counts (also on the navigation), opens a conversation,
// marks it read, sends a reply, and explains why a reply is not possible.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const STAFF = [...ALL_PERMISSIONS, 'guest.read', 'guest.modify'];
const GUEST = '0190a000-0000-7000-8000-00000000a001';
const msg = (id: string, direction: 'in' | 'out', body: string, extra: object = {}) => ({
  id: `0190a000-0000-7000-8000-0000000000${id}`,
  direction,
  channel: 'sms',
  body,
  occurredAt: '2026-12-03T08:30:00.000Z',
  readAt: null,
  sentBy: direction === 'out' ? 'Mila' : null,
  status: direction === 'in' ? 'received' : 'queued',
  ...extra,
});
const thread = (messages: object[], extra: object = {}) => ({
  guestId: GUEST,
  name: 'Tessa de Vries',
  address: '+316•••••678',
  channel: 'sms',
  canReply: true,
  replyBlocked: null,
  messages,
  ...extra,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-03T09:00:00Z'));
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(routes: Record<string, (body: unknown) => unknown>, permissions = STAFF) {
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/messages`]: () =>
      ok({
        unread: 1,
        items: [
          {
            guestId: GUEST,
            name: 'Tessa de Vries',
            address: '+316•••••678',
            channel: 'sms',
            unread: 1,
            last: msg('01', 'in', 'Kunnen we een kinderstoel krijgen?'),
          },
        ],
      }),
    ...routes,
  } as never);
}

describe('Messages', () => {
  it('lists conversations with the unread count, also on the navigation', async () => {
    setup({});
    renderApp(`/l/${LOC_A}/messages`);
    const list = await screen.findByRole('list', { name: 'Berichten' });
    expect(within(list).getByText('Tessa de Vries')).toBeInTheDocument();
    expect(within(list).getByLabelText('1 ongelezen bericht')).toHaveTextContent('1');
    const nav = screen.getByRole('navigation', { name: /hoofd|navigatie|modules/i });
    expect(within(nav).getByLabelText('1 ongelezen bericht')).toBeInTheDocument();
  });

  it('opens a conversation, marks it read and sends a reply', async () => {
    const first = thread([msg('01', 'in', 'Kunnen we een kinderstoel krijgen?')]);
    const read = thread([
      msg('01', 'in', 'Kunnen we een kinderstoel krijgen?', { readAt: '2026-12-03T09:00:00.000Z' }),
    ]);
    const api = setup({
      [`GET ${BASE}/messages/${GUEST}`]: () => ok(first),
      [`POST ${BASE}/messages/${GUEST}/read`]: () => ok(read),
      [`POST ${BASE}/messages/${GUEST}/reply`]: () =>
        ok(thread([...read.messages, msg('02', 'out', 'Natuurlijk, staat klaar.')])),
    });
    renderApp(`/l/${LOC_A}/messages`);
    fireEvent.click(await screen.findByRole('button', { name: /Tessa de Vries/ }));
    const conversation = await screen.findByRole('region', { name: 'Gesprek met Tessa de Vries' });
    await waitFor(() => expect(api.count(`POST ${BASE}/messages/${GUEST}/read`)).toBe(1));
    fireEvent.change(within(conversation).getByLabelText('Antwoord'), {
      target: { value: 'Natuurlijk, staat klaar.' },
    });
    fireEvent.click(within(conversation).getByRole('button', { name: 'Versturen' }));
    expect(await within(conversation).findByText('Natuurlijk, staat klaar.')).toBeInTheDocument();
    const sent = api.calls.find((c) => c.key === `POST ${BASE}/messages/${GUEST}/reply`)!;
    expect(sent.body).toEqual({ body: 'Natuurlijk, staat klaar.' });
    expect(sent.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('explains why a reply is not possible', async () => {
    setup({
      [`GET ${BASE}/messages/${GUEST}`]: () =>
        ok(
          thread([msg('01', 'in', 'Hoi', { readAt: '2026-12-03T08:40:00.000Z' })], {
            canReply: false,
            replyBlocked: 'opted_out',
          }),
        ),
    });
    renderApp(`/l/${LOC_A}/messages?guest=${GUEST}`);
    expect(await screen.findByText(/heeft zich afgemeld voor sms/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Versturen' })).toBeNull();
  });

  it('is not offered without guest.read', async () => {
    setup({}, ALL_PERMISSIONS);
    renderApp(`/l/${LOC_A}/today`);
    await screen.findByRole('navigation', { name: /hoofd|navigatie|modules/i });
    expect(screen.queryByRole('link', { name: 'Berichten' })).toBeNull();
  });
});

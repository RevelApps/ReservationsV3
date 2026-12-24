import { ATTACHMENT_LIMITS } from '@guestit/contracts';
import type { Locale } from '@guestit/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { vi } from 'vitest';
import { AppProviders, createQueryClient } from '../app/providers';
import { routes } from '../app/routes';
import { createI18n } from '../lib/i18n';

/** A fake API behind fetch: handlers keyed by "METHOD /path" (without the /api prefix). */
export type Handler = (
  body: unknown,
) => { status: number; body?: unknown } | Promise<{ status: number; body?: unknown }>;

export function fakeApi(handlers: Record<string, Handler>) {
  const calls: { key: string; body: unknown; headers: Record<string, string> }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://localhost');
    const key = `${init.method ?? 'GET'} ${url.pathname.replace(/^\/api/, '')}`;
    // JSON bodies are parsed; a file upload (block B30) arrives as the Blob itself.
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : (init.body ?? undefined);
    calls.push({ key, body, headers: (init.headers ?? {}) as Record<string, string> });
    const handler = handlers[key] ?? quietDefault(key);
    const answer = handler ? await handler(body) : error(404, 'NOT_FOUND');
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
      status: answer.status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, count: (key: string) => calls.filter((c) => c.key === key).length };
}

/**
 * The reads of the reservation screens (block B17) answer an empty day when a
 * test does not care about them: no services, no zones, no reservations.
 */
function quietDefault(key: string): Handler | undefined {
  // Block B22a: the reservation editor reads the phases and offers; block B29 the reservation types.
  if (/^GET \/orgs\/[^/]+\/locations\/[^/]+\/(phases|offers|tags|reservation-types)$/.test(key))
    return () => ok({ items: [] });
  // Block B30: the editor lists a reservation's attachments.
  if (/^GET \/orgs\/[^/]+\/locations\/[^/]+\/reservations\/[^/]+\/attachments$/.test(key))
    return () => ok({ items: [], limits: ATTACHMENT_LIMITS, locationBytes: 0 });
  const match = /^GET \/orgs\/[^/]+\/locations\/([^/]+)\/(reservations|operational-day|floor|waitlist)$/.exec(key);
  if (!match) return undefined;
  const locationId = match[1]!;
  const empty = {
    reservations: { items: [] },
    waitlist: { items: [] },
    'operational-day': {
      locationId,
      timeZone: 'Europe/Amsterdam',
      businessDate: '2026-11-13',
      weekday: 5,
      today: '2026-11-13',
      services: [],
    },
    floor: {
      locationId,
      timeZone: 'Europe/Amsterdam',
      date: '2026-11-13',
      zones: [],
      tables: [],
      combinations: [],
      blocks: [],
    },
  }[match[2] as 'reservations'];
  return () => ok(empty);
}

const TYPE: Record<number, string> = { 401: 'auth', 403: 'auth', 404: 'not_found', 409: 'conflict', 429: 'rate_limit' };

/** An answer in the API's error envelope. */
export const error = (status: number, code: string, details?: unknown) => ({
  status,
  body: {
    error: {
      type: TYPE[status] ?? (status >= 500 ? 'server' : 'validation'),
      code,
      message: code,
      ...(details ? { details } : {}),
    },
  },
});

export function renderApp(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const queryClient = createQueryClient();
  const i18n = createI18n();
  const utils = render(
    <AppProviders
      i18n={i18n}
      queryClient={queryClient}
      navigate={(to) => void router.navigate(to, { replace: true })}
      currentPath={() => `${router.state.location.pathname}${router.state.location.search}`}
    >
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...utils, router, queryClient, i18n };
}

/** Opens a saved reservation in the full editor: the simple panel comes first, "Advanced" opens the rest. */
export async function openAdvanced(name: RegExp = /^(Geavanceerd|Advanced)$/) {
  fireEvent.click(await screen.findByRole('button', { name }));
  fireEvent.click(screen.getByRole('button', { name: /^(Alle gegevens|All details)$/ }));
}
export async function renderAdvanced(path: string) {
  const app = renderApp(path);
  await openAdvanced();
  return app;
}

const ORG = '0192f0a0-0000-7000-8000-0000000000a1';
export { LOC_A, LOC_B, LOC_OTHER } from './ids';
const NOW = '2026-11-13T09:00:00.000Z';

export function location(id: string, name: string) {
  return {
    id,
    organisationId: ORG,
    name,
    slug: name.toLowerCase().replace(/\W+/g, '-'),
    publicSlug: `${name.toLowerCase().replace(/\W+/g, '-')}-pub`,
    timezone: 'Europe/Amsterdam',
    address: { line: null, postalCode: null, town: 'Utrecht', country: 'NL' },
    phone: null,
    email: null,
    defaultLanguage: 'nl' as const,
    hidePhoneInGuestMessages: false,
    openingHours: [],
    vatNumber: null,
    cocNumber: null,
    externallyOwned: false,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
    archivedAt: null,
  };
}

export function session(overrides: Record<string, unknown> = {}) {
  return {
    id: '0192f0a0-0000-7000-8000-0000000000c1',
    authMethod: 'password',
    activeOrganisationId: null,
    activeLocationId: null,
    trustedDeviceId: null,
    stepUpUntil: null,
    idleExpiresAt: '2026-11-13T17:00:00.000Z',
    absoluteExpiresAt: '2026-11-14T09:00:00.000Z',
    ...overrides,
  };
}

/** GET /me for a user with one membership (organisation-wide or at one location). */
export function me(options: { locationId?: string; permissions?: string[]; locale?: Locale } = {}) {
  return {
    user: {
      id: '0192f0a0-0000-7000-8000-0000000000d1',
      email: 'manager@test.invalid',
      name: 'Mila Manager',
      locale: options.locale ?? 'nl',
    },
    session: session(),
    memberships: [
      {
        membershipId: '0192f0a0-0000-7000-8000-0000000000e1',
        scope: options.locationId ? 'location' : 'organisation',
        organisationId: ORG,
        locationId: options.locationId ?? null,
        role: options.locationId
          ? { key: 'location_manager', name: 'Location manager' }
          : { key: 'organisation_admin', name: 'Organisation admin' },
        permissions: options.permissions ?? ['location.read'],
      },
    ],
  };
}

export const ok = (body?: unknown) => ({ status: body === undefined ? 204 : 200, body });
export { ORG };

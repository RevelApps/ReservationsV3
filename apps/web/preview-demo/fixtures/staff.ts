/**
 * DEMO ONLY — the signed-in staff member of the clickable preview: an
 * organisation admin of "De Gouden Lepel" (Utrecht and Amersfoort), Dutch UI.
 * Sign-in, sessions and the locale answer without checking anything: there is
 * no account behind the preview.
 */
import {
  type Location,
  LocationList,
  Location as LocationSchema,
  Me,
  type MeMembership,
  PERMISSION_KEYS,
  type PermissionKey,
  SessionList,
  SessionResponse,
} from '@guestit/contracts';
import { error, ok, route, SEG, type Route } from '../router';
import { LOC_AMERSFOORT, LOC_UTRECHT, ORG, SLUG_AMERSFOORT, SLUG_UTRECHT, USER, TZ } from './ids';

/** Everything an organisation admin may do; the Guestit-platform keys stay out. */
const PLATFORM_ONLY: PermissionKey[] = [
  'organisation.create',
  'external_link.verify',
  'trial.convert',
  'organisation.read',
  'support.access',
  'support.manage',
];
const PERMISSIONS = PERMISSION_KEYS.filter((key) => !PLATFORM_ONLY.includes(key));

const FAR = '2099-01-01T00:00:00.000Z';
const CREATED = '2025-03-01T09:00:00.000Z';

let locale: 'nl' | 'en' = 'nl';

const session = () => ({
  id: '0192f0a0-0000-7000-8000-0000000000c1',
  authMethod: 'password' as const,
  activeOrganisationId: ORG,
  activeLocationId: null,
  trustedDeviceId: null,
  // Step-up is "done": the preview never asks for a password.
  stepUpUntil: FAR,
  idleExpiresAt: FAR,
  absoluteExpiresAt: FAR,
});

const membership = (): MeMembership => ({
  membershipId: '0192f0a0-0000-7000-8000-0000000000e1',
  scope: 'organisation',
  organisationId: ORG,
  locationId: null,
  role: { key: 'organisation_admin', name: 'Organisatiebeheerder' },
  permissions: [...PERMISSIONS],
});

export const me = () => ({
  user: { id: USER, email: 'sanne@degoudenlepel.example', name: 'Sanne Bakker', locale },
  session: session(),
  memberships: [membership()],
});

function location(id: string, name: string, slug: string, town: string, line: string, postalCode: string): Location {
  return {
    id,
    organisationId: ORG,
    name,
    slug,
    publicSlug: slug,
    timezone: TZ,
    address: { line, postalCode, town, country: 'NL' },
    phone: town === 'Utrecht' ? '030 123 4567' : '033 765 4321',
    email: `${town.toLowerCase()}@degoudenlepel.example`,
    defaultLanguage: 'nl',
    hidePhoneInGuestMessages: false,
    openingHours: [],
    vatNumber: null,
    cocNumber: null,
    externallyOwned: false,
    version: 1,
    createdAt: CREATED,
    updatedAt: CREATED,
    archivedAt: null,
  };
}

export const LOCATIONS: Location[] = [
  location(LOC_UTRECHT, 'De Gouden Lepel Utrecht', SLUG_UTRECHT, 'Utrecht', 'Oudegracht 112', '3511 AZ'),
  location(LOC_AMERSFOORT, 'De Gouden Lepel Amersfoort', SLUG_AMERSFOORT, 'Amersfoort', 'Langestraat 48', '3811 AH'),
];

export const locationName = (id: string) => LOCATIONS.find((l) => l.id === id)?.name ?? 'De Gouden Lepel';

const sessionResponse = () => ({ csrfToken: 'preview-csrf', session: session() });

export const staffRoutes: Route[] = [
  route('GET', '/client-config', () => ok({ errorMonitoring: { enabled: false } })),
  route('GET', '/me', () => ok(me()), Me),
  route('POST', '/auth/login', () => ok(sessionResponse()), SessionResponse),
  route('POST', '/auth/logout', () => ok()),
  route('POST', '/auth/step-up', () => ok(sessionResponse()), SessionResponse),
  route('PUT', '/auth/locale', (ctx) => {
    const next = (ctx.body as { locale?: string } | undefined)?.locale;
    if (next === 'nl' || next === 'en') locale = next;
    return ok();
  }),
  route(
    'GET',
    '/auth/sessions',
    () =>
      ok({
        items: [
          {
            id: session().id,
            authMethod: 'password',
            current: true,
            trustedDeviceId: null,
            createdAt: CREATED,
            lastSeenAt: new Date().toISOString(),
            idleExpiresAt: FAR,
            absoluteExpiresAt: FAR,
            userAgent: navigator.userAgent,
            ip: null,
          },
        ],
      }),
    SessionList,
  ),
  route('GET', `/orgs/${SEG}/locations`, () => ok({ items: LOCATIONS }), LocationList),
  route(
    'GET',
    `/orgs/${SEG}/locations/${SEG}`,
    (ctx) => {
      const found = LOCATIONS.find((l) => l.id === ctx.params[1]);
      return found ? ok(found) : error(404, 'NOT_FOUND');
    },
    LocationSchema,
  ),
];

import { z } from 'zod';
import { Locale } from '../common/locale.ts';

/**
 * Locations (block B04; docs/database/DATA-MODEL.md § Location,
 * docs/api/API-CONTRACT.md). Routes:
 *   GET  /orgs/{orgId}/locations                 location.read
 *   GET  /orgs/{orgId}/locations/{locationId}    location.read
 *   POST /orgs/{orgId}/locations                 location.manage
 *   PUT  /orgs/{orgId}/locations/{locationId}    location.manage (with version)
 * A location of another organisation answers 404, never 403.
 */

/** Lower-case words joined by single hyphens, 3–63 characters. */
export const Slug = z
  .string()
  .min(3)
  .max(63)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'slug: lower-case letters and digits, joined by single hyphens');

/** ISO 3166-1 alpha-2 country code. */
export const CountryCode = z.string().regex(/^[A-Z]{2}$/, 'country: ISO 3166-1 alpha-2, upper case');

/**
 * An IANA time zone such as "Europe/Amsterdam" (or "UTC"). The database checks
 * the name against its own zone list as well (ADR 0016).
 */
export const IanaTimeZone = z
  .string()
  .regex(/^(UTC|[A-Za-z]+(\/[A-Za-z0-9_+-]+)+)$/, 'timezone: an IANA zone name such as Europe/Amsterdam')
  .refine((zone) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }, 'timezone: unknown IANA zone');

const trimmed = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => value === value.trim(), 'no leading or trailing spaces');

export const Address = z.strictObject({
  line: trimmed(200).nullable().optional(),
  postalCode: trimmed(20).nullable().optional(),
  town: trimmed(100),
  country: CountryCode,
});
export type Address = z.infer<typeof Address>;

const LocationFields = {
  name: trimmed(200),
  slug: Slug,
  publicSlug: Slug,
  timezone: IanaTimeZone,
  address: Address,
  phone: trimmed(40).nullable().optional(),
  email: z.email().max(254).nullable().optional(),
  /** FEAT-019: the first language of new staff and of the guest pages; Dutch when left out on create, unchanged on update. */
  defaultLanguage: Locale.optional(),
  /**
   * DR-191 (1): when true, guests never see the location's phone number (booking
   * page, gift card shop, the guest's own reservation page). Staff still see it.
   * Off when left out on create, unchanged when left out on update.
   */
  hidePhoneInGuestMessages: z.boolean().optional(),
};

/** POST body. Strict: an organisationId, id or version in the body is refused. */
export const CreateLocationRequest = z.strictObject(LocationFields);
export type CreateLocationRequest = z.infer<typeof CreateLocationRequest>;

/** PUT body: the full set of editable fields plus the version last read. */
export const UpdateLocationRequest = z.strictObject({
  ...LocationFields,
  version: z.int().min(1),
});
export type UpdateLocationRequest = z.infer<typeof UpdateLocationRequest>;

export const Location = z.object({
  id: z.uuid(),
  organisationId: z.uuid(),
  name: z.string(),
  slug: Slug,
  publicSlug: Slug,
  timezone: z.string(),
  address: z.object({
    line: z.string().nullable(),
    postalCode: z.string().nullable(),
    town: z.string(),
    country: CountryCode,
  }),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  defaultLanguage: Locale,
  /** DR-191 (1): guests never see `phone` while this is true. */
  hidePhoneInGuestMessages: z.boolean(),
  /** Filled only by the import from the third-party system (block B34; DR-98 b); read-only. */
  vatNumber: z.string().nullable(),
  cocNumber: z.string().nullable(),
  /**
   * True while the location has a verified external link: the name, address
   * and phone are then owned by the third-party system and refused on update
   * (`409 EXTERNALLY_OWNED`; EXTERNALLY_OWNED_LOCATION_FIELDS).
   */
  externallyOwned: z.boolean(),
  version: z.int().min(1),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
  archivedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type Location = z.infer<typeof Location>;

export const LocationList = z.object({ items: z.array(Location) });
export type LocationList = z.infer<typeof LocationList>;

/** Stable error codes of the location routes (in addition to the common ones). */
export const LocationErrorCode = z.enum([
  'LOCATION_SLUG_TAKEN',
  'PUBLIC_SLUG_TAKEN',
  'STALE_VERSION',
  'EXTERNALLY_OWNED',
  'VALIDATION_FAILED',
  'IDEMPOTENCY_KEY_REQUIRED',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
]);
export type LocationErrorCode = z.infer<typeof LocationErrorCode>;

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

/** A wall-clock time in the location's zone, `HH:MM` (00:00–23:59). */
const ClockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time: HH:MM between 00:00 and 23:59');

const MINUTES_PER_DAY = 24 * 60;
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/**
 * DR-191 (2): one block of opening hours, shown to guests only. Opening hours
 * never allow or refuse a booking — availability comes from the services
 * alone. A block starts on `weekday` (ISO: 1 = Monday … 7 = Sunday, as a
 * service) at `opens`; it runs past midnight exactly when `closes` is at or
 * before `opens`, and then `closesNextDay` is true (00:00–00:00 next day is a
 * whole day). Several blocks per day are allowed.
 */
export const OpeningHoursBlock = z
  .strictObject({
    weekday: z.int().min(1).max(7),
    opens: ClockTime,
    closes: ClockTime,
    closesNextDay: z.boolean(),
  })
  .refine((block) => block.closesNextDay === block.closes <= block.opens, {
    message: 'OPENING_HOURS_NEXT_DAY',
    path: ['closesNextDay'],
  });
export type OpeningHoursBlock = z.infer<typeof OpeningHoursBlock>;

/**
 * The blocks of a week that overlap an earlier one, by index (empty = none).
 * Blocks are laid out on the week, so a block running past midnight also
 * collides with the next day's early block (and Sunday night with Monday).
 * Touching blocks (one closes when the next opens) do not overlap.
 */
export function overlappingOpeningHours(blocks: readonly OpeningHoursBlock[]): number[] {
  const WEEK = 7 * MINUTES_PER_DAY;
  const spans = blocks
    .map((block, index) => {
      const start = (block.weekday - 1) * MINUTES_PER_DAY + minutesOf(block.opens);
      const length = minutesOf(block.closes) - minutesOf(block.opens) + (block.closesNextDay ? MINUTES_PER_DAY : 0);
      return { index, start, end: start + length };
    })
    .sort((a, b) => a.start - b.start || a.index - b.index);
  const found = new Set<number>();
  for (let i = 1; i < spans.length; i += 1) {
    const latestEnd = Math.max(...spans.slice(0, i).map((span) => span.end));
    if (spans[i]!.start < latestEnd) found.add(spans[i]!.index);
  }
  // Sunday night runs into Monday morning.
  const last = spans.length > 0 ? Math.max(...spans.map((span) => span.end)) : 0;
  for (const span of spans) if (last > WEEK && span.start < last - WEEK) found.add(span.index);
  return [...found].sort((a, b) => a - b);
}

/** DR-191 (2): the week's opening hours, at most five blocks a day, none overlapping another. */
export const OpeningHours = z
  .array(OpeningHoursBlock)
  .max(35)
  .superRefine((blocks, context) => {
    for (const index of overlappingOpeningHours(blocks)) {
      context.addIssue({ code: 'custom', message: 'OPENING_HOURS_OVERLAP', path: [index] });
    }
    for (let weekday = 1; weekday <= 7; weekday += 1) {
      if (blocks.filter((block) => block.weekday === weekday).length > 5) {
        context.addIssue({ code: 'custom', message: 'OPENING_HOURS_TOO_MANY', path: [] });
        return;
      }
    }
  });
export type OpeningHours = z.infer<typeof OpeningHours>;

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
  /**
   * DR-191 (2): the opening hours shown to guests, the whole week at once
   * (replaces what is stored). None when left out on create, unchanged when
   * left out on update.
   */
  openingHours: OpeningHours.optional(),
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
  /** DR-191 (2): shown to guests only, ordered by weekday and opening time; empty = none entered. */
  openingHours: z.array(OpeningHoursBlock),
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

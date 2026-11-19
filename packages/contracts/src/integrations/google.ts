import { z } from 'zod';
import { LocalDateString } from '../services/service.ts';

/**
 * Google Reservations, phase 1 (block B33; GGL-001; FEAT-009 phase 1 with its
 * v2.0 update; ADR 0011; registers DR-05, DR-96, DR-97).
 *
 * Phase 1 is the location's own booking link with `?ref=google` on its Google
 * Business Profile — placed by the owner by hand. There is no feed, no partner
 * API and no booking inside Google (decision B14). Routes:
 *   GET   /orgs/:o/locations/:l/integrations/google              settings.modify — state, derived status, link, check
 *   PATCH /orgs/:o/locations/:l/integrations/google              settings.modify — link added, location data, pause/off/on
 *   POST  /orgs/:o/locations/:l/integrations/google/reachability settings.modify — run the link check now (DR-97 a)
 *   GET   /orgs/:o/locations/:l/reports/channels?source=google   report.read — Google as a channel (P11)
 * A booking through the link is stored as `source = google`,
 * `source_detail = link` (DR-96); while Google is paused or switched off the
 * server refuses Google-tagged bookings (409 GOOGLE_PAUSED) and the page shows
 * the phone number (P4).
 */

/** What the owner chose (P4): `paused` and `off` both stop Google bookings; only `active` takes them. */
export const GoogleState = z.enum(['active', 'paused', 'off']);
export type GoogleState = z.infer<typeof GoogleState>;

/**
 * The status, derived from facts and never switched on (P3), in order of
 * precedence. The two partner statuses of FEAT-009 are phase 2 (DR-97 b).
 *   deactivated     — the owner paused or switched off Google
 *   not_set_up      — no online booking possible (no online
 *                     zone with an online table, or no service)
 *   sync_problem    — the link check fails: the booking page is closed
 *   connected       — evidence: a real guest booking arrived through the link
 *   awaiting_google — the owner said "I added the link", no Google booking yet
 *   link_available  — the starting state of a location that can take bookings
 */
export const GoogleStatus = z.enum([
  'deactivated',
  'not_set_up',
  'sync_problem',
  'connected',
  'awaiting_google',
  'link_available',
]);
export type GoogleStatus = z.infer<typeof GoogleStatus>;

/** Why the link check fails (DR-97 a: an internal check, no outgoing call). */
export const GoogleCheckProblem = z.enum(['no_online_table', 'no_service', 'booking_closed']);
export type GoogleCheckProblem = z.infer<typeof GoogleCheckProblem>;

export const GoogleCheck = z.object({
  ok: z.boolean(),
  problems: z.array(GoogleCheckProblem),
  /** When the owner last ran the check (POST …/reachability); null until then. The status always uses the live facts. */
  checkedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type GoogleCheck = z.infer<typeof GoogleCheck>;

const optionalText = (max: number) => z.string().trim().max(max).nullable();

/** The location as Google should know it (P12): for the owner's own check; nothing is sent to Google in phase 1. */
export const GoogleLocationData = z.object({
  matchName: optionalText(200),
  matchStreet: optionalText(200),
  matchPostcode: optionalText(20),
  matchLocality: optionalText(100),
  matchPhone: optionalText(32),
  /** A Google Maps link to the listing, or null. */
  mapsUrl: z
    .string()
    .trim()
    .max(500)
    .regex(/^https:\/\/(www\.)?(google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps)\S*$/i, {
      message: 'a Google Maps link',
    })
    .nullable(),
  /** A Google Place ID (letters, digits, `_` and `-`), or null. */
  placeId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{10,300}$/, { message: 'a Google Place ID' })
    .nullable(),
});
export type GoogleLocationData = z.infer<typeof GoogleLocationData>;

export const GoogleIntegration = z.object({
  locationId: z.uuid(),
  state: GoogleState,
  status: GoogleStatus,
  /** The link to paste on Google: the location's public booking page with `?ref=google` (ADR 0012). */
  link: z.string(),
  linkAddedAt: z.iso.datetime({ offset: true }).nullable(),
  location: GoogleLocationData,
  check: GoogleCheck,
  /** Real guest bookings through the link (`source_detail = link`, online, never staff-made). */
  evidence: z.object({
    firstAt: z.iso.datetime({ offset: true }).nullable(),
    lastAt: z.iso.datetime({ offset: true }).nullable(),
    /** Live (not cancelled) link bookings whose business date is in the location's current month. */
    thisMonth: z.int(),
  }),
  /** 0 until the location's Google record is first saved. */
  version: z.int().min(0),
});
export type GoogleIntegration = z.infer<typeof GoogleIntegration>;

/** PATCH: only the fields sent change; `version` is the one read (0 before the first save). */
export const UpdateGoogleIntegrationRequest = z
  .strictObject({
    version: z.int().min(0),
    state: GoogleState.optional(),
    /** true: "I added the link to Google" (now); false: undo. */
    linkAdded: z.boolean().optional(),
    location: GoogleLocationData.partial().optional(),
  })
  .refine((body) => body.state !== undefined || body.linkAdded !== undefined || body.location !== undefined, {
    message: 'nothing to change',
  });
export type UpdateGoogleIntegrationRequest = z.infer<typeof UpdateGoogleIntegrationRequest>;

/** Where a Google booking came from (P11). `unknown`: staff set "Google" by hand (never evidence). */
export const GoogleOrigin = z.enum(['link', 'unknown']);
export type GoogleOrigin = z.infer<typeof GoogleOrigin>;

/** The longest channel report (as the B29 types report). */
export const MAX_CHANNEL_REPORT_DAYS = 366;

const daysBetween = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

export const ChannelReportQuery = z
  .strictObject({ source: z.literal('google'), from: LocalDateString, to: LocalDateString })
  .refine((q) => daysBetween(q.from, q.to) >= 0, { message: 'from after to', path: ['to'] })
  .refine((q) => daysBetween(q.from, q.to) < MAX_CHANNEL_REPORT_DAYS, {
    message: `at most ${MAX_CHANNEL_REPORT_DAYS} days`,
    path: ['to'],
  });
export type ChannelReportQuery = z.infer<typeof ChannelReportQuery>;

/**
 * Google as a channel (P11) over business dates from–to. Cancelled and
 * no-show bookings are counted separately and left out of the guests. No
 * revenue: there is no till data yet (FEAT-009 O12), so `revenue` is always
 * null and the page shows "—". No commission or conversion estimates.
 */
export const ChannelReport = z.object({
  from: LocalDateString,
  to: LocalDateString,
  origins: z.array(
    z.object({
      origin: GoogleOrigin,
      /** Confirmed and requested bookings, cancelled ones excluded. */
      reservations: z.int(),
      guests: z.int(),
      cancellations: z.int(),
      noShows: z.int(),
    }),
  ),
  /** Guests per ISO weekday 1–7 (Monday first). */
  weekdays: z.array(z.int()).length(7),
  /** Guests per arrival hour 0–23 in the location's zone. */
  hours: z.array(z.int()).length(24),
  /** Every reservation of the period that is not cancelled, for the share. */
  allReservations: z.int(),
  revenue: z.null(),
});
export type ChannelReport = z.infer<typeof ChannelReport>;

/**
 * `source_detail` values only the public booking path writes for a Google
 * booking (DR-96): staff writes refuse them (422 `reserved`), so a staff-made
 * booking never counts as evidence. `google` is the block-B37 spelling, read as `link`.
 */
export const GOOGLE_SOURCE_DETAILS = ['link', 'business_link', 'e2e', 'google'] as const;

/** The derivation of P3, shared by the server and the tests. */
export function googleStatus(facts: {
  state: GoogleState;
  problems: GoogleCheckProblem[];
  evidence: boolean;
  linkAdded: boolean;
}): GoogleStatus {
  if (facts.state !== 'active') return 'deactivated';
  if (facts.problems.some((p) => p !== 'booking_closed')) return 'not_set_up';
  if (facts.problems.includes('booking_closed')) return 'sync_problem';
  if (facts.evidence) return 'connected';
  if (facts.linkAdded) return 'awaiting_google';
  return 'link_available';
}

/** The link to paste on Google (P1, P2): the public booking page with `?ref=google`. */
export function googleLink(base: string, slug: string): string {
  return `${base.replace(/\/+$/, '')}/book/${encodeURIComponent(slug)}?ref=google`;
}

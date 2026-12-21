import { z } from 'zod';
import { LocalDateString } from '../services/service.ts';
import { AuditActorType } from './audit.ts';

/**
 * The activity log (FEAT-016; register DR-141): every recorded change to a
 * reservation at one location, for the people who run it.
 *
 *   GET /orgs/{orgId}/locations/{locationId}/activity?from&to&kind&actor&q&reservation&limit&cursor&format
 *   GET /orgs/{orgId}/locations/{locationId}/activity/people?from&to
 *
 * Permission `audit.activity_read` ("view activity log"). It reads the
 * immutable audit (block B07): there is no route that changes or deletes an
 * entry. Names (staff member, guest, table, zone, type) and the old → new
 * values are resolved when the log is read, never stored in the audit row, so
 * a renamed table shows its current name and an anonymised guest shows no name
 * (decision B9). Free text a guest or staff member wrote (note, occasion,
 * reason) is never shown: only that it changed.
 */

/** The kinds of activity a staff member filters on (the reference's Nieuw, Tafels, Tijd en gasten, Status, Overig). */
export const ACTIVITY_KINDS = ['new', 'table', 'time', 'status', 'other'] as const;
export const ActivityKind = z.enum(ACTIVITY_KINDS);
export type ActivityKind = z.infer<typeof ActivityKind>;

export const ACTIVITY_PAGE_DEFAULT = 50;
export const ACTIVITY_PAGE_MAX = 200;
/** The longest period one request reads (partition pruning), as for the audit search. */
export const ACTIVITY_MAX_DAYS = 366;
/** The most rows one CSV download holds; a larger result asks for a narrower filter (VALIDATION_FAILED). */
export const ACTIVITY_EXPORT_MAX = 50_000;

const daysBetween = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

/** Who: a staff member's user id, every guest action, or every automatic one (system and import). */
export const ActivityActorFilter = z.union([z.uuid(), z.enum(['guest', 'system'])]);

export const ActivityQuery = z
  .strictObject({
    /** Local dates of the location (when it happened), both included. Required unless `reservation` is given. */
    from: LocalDateString.optional(),
    to: LocalDateString.optional(),
    kind: ActivityKind.optional(),
    actor: ActivityActorFilter.optional(),
    /** Part of a guest name, a table or a staff member's name; case-insensitive. */
    q: z.string().trim().min(1).max(100).optional(),
    /** One reservation's entries (the panel's History tab); without a period: all of them. */
    reservation: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(ACTIVITY_PAGE_MAX).optional(),
    /** The `nextCursor` of the previous page. */
    cursor: z.string().min(1).max(200).optional(),
    /** `csv`: every row of the filtered result as a download, headers in the staff member's language. */
    format: z.enum(['json', 'csv']).optional(),
  })
  .refine((q) => (q.from === undefined) === (q.to === undefined), { message: 'from and to together', path: ['to'] })
  .refine((q) => q.reservation !== undefined || q.from !== undefined, { message: 'a period', path: ['from'] })
  .refine((q) => !q.from || !q.to || daysBetween(q.from, q.to) >= 0, { message: 'from ≤ to', path: ['to'] })
  .refine((q) => !q.from || !q.to || daysBetween(q.from, q.to) < ACTIVITY_MAX_DAYS, {
    message: `at most ${ACTIVITY_MAX_DAYS} days`,
    path: ['to'],
  });
export type ActivityQuery = z.infer<typeof ActivityQuery>;

/** The staff filter: the people who changed something at the location in the period. */
export const ActivityPeopleQuery = z
  .strictObject({ from: LocalDateString, to: LocalDateString })
  .refine((q) => daysBetween(q.from, q.to) >= 0, { message: 'from ≤ to', path: ['to'] })
  .refine((q) => daysBetween(q.from, q.to) < ACTIVITY_MAX_DAYS, {
    message: `at most ${ACTIVITY_MAX_DAYS} days`,
    path: ['to'],
  });
export type ActivityPeopleQuery = z.infer<typeof ActivityPeopleQuery>;

export const ActivityPerson = z.object({ id: z.uuid(), name: z.string() });
export const ActivityPeople = z.object({ items: z.array(ActivityPerson) });
export type ActivityPeople = z.infer<typeof ActivityPeople>;

/**
 * How a guest reached the change: the booking page or widget, Google, or the
 * link in the confirmation e-mail (self-service). Null for staff and system.
 */
export const ActivityVia = z.enum(['website', 'google', 'email']);
export type ActivityVia = z.infer<typeof ActivityVia>;

/**
 * One value before or after, resolved for reading: a local time (`HH:mm`), a
 * local date, a table or zone name, a number, a status code, a list of tags.
 * Null: empty (no table) or not shown (free text: only that it changed).
 */
export const ActivityValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]);
export type ActivityValue = z.infer<typeof ActivityValue>;

/**
 * One changed field. `field` names what changed: `time`, `date`, `duration`,
 * `partySize`, `table`, `zone`, `status`, `visit`, `type`, `phase`, `offer`,
 * `guest`, `tags`, `note`, `occasion`, `contact`, `language`, `source`,
 * `channel`, `deposit`, `locked`, `override`, `option` (ZC item 2: the option's
 * deadline as local `YYYY-MM-DD HH:mm`); other fields keep their key.
 */
export const ActivityChange = z.object({ field: z.string(), from: ActivityValue, to: ActivityValue });
export type ActivityChange = z.infer<typeof ActivityChange>;

export const ActivityEntry = z.object({
  id: z.uuid(),
  occurredAt: z.iso.datetime({ offset: true }),
  /** The audit action (`reservation.update`, `reservation.cancel`, `capacity.override`, …). */
  action: z.string(),
  /** Every kind the entry belongs to, the main one first: a change of time and table is both. */
  kinds: z.array(ActivityKind).min(1),
  actor: z.object({
    type: AuditActorType,
    /** The staff member's user id; null for guests and the system. */
    id: z.uuid().nullable(),
    /** The staff member's current name; null for guests and the system. */
    name: z.string().nullable(),
    via: ActivityVia.nullable(),
    /** Done through an organisation-wide (HQ) membership (block B22c). */
    viaHq: z.boolean(),
  }),
  /** The reservation as it is now; null when it is no longer readable. */
  reservation: z
    .object({
      id: z.uuid(),
      /** Null once the guest is anonymised, or without a name. */
      guestName: z.string().nullable(),
      date: LocalDateString,
      time: z.string(),
      partySize: z.int(),
      /** The table or combination now, or null without one. */
      table: z.string().nullable(),
    })
    .nullable(),
  changes: z.array(ActivityChange),
});
export type ActivityEntry = z.infer<typeof ActivityEntry>;

export const ActivityPage = z.object({
  items: z.array(ActivityEntry),
  /** Pass as `cursor` for the next (older) page; null on the last page. */
  nextCursor: z.string().nullable(),
});
export type ActivityPage = z.infer<typeof ActivityPage>;

import { z } from 'zod';
import { PosConnection } from '../admin/admin.ts';

/**
 * POS walk-in import (block B35; POS-001, ADM-003 adapter side; FEAT-008 v2.0
 * V1 scope; decisions B16, T9; ADR 0015; registers DR-03, DR-99).
 *
 * A connected POS posts walk-in events to Guestit, signed with its
 * connection's secret. Each event becomes at most one local walk-in
 * reservation; nothing is ever sent back to the POS. The provider's own
 * format is unknown (DR-03): the simulated provider speaks the normalised
 * model below directly, and a real provider gets a mapper in front of it once
 * its format is verified.
 */

/** The request headers of a signed event. */
export const POS_TIMESTAMP_HEADER = 'x-guestit-timestamp';
export const POS_SIGNATURE_HEADER = 'x-guestit-signature';
/** A signature older or newer than this (seconds) is refused: replays of an old request fail. */
export const POS_SIGNATURE_TOLERANCE_SECONDS = 300;
/** DR-99 e: an event this much older than now is rejected (minutes)… */
export const POS_EVENT_MAX_AGE_MINUTES = 120;
/** …and this much in the future (minutes). */
export const POS_EVENT_MAX_FUTURE_MINUTES = 5;

/**
 * What is signed: `<timestamp>.<raw body>`, HMAC-SHA256 with the connection
 * secret, sent as `v1=<hex>` in `X-Guestit-Signature`; the timestamp is Unix
 * seconds in `X-Guestit-Timestamp`.
 */
export function posSigningInput(timestamp: string, rawBody: string): string {
  return `${timestamp}.${rawBody}`;
}

/**
 * One walk-in from the POS (normalised model). Unknown fields — a guest's
 * name, a phone number — are dropped, never stored (data minimisation).
 */
export const PosWalkInEvent = z.object({
  eventId: z.string().trim().min(1).max(100),
  type: z.literal('walk_in'),
  /** When the party was seated at the POS (DR-99 e: the arrival). */
  occurredAt: z.iso.datetime({ offset: true }),
  partySize: z.int().min(1).max(100),
  /** The POS's table name; matched to a Guestit table of the location by name. */
  tableRef: z
    .string()
    .nullish()
    .transform((value) => {
      const trimmed = value?.trim();
      return trimmed ? trimmed : null;
    })
    .pipe(z.string().max(50).nullable()),
});
export type PosWalkInEvent = z.infer<typeof PosWalkInEvent>;

/**
 * - `seated`: a walk-in, seated on the named table (DR-99 c);
 * - `unassigned`: a walk-in without a table — the named table was taken or
 *   unknown, or none was named; staff seat it (DR-99 c);
 * - `refused`: the capacity check refused even an unassigned reservation;
 *   nothing created, staff enter it by hand (DR-99 d);
 * - `rejected`: the event was invalid, too old or in the future (DR-99 e), or
 *   walk-ins are off for the location; nothing created;
 * - `processing`: being handled (a second delivery meanwhile waits for it).
 */
export const PosEventStatus = z.enum(['seated', 'unassigned', 'refused', 'rejected', 'processing']);
export type PosEventStatus = z.infer<typeof PosEventStatus>;

/** Why an event was not seated as asked, as a code (never the event's values). */
export const PosEventReason = z.enum([
  'table_taken',
  'table_unknown',
  'no_table',
  'capacity',
  'invalid',
  'too_old',
  'in_future',
  'walkins_off',
]);
export type PosEventReason = z.infer<typeof PosEventReason>;

/** The answer to the POS: the same for a repeated delivery of the same event. */
export const PosEventResult = z.object({
  eventId: z.string(),
  status: PosEventStatus,
  reason: PosEventReason.nullable(),
  /** The capacity or validation code behind `refused` / `rejected`, if any. */
  code: z.string().nullable(),
  reservationId: z.uuid().nullable(),
});
export type PosEventResult = z.infer<typeof PosEventResult>;

/** One received event as the event log shows it. */
export const PosEvent = z.object({
  id: z.uuid(),
  connectionId: z.uuid(),
  provider: z.string(),
  eventId: z.string(),
  occurredAt: z.iso.datetime({ offset: true }).nullable(),
  receivedAt: z.iso.datetime({ offset: true }),
  partySize: z.int().nullable(),
  tableRef: z.string().nullable(),
  status: PosEventStatus,
  reason: PosEventReason.nullable(),
  code: z.string().nullable(),
  /** Validation issues of a rejected event: field and code only. */
  issues: z.array(z.object({ field: z.string(), code: z.string() })),
  reservationId: z.uuid().nullable(),
  /** The table the walk-in was seated on. */
  seatLabel: z.string().nullable(),
});
export type PosEvent = z.infer<typeof PosEvent>;

/** The last events of a location, newest first. */
export const PosEventList = z.object({ items: z.array(PosEvent) });
export type PosEventList = z.infer<typeof PosEventList>;

/** At most this many events are listed (newest first). */
export const POS_EVENT_LIST_LIMIT = 100;

export const IssuePosSecretRequest = z.strictObject({ version: z.int().min(1) });
export type IssuePosSecretRequest = z.infer<typeof IssuePosSecretRequest>;

/**
 * A new secret for a connection, shown this once: it is stored encrypted and
 * never returned again. Issuing again replaces it (the old one stops working).
 */
export const IssuedPosSecret = z.object({
  connection: PosConnection,
  secret: z.string(),
  /** Where the POS posts its events (path on the api). */
  endpoint: z.string(),
});
export type IssuedPosSecret = z.infer<typeof IssuedPosSecret>;

/** DR-99 e: is the event's time within the window around now? (pure; unit-tested) */
export function posEventTiming(occurredAt: Date, now: Date): 'ok' | 'too_old' | 'in_future' {
  const diff = now.getTime() - occurredAt.getTime();
  if (diff > POS_EVENT_MAX_AGE_MINUTES * 60_000) return 'too_old';
  if (-diff > POS_EVENT_MAX_FUTURE_MINUTES * 60_000) return 'in_future';
  return 'ok';
}

/** Match a POS table name to a Guestit table name: trimmed, case and inner spaces ignored. */
export function posTableKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** `source_detail` of a walk-in imported from the POS; staff writes refuse it. */
export const POS_SOURCE_DETAIL = 'pos';

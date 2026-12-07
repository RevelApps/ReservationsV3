import { z } from 'zod';
import { Locale } from '../common/locale.ts';
import { OverrideRequest, Reservation, SeatChoice } from '../reservations/reservation.ts';
import { LocalDateString, LocalTimeOfDay } from '../services/service.ts';

/**
 * The waitlist of one location (block B17; RES-009; register DR-68).
 *   GET  /orgs/{orgId}/locations/{locationId}/waitlist?businessDate   the open entries, best first
 *   POST …/waitlist                       put a guest on the list
 *   PATCH …/waitlist/{entryId}            change name, phone, party, wanted time, priority, note
 *   POST …/waitlist/{entryId}/offer       offer the best free table now (the server chooses, or staff name one)
 *   POST …/waitlist/{entryId}/answer      record the guest's answer: accepted seats the guest now
 *   POST …/waitlist/{entryId}/convert     book a reservation at the wanted time instead
 *   POST …/waitlist/{entryId}/remove      take the guest off the list
 * Every mutation needs reservation.create and an Idempotency-Key. An offer is
 * recorded only: no message is sent until notifications arrive (block B22);
 * staff call the guest.
 */

const Instant = z.iso.datetime({ offset: true });

export const WaitlistStatus = z.enum(['waiting', 'offered', 'seated', 'booked', 'removed']);
export type WaitlistStatus = z.infer<typeof WaitlistStatus>;

export const WaitlistPriority = z.enum(['normal', 'high']);
export type WaitlistPriority = z.infer<typeof WaitlistPriority>;

export const WaitlistEntry = z.object({
  id: z.uuid(),
  locationId: z.uuid(),
  businessDate: LocalDateString,
  name: z.string(),
  /** E.164; needed to offer a place. */
  phone: z.string().nullable(),
  /** For the "table free" e-mail (block B22b; DR-74 i). */
  email: z.string().nullable(),
  /** The language of the guest's messages. */
  language: Locale,
  partySize: z.int(),
  wantedTime: LocalTimeOfDay.nullable(),
  /** The wait time quoted when the guest was added (the location's setting then); null = not mentioned. */
  quotedMinutes: z.int().nullable(),
  priority: WaitlistPriority,
  note: z.string().nullable(),
  status: WaitlistStatus,
  /** The open offer: the table or combination, when it was made and until when the guest may answer. */
  offer: z
    .object({
      seatId: z.uuid(),
      offeredAt: Instant,
      expiresAt: Instant,
      /** The deadline has passed; staff record the answer `expired` (or still `accepted`). */
      expired: z.boolean(),
    })
    .nullable(),
  reservationId: z.uuid().nullable(),
  version: z.int(),
  createdAt: Instant,
  closedAt: Instant.nullable(),
});
export type WaitlistEntry = z.infer<typeof WaitlistEntry>;

export const WaitlistList = z.object({ items: z.array(WaitlistEntry) });
export type WaitlistList = z.infer<typeof WaitlistList>;

export const WaitlistQuery = z.strictObject({ businessDate: LocalDateString });
export type WaitlistQuery = z.infer<typeof WaitlistQuery>;

const Name = z.string().trim().min(1).max(200);
const Phone = z.string().trim().min(6).max(32);
const WaitlistEmail = z.email().max(254);
const WaitlistLanguage = Locale;
const Note = z.string().trim().min(1).max(1000);

export const CreateWaitlistEntryRequest = z.strictObject({
  /** Default: the location's business date now. */
  businessDate: LocalDateString.optional(),
  name: Name,
  phone: Phone.optional(),
  email: WaitlistEmail.optional(),
  /** Default: Dutch. */
  language: WaitlistLanguage.optional(),
  partySize: z.int().min(1).max(1000),
  /** Default: now plus the quoted wait (or 30 minutes), as the prototype. */
  wantedTime: LocalTimeOfDay.optional(),
  priority: WaitlistPriority.optional(),
  note: Note.optional(),
});
export type CreateWaitlistEntryRequest = z.infer<typeof CreateWaitlistEntryRequest>;

export const UpdateWaitlistEntryRequest = z.strictObject({
  version: z.int().min(1),
  patch: z
    .strictObject({
      name: Name,
      phone: Phone.nullable(),
      email: WaitlistEmail.nullable(),
      language: WaitlistLanguage,
      partySize: z.int().min(1).max(1000),
      wantedTime: LocalTimeOfDay.nullable(),
      priority: WaitlistPriority,
      note: Note.nullable(),
    })
    .partial(),
});
export type UpdateWaitlistEntryRequest = z.infer<typeof UpdateWaitlistEntryRequest>;

/** Offer a table now: the server chooses the best free one (smallest that fits), or staff name it. */
export const WaitlistOfferRequest = z.strictObject({
  version: z.int().min(1).optional(),
  seat: SeatChoice.optional(),
});
export type WaitlistOfferRequest = z.infer<typeof WaitlistOfferRequest>;

/** The guest's answer. `accepted` books the offered table now with the guest seated; when that table was taken meanwhile the server chooses another, or the offer lapses. */
export const WaitlistAnswerRequest = z.strictObject({
  answer: z.enum(['accepted', 'declined', 'expired']),
  version: z.int().min(1).optional(),
  override: OverrideRequest.optional(),
});
export type WaitlistAnswerRequest = z.infer<typeof WaitlistAnswerRequest>;

/** Book a reservation at the wanted time (or the given time) instead of waiting. */
export const WaitlistConvertRequest = z.strictObject({
  version: z.int().min(1).optional(),
  time: LocalTimeOfDay.optional(),
  occurrence: z.enum(['first', 'second']).optional(),
  seat: SeatChoice.optional(),
  override: OverrideRequest.optional(),
});
export type WaitlistConvertRequest = z.infer<typeof WaitlistConvertRequest>;

export const WaitlistRemoveRequest = z.strictObject({ version: z.int().min(1).optional() });
export type WaitlistRemoveRequest = z.infer<typeof WaitlistRemoveRequest>;

/**
 * The result of an answer or a conversion. `outcome`:
 *   seated   — the offer was accepted; `reservation` is the new, seated booking
 *   moved    — accepted, but the offered table was taken; seated at another table
 *   lapsed   — accepted, but nothing is free now; the guest stays on the list
 *   declined, expired — the offer is withdrawn; the guest stays on the list
 *   booked   — converted to a reservation
 */
export const WaitlistResult = z.object({
  entry: WaitlistEntry,
  outcome: z.enum(['seated', 'moved', 'lapsed', 'declined', 'expired', 'booked']),
  reservation: Reservation.nullable(),
});
export type WaitlistResult = z.infer<typeof WaitlistResult>;

import { z } from 'zod';
import { translationsOf } from '../common/translations.ts';
import { LocalDateString, LocalTimeOfDay } from '../services/service.ts';

/**
 * Booking Experiences and rewards (block B32; EXP-001; FEAT-007 with its
 * v2.0 update; decisions B14, B16; registers DR-19, DR-20, DR-95; ADR 0008).
 *
 * A restaurant invites a guest on its booking page to come at a time that
 * suits it better, with an honest reward — only for times the normal
 * availability check can honour, within a daily cap and an optional
 * campaign-wide cap. The agreed reward is frozen on the reservation
 * (`ReservationExperience`) and used as redemptions that staff record. Not a
 * loyalty system: no accounts, no points (DR-20).
 *
 * Staff routes under /orgs/{orgId}/locations/{locationId}:
 *   GET    /booking-experiences                        settings.modify — list, usage, the master switch
 *   POST   /booking-experiences                        settings.modify — create (starts paused, P15)
 *   GET · PUT · DELETE /booking-experiences/{id}       settings.modify — read, change (version), delete if never booked
 *   POST   /booking-experiences/{id}/activate · /pause settings.modify — publication (422 EXPERIENCE_INCOMPLETE)
 *   POST   /reservations/{id}/redemptions              reservation.service — record the open quantity (DR-95 b)
 *   POST   /reservations/{id}/redemptions/{rid}/reverse reservation.modify — a correction; never a delete
 *   GET    /reports/booking-experiences?from&to        report.read
 * Public routes under /public/book/{slug} (public-booking.ts):
 *   GET    /experiences?date&time&pax                  up to two offers for the chosen time (indicative)
 *   POST   /experience-events                          shown / selected, once per widget session (P13; DR-19)
 * Booking with an offer: PublicReservationRequest.experience; the server
 * repeats the offer rule under the experience row lock (409 EXPERIENCE_UNAVAILABLE).
 */

/** The reward presets (FEAT-007 S9). The label is the restaurant's own words, in the booking page's language. */
export const RewardKind = z.enum([
  'first_soft_drink',
  'welcome_drink',
  'dessert',
  'coffee',
  'aperitif',
  'side_dish',
  'custom',
]);
export type RewardKind = z.infer<typeof RewardKind>;
export const RewardBasis = z.enum(['per_person', 'per_reservation']);
export type RewardBasis = z.infer<typeof RewardBasis>;
/** `smart` (P9): offer only an alternative that creates an extra table round or spreads arrivals. */
export const ExperienceMode = z.enum(['manual', 'smart']);
export type ExperienceMode = z.infer<typeof ExperienceMode>;
export const ExperienceStatus = z.enum(['active', 'paused']);
export type ExperienceStatus = z.infer<typeof ExperienceStatus>;

/** At most this many alternatives are shown, always followed by the guest's own time (P3.7; acceptance 11). */
export const MAX_EXPERIENCE_ALTERNATIVES = 2;
/** The expected table durations an experience may set (P16 allowlist); null = the location's stay rules (P8). */
export const EXPERIENCE_DURATIONS = [60, 75, 90, 105, 120, 150] as const;
/** The minimum booking lead times an experience may set, in minutes (P16 allowlist). */
export const EXPERIENCE_LEAD_TIMES = [0, 30, 60, 120, 240, 1440] as const;
export const EXPERIENCE_SHIFTS = [30, 60] as const;

const Money = z.string().regex(/^\d{1,6}(\.\d{1,2})?$/, 'amount: up to two decimals');
const Weekday = z.int().min(1).max(7);
const Shifts = z
  .array(z.literal(EXPERIENCE_SHIFTS))
  .max(2)
  .refine((list) => new Set(list).size === list.length, { message: 'each shift once' });
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/**
 * FEAT-019 item 4: what the guest reads, per language; empty = the stored text.
 * The agreement freezes the texts in the language the guest booked in.
 */
export const ExperienceTranslations = translationsOf({
  guestTitle: z.string().trim().max(60),
  guestText: z.string().trim().max(400),
  rewardLabel: z.string().trim().max(60),
  guestConditions: z.string().trim().max(300),
});
export type ExperienceTranslations = z.infer<typeof ExperienceTranslations>;

const ExperienceFields = {
  /** For the team; never reaches a guest (P14). */
  name: z.string().trim().min(1).max(60),
  internalDescription: z.string().trim().max(400).nullable(),
  guestTitle: z.string().trim().min(1).max(60),
  /** `{alternative}`, `{chosen}` and `{reward}` are filled in (fillGuestText). */
  guestText: z.string().trim().min(1).max(400),
  mode: ExperienceMode,
  /** 1 = Monday … 7 = Sunday; empty = every day. */
  weekdays: z
    .array(Weekday)
    .max(7)
    .refine((list) => new Set(list).size === list.length, { message: 'each weekday once' }),
  validFrom: LocalDateString.nullable(),
  validUntil: LocalDateString.nullable(),
  /** The wall-clock window in which an alternative may fall (S7). */
  windowStart: LocalTimeOfDay,
  windowEnd: LocalTimeOfDay,
  excludedDates: z.array(LocalDateString).max(100),
  /**
   * Only inside a service of this name (the lunch/dinner choice, S7; matched
   * without regard to case, as services are kept per weekday); null = every service.
   */
  serviceName: z.string().trim().min(1).max(100).nullable(),
  minParty: z.int().min(1).max(30),
  maxParty: z.int().min(1).max(30),
  /** Fixed alternative times, inside the window (S8). */
  fixedTimes: z
    .array(LocalTimeOfDay)
    .max(8)
    .refine((list) => new Set(list).size === list.length, { message: 'each time once' }),
  /** Offer the chosen time minus 30 and/or 60 minutes. */
  shiftEarlier: Shifts,
  /** Offer the chosen time plus 30 and/or 60 minutes. */
  shiftLater: Shifts,
  /** Live reservations (confirmed or request) carrying it on one booked date (P6; O10). */
  dailyCap: z.int().min(1).max(200),
  /** The same over the whole campaign; null = none (O1). */
  totalCap: z.int().min(1).max(100_000).nullable(),
  durationMinutes: z.literal(EXPERIENCE_DURATIONS).nullable(),
  minLeadMinutes: z.literal(EXPERIENCE_LEAD_TIMES),
  rewardKind: RewardKind,
  /** The reward as the guest reads it, e.g. "een gratis welkomstdrankje". */
  rewardLabel: z.string().trim().min(1).max(60),
  rewardBasis: RewardBasis,
  rewardQuantity: z.int().min(1).max(10),
  /** An estimate for the report only (P12); never charged. */
  rewardUnitCost: Money,
  guestConditions: z.string().trim().max(300).nullable(),
};

type FieldValues = {
  minParty: number;
  maxParty: number;
  windowStart: string;
  windowEnd: string;
  validFrom: string | null;
  validUntil: string | null;
  fixedTimes: string[];
};

/** Cross-field rules (P16: validated, never silently corrected). */
function checkFields(value: FieldValues, ctx: z.RefinementCtx): void {
  if (value.minParty > value.maxParty) {
    ctx.addIssue({ code: 'custom', path: ['maxParty'], message: 'maxParty below minParty' });
  }
  if (minutesOf(value.windowStart) > minutesOf(value.windowEnd)) {
    ctx.addIssue({ code: 'custom', path: ['windowEnd'], message: 'windowEnd before windowStart' });
  }
  if (value.validFrom && value.validUntil && value.validFrom > value.validUntil) {
    ctx.addIssue({ code: 'custom', path: ['validUntil'], message: 'validUntil before validFrom' });
  }
  for (const [index, time] of value.fixedTimes.entries()) {
    const m = minutesOf(time);
    if (m < minutesOf(value.windowStart) || m > minutesOf(value.windowEnd)) {
      ctx.addIssue({ code: 'custom', path: ['fixedTimes', index], message: 'outside the window' });
    }
  }
}

export const CreateBookingExperienceRequest = z
  .strictObject({ ...ExperienceFields, translations: ExperienceTranslations.optional() })
  .superRefine(checkFields);
export type CreateBookingExperienceRequest = z.infer<typeof CreateBookingExperienceRequest>;
export const UpdateBookingExperienceRequest = z
  .strictObject({ ...ExperienceFields, translations: ExperienceTranslations.optional(), version: z.int().min(1) })
  .superRefine(checkFields);
export type UpdateBookingExperienceRequest = z.infer<typeof UpdateBookingExperienceRequest>;
/** POST …/activate · …/pause. */
export const ExperienceStatusRequest = z.strictObject({ version: z.int().min(1) });
export type ExperienceStatusRequest = z.infer<typeof ExperienceStatusRequest>;

export const BookingExperience = z.object({
  id: z.uuid(),
  ...ExperienceFields,
  translations: ExperienceTranslations,
  status: ExperienceStatus,
  usage: z.object({
    /** Live agreements booked for the location's today, against `dailyCap`. */
    today: z.int(),
    /** Live agreements over the campaign, against `totalCap`. */
    total: z.int(),
    /** Every agreement ever made (any status); above 0 it can no longer be deleted (P15). */
    ever: z.int(),
  }),
  /**
   * Smart Optimization needs tables to reason about (P9; S11): with none,
   * `limitation` says so and the experience behaves as manual.
   */
  smart: z.object({ available: z.boolean(), limitation: z.enum(['no_tables']).nullable() }),
  version: z.int().min(1),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type BookingExperience = z.infer<typeof BookingExperience>;

export const BookingExperienceList = z.object({
  /** The master switch (P18; DR-95 d): `widgetBookingExperiences` in the location settings. */
  enabled: z.boolean(),
  /** The location's calendar date now: `usage.today` counts it. */
  today: LocalDateString,
  items: z.array(BookingExperience),
});
export type BookingExperienceList = z.infer<typeof BookingExperienceList>;

// ---- the booking page ----

export const ExperienceOfferQuery = z.strictObject({
  date: LocalDateString,
  /** The time the guest chose. */
  time: LocalTimeOfDay,
  pax: z.coerce.number().int().min(1).max(1000),
});
export type ExperienceOfferQuery = z.infer<typeof ExperienceOfferQuery>;

export const ExperienceReward = z.object({ label: z.string(), basis: RewardBasis, quantity: z.int() });
export type ExperienceReward = z.infer<typeof ExperienceReward>;

export const ExperienceOffer = z.object({
  experienceId: z.uuid(),
  alternativeTime: LocalTimeOfDay,
  /** Only on a clock-change night when the time occurs twice (ADR 0016). */
  occurrence: z.enum(['first', 'second']).nullable(),
  durationMinutes: z.int(),
  title: z.string(),
  /** The restaurant's text with its placeholders; the page fills them with fillGuestText. */
  text: z.string(),
  reward: ExperienceReward,
  conditions: z.string().nullable(),
  /** FEAT-019: the page shows these in the guest's language (`translated`). */
  translations: ExperienceTranslations,
});
export type ExperienceOffer = z.infer<typeof ExperienceOffer>;

/** INDICATIVE, like every availability answer: booking repeats the rule under the lock. No guest data. */
export const ExperienceOffers = z.object({
  chosenTime: LocalTimeOfDay,
  offers: z.array(ExperienceOffer).max(MAX_EXPERIENCE_ALTERNATIVES),
});
export type ExperienceOffers = z.infer<typeof ExperienceOffers>;

/** P13 (DR-19): counted once per widget session for each date, chosen time, party, experience and alternative. */
export const ExperienceEventRequest = z.strictObject({
  /** A random id the page makes per session; no personal data. */
  sessionId: z.uuid(),
  experienceId: z.uuid(),
  date: LocalDateString,
  chosenTime: LocalTimeOfDay,
  alternativeTime: LocalTimeOfDay,
  partySize: z.int().min(1).max(1000),
  kind: z.enum(['shown', 'selected']),
});
export type ExperienceEventRequest = z.infer<typeof ExperienceEventRequest>;

/** On PublicReservationRequest: the offer the guest took, and the time they chose themselves. */
export const ExperienceChoice = z.strictObject({ id: z.uuid(), originalTime: LocalTimeOfDay });
export type ExperienceChoice = z.infer<typeof ExperienceChoice>;

/** `details[0].code` of 409 EXPERIENCE_UNAVAILABLE (P5; ADR 0008). */
export const ExperienceUnavailableReason = z.enum([
  'inactive',
  'not_valid',
  'cap_reached',
  'capacity',
  'lead_time',
  'time_mismatch',
]);
export type ExperienceUnavailableReason = z.infer<typeof ExperienceUnavailableReason>;

// ---- the agreement on a reservation ----

export const Redemption = z.object({
  id: z.uuid(),
  quantity: z.int().min(1),
  /** Only `back_office` in V1; FEAT-008 adds the POS. */
  source: z.enum(['back_office']),
  appliedBy: z.uuid().nullable(),
  appliedAt: z.iso.datetime({ offset: true }),
  status: z.enum(['applied', 'reversed']),
  reversedBy: z.uuid().nullable(),
  reversedAt: z.iso.datetime({ offset: true }).nullable(),
  reversalReason: z.string().nullable(),
});
export type Redemption = z.infer<typeof Redemption>;

/**
 * The frozen agreement (P2): what the guest was promised at booking. Later
 * edits of the experience never touch it. `status` `dropped`: staff decided,
 * after a move, that the reward does not survive (O2; acceptance 5).
 */
export const ReservationExperience = z.object({
  experienceId: z.uuid(),
  experienceName: z.string(),
  guestTitle: z.string(),
  bookedDate: LocalDateString,
  bookedTime: LocalTimeOfDay,
  originalTime: LocalTimeOfDay,
  rewardKind: RewardKind,
  rewardLabel: z.string(),
  rewardBasis: RewardBasis,
  rewardQuantity: z.int(),
  rewardUnitCost: z.string(),
  guestConditions: z.string().nullable(),
  committedAt: z.iso.datetime({ offset: true }),
  status: z.enum(['active', 'dropped']),
  droppedAt: z.iso.datetime({ offset: true }).nullable(),
  /** The reward for the current party, never below what was used (decision B16; rewardTotal). */
  total: z.int(),
  /** The sum of the applied redemptions. */
  used: z.int(),
  /** total − used; 0 on a dropped agreement. */
  open: z.int(),
  redemptions: z.array(Redemption),
});
export type ReservationExperience = z.infer<typeof ReservationExperience>;

/** POST /reservations/{id}/redemptions (reservation.service): records everything still open as one redemption. */
export const CreateRedemptionRequest = z.strictObject({ version: z.int().min(1) });
export type CreateRedemptionRequest = z.infer<typeof CreateRedemptionRequest>;
/** POST /reservations/{id}/redemptions/{redemptionId}/reverse (reservation.modify). */
export const ReverseRedemptionRequest = z.strictObject({
  version: z.int().min(1),
  reason: z.string().trim().min(3).max(300),
});
export type ReverseRedemptionRequest = z.infer<typeof ReverseRedemptionRequest>;
/**
 * On a change that moves a reservation with a live agreement to another date
 * or time (O2): staff decide whether the reward survives (422
 * `experienceDecision` `required` without it). Audited.
 */
export const ExperienceDecision = z.enum(['keep', 'drop']);
export type ExperienceDecision = z.infer<typeof ExperienceDecision>;

// ---- the report ----

export const MAX_EXPERIENCE_REPORT_DAYS = 92;
const daysBetween = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

export const ExperienceReportQuery = z
  .strictObject({ from: LocalDateString, to: LocalDateString })
  .refine((q) => daysBetween(q.from, q.to) >= 0, { message: 'from after to', path: ['to'] })
  .refine((q) => daysBetween(q.from, q.to) < MAX_EXPERIENCE_REPORT_DAYS, {
    message: `at most ${MAX_EXPERIENCE_REPORT_DAYS} days`,
    path: ['to'],
  });
export type ExperienceReportQuery = z.infer<typeof ExperienceReportQuery>;

/** P12: correlation, never proof; no revenue figure (S12; OPT-010 precedent). */
export const ExperienceReport = z.object({
  from: LocalDateString,
  to: LocalDateString,
  items: z.array(
    z.object({
      experienceId: z.uuid(),
      name: z.string(),
      status: ExperienceStatus,
      /** Indicative counts from the booking page (P13; DR-19). */
      shown: z.int(),
      selected: z.int(),
      /** Live agreements booked for a date in the period. */
      booked: z.int(),
      /** Of those, booked at another time than the guest first chose. */
      bookedOtherTime: z.int(),
      /** Pieces used (applied redemptions). */
      issued: z.int(),
      /** issued × the unit cost frozen in each agreement; an estimate. */
      estimatedCost: z.string(),
    }),
  ),
  /** Per evening on which an experience applied or was booked: the first round and the table rounds. */
  evenings: z.array(
    z.object({
      date: LocalDateString,
      windowStart: LocalTimeOfDay,
      windowEnd: LocalTimeOfDay,
      /** Live arrivals inside the window. */
      firstRound: z.int(),
      withExperience: z.int(),
      /** The service's reservations with a table ÷ tables used (the *Table turns* rule); null without tables. */
      turns: z.number().nullable(),
    }),
  ),
});
export type ExperienceReport = z.infer<typeof ExperienceReport>;

// ---- pure rules, shared by the server, the booking page and the staff screens ----

/**
 * The reward for a party (decision B16): quantity × party size per person, or
 * the quantity per reservation — never below what was already used.
 */
export function rewardTotal(reward: { basis: RewardBasis; quantity: number }, partySize: number, used: number): number {
  const base = reward.quantity * (reward.basis === 'per_person' ? Math.max(1, partySize) : 1);
  return Math.max(base, used);
}

/** The reward as a phrase: "een gratis welkomstdrankje per persoon", "2× een dessert". */
export function rewardPhrase(reward: ExperienceReward, words: { perPerson: string }): string {
  const label = reward.label.trim();
  const counted = reward.quantity > 1 ? `${reward.quantity}× ${label}` : label;
  return reward.basis === 'per_person' ? `${counted} ${words.perPerson}` : counted;
}

/** The guest text with `{alternative}`, `{chosen}` and `{reward}` filled in (P4). */
export function fillGuestText(text: string, values: { alternative: string; chosen: string; reward: string }): string {
  return text
    .replace(/\{alternative\}/g, values.alternative)
    .replace(/\{chosen\}/g, values.chosen)
    .replace(/\{reward\}/g, values.reward);
}

/** "2× gratis welkomstdrankje": the count for this party, without a leading article (P4, P14). */
export function rewardCount(label: string, total: number): string {
  return `${total}× ${label.trim().replace(/^(een|an?|the)\s+/i, '')}`;
}

/** Why an experience cannot be activated yet (P15: a name and at least one alternative time). */
export function activationGaps(experience: {
  name: string;
  fixedTimes: string[];
  shiftEarlier: number[];
  shiftLater: number[];
}): Array<'name' | 'alternatives'> {
  const gaps: Array<'name' | 'alternatives'> = [];
  if (!experience.name.trim()) gaps.push('name');
  if (experience.fixedTimes.length + experience.shiftEarlier.length + experience.shiftLater.length === 0) {
    gaps.push('alternatives');
  }
  return gaps;
}

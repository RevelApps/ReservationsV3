import { z } from 'zod';
import { LocalDateString } from '../services/service.ts';

/**
 * Predictions (block B21b; PRED-001..005; TABLE-OPTIMIZATION-ARCHITECTURE § 3;
 * registers DR-21, DR-88 c, DR-89).
 *
 *   GET /orgs/{orgId}/locations/{locationId}/predictions?date&kind   (prediction.read)
 *
 * Advisory only (DR-89 a, b): a predicted stay is shown next to the planned
 * one and never changes it; demand is shown and never feeds the score; a
 * no-show or cancellation probability never changes, moves or double-books a
 * reservation and never adds capacity (DR-21). Until models exist every
 * figure is a historical baseline of the location's own reservations
 * (`source: baseline`); without enough history the configured duration
 * (`source: default`). Every prediction names its `modelVersion` (PRED-005).
 */

export const PREDICTION_MODEL_VERSION = 'baseline-1';

export const PredictionKind = z.enum(['duration', 'demand', 'no_show', 'cancellation']);
export type PredictionKind = z.infer<typeof PredictionKind>;

/** `model` is reserved for trained models; V1 has baselines and the configured default. */
export const PredictionSource = z.enum(['model', 'baseline', 'default']);
export type PredictionSource = z.infer<typeof PredictionSource>;

/** Party-size bands of the duration baseline (DR-88 c). */
export const PartyBand = z.enum(['1-2', '3-4', '5-6', '7+']);
export type PartyBand = z.infer<typeof PartyBand>;

export const PredictionQuery = z.strictObject({
  date: LocalDateString,
  /** One part only: `demand` fills `demand`; the other kinds fill `reservations`. Omitted: everything. */
  kind: PredictionKind.optional(),
});
export type PredictionQuery = z.infer<typeof PredictionQuery>;

export const Probability = z.object({
  /** 0–1; null without settled history. */
  probability: z.number().nullable(),
  source: PredictionSource,
});
export type Probability = z.infer<typeof Probability>;

export const ReservationPrediction = z.object({
  reservationId: z.uuid(),
  partySize: z.int(),
  duration: z.object({
    /** The expected stay: the median measured stay of this service and party band, or the planned duration. */
    minutes: z.int(),
    source: PredictionSource,
    /** The stays the median is taken over (0 for the default). */
    samples: z.int(),
    /** The duration the booking actually has (it is never changed by the prediction). */
    plannedMinutes: z.int(),
  }),
  noShow: Probability,
  cancellation: Probability,
});
export type ReservationPrediction = z.infer<typeof ReservationPrediction>;

/** Expected guests arriving in a 30-minute slot: the mean of the same weekday over the last 8 weeks. */
export const DemandSlot = z.object({
  time: z.string().regex(/^\d{2}:\d{2}$/),
  guests: z.number(),
});
export type DemandSlot = z.infer<typeof DemandSlot>;

export const Predictions = z.object({
  locationId: z.uuid(),
  date: LocalDateString,
  modelVersion: z.string(),
  /** The live reservations of the date (confirmed or request), by arrival. */
  reservations: z.array(ReservationPrediction),
  demand: z.array(DemandSlot),
  /** Sums over `reservations`: expected no-shows and cancellations (null without history). */
  expected: z.object({
    reservations: z.int(),
    noShows: z.number().nullable(),
    cancellations: z.number().nullable(),
  }),
  /** The baselines behind the figures, with what they are taken over. */
  baseline: z.object({
    historyFrom: LocalDateString,
    historyTo: LocalDateString,
    noShow: z.object({ rate: z.number().nullable(), settled: z.int() }),
    cancellation: z.object({ rate: z.number().nullable(), booked: z.int() }),
    durations: z.array(
      z.object({ serviceId: z.uuid(), name: z.string(), band: PartyBand, minutes: z.int(), samples: z.int() }),
    ),
  }),
});
export type Predictions = z.infer<typeof Predictions>;

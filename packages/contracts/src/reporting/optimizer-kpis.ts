import { z } from 'zod';
import { LocalDateString } from '../services/service.ts';
import { Occupancy, Rate } from './reports.ts';

/**
 * Optimizer KPIs (block B21b; OPT-010; TABLE-OPTIMIZATION-ARCHITECTURE § 9;
 * register DR-88 c) and the calibration of the predictions (PRED-005).
 *
 *   GET /orgs/{orgId}/locations/{locationId}/reports/optimizer?from&to   (report.read)
 *
 * Every figure carries what it is taken over; a ratio without data is null.
 * RevPASH is not part of the answer: there is no reliable revenue data (DR-02).
 */

export const RatioFigure = z.object({ value: z.number().nullable(), over: z.int() });
export type RatioFigure = z.infer<typeof RatioFigure>;

export const CalibrationBucket = z.object({
  /** Predicted probability from (inclusive) – to (exclusive; the last bucket includes 1). */
  from: z.number(),
  to: z.number(),
  predictions: z.int(),
  /** Mean predicted probability of the bucket. */
  predicted: z.number().nullable(),
  /** The share that actually happened. */
  actual: z.number().nullable(),
});
export type CalibrationBucket = z.infer<typeof CalibrationBucket>;

export const OptimizerKpis = z.object({
  locationId: z.uuid(),
  from: LocalDateString,
  to: LocalDateString,
  /** Party ÷ seats of the table they had, over seated stays with a table. */
  seatUtilization: z.object({ guests: z.int(), seats: z.int(), rate: z.number().nullable(), stays: z.int() }),
  /** Idle table-hours in gaps too short for a new stay (the B19 plan component), per service with tables. */
  fragmentation: z.object({ hours: z.number(), services: z.int(), perService: z.number().nullable() }),
  /** Measured ÷ planned stay, over stays with both seated and left times. */
  turnEfficiency: z.object({
    measuredMinutes: z.int(),
    plannedMinutes: z.int(),
    ratio: z.number().nullable(),
    stays: z.int(),
  }),
  /** Online availability requests that found no time (counted from block B21b). */
  rejectedDemand: Rate,
  /** Planned seat-hours ÷ available seat-hours (the report's planned occupancy). */
  capacityUtilization: Occupancy,
  /** Mean absolute error, minutes, of the stay predicted before the visit against the measured stay. */
  durationError: z.object({ meanAbsoluteMinutes: z.number().nullable(), stays: z.int() }),
  /** Applied ÷ (applied + ignored) suggested moves. */
  acceptance: Rate,
  /** Staff assignments where staff chose another seat than the engine's first choice. */
  overrides: Rate,
  /** Seats freed by applied suggestions: the seats of the table left minus those of the table taken, when positive. */
  capacityUnlocked: z.object({ seats: z.int(), moves: z.int() }),
  /** No-show predictions made before the arrival, per 10 % bucket, against what happened. */
  noShowCalibration: z.object({ predictions: z.int(), buckets: z.array(CalibrationBucket) }),
  modelVersions: z.array(z.string()),
});
export type OptimizerKpis = z.infer<typeof OptimizerKpis>;

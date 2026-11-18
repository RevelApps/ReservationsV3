import { z } from 'zod';
import { LocalDateString } from '../services/service.ts';
import { DecisionTrigger, OptimizerWeights, PlanMove, PlanSeat, ScoreComponentKey } from './optimizer.ts';

/**
 * Optimizer suggestions, explanations and the decision log (block B20;
 * OPT-005..009; decision B11 advice only; register DR-86;
 * docs/ai/TABLE-OPTIMIZATION-ARCHITECTURE.md § 5–8).
 *
 *   GET  /orgs/{orgId}/locations/{locationId}/assignments/recommendations?date   suggestions per service (table.assign)
 *   POST /orgs/{orgId}/locations/{locationId}/assignments/recommendations/ignore record an ignored suggestion (table.assign)
 *   GET  /orgs/{orgId}/locations/{locationId}/assignments/{id}/explain          why this table (reservation.read)
 *   GET  /orgs/{orgId}/locations/{locationId}/optimizer/decisions?from&to       the decision log (audit.read)
 *
 * A suggestion is applied through POST …/assignments/plan/apply (block B19)
 * with its moves: nothing changes without that staff action. Suggestions are
 * computed on demand from the current plan (DR-86 a); only ignores are stored,
 * and an ignored suggestion stays hidden until its plan changes (DR-86 c).
 */

// ---- the decision log ----

/** One seat the decision considered: chosen, valid but not chosen (with its score), or discarded (with reasons). */
export const DecisionCandidate = z.object({
  seat: PlanSeat,
  seats: z.int(),
  status: z.enum(['chosen', 'feasible', 'discarded']),
  /** The constraint engine's reasons (`occupied`, `too-small`, …); empty unless discarded. */
  reasons: z.array(z.string()),
  /** Valid but worth knowing (`below-minimum`, `excluded`). */
  warnings: z.array(z.string()),
  /** Place in the placement rule's order among the valid seats (1 = the engine's first choice); null when discarded. */
  rank: z.int().nullable(),
  /** The reservation's own score at this seat (seat waste, combination, preference); null when discarded. */
  score: z.number().nullable(),
});
export type DecisionCandidate = z.infer<typeof DecisionCandidate>;

export const DecisionOutcome = z.object({
  /** The table the guest actually had when seated; null until then. */
  actualSeatId: z.uuid().nullable(),
  arrivedAt: z.iso.datetime().nullable(),
  seatedAt: z.iso.datetime().nullable(),
  departedAt: z.iso.datetime().nullable(),
  finalStatus: z.enum(['finished', 'no_show', 'cancelled']).nullable(),
});
export type DecisionOutcome = z.infer<typeof DecisionOutcome>;

export const OptimizerDecision = z.object({
  id: z.uuid(),
  occurredAt: z.iso.datetime(),
  /** `assignment`: a table was assigned; `ignored`: staff ignored a suggestion. */
  kind: z.enum(['assignment', 'ignored']),
  trigger: DecisionTrigger,
  /** Who chose the table: `engine` (online), `staff`, `optimizer` (applied plan or suggestion). Null when ignored. */
  origin: z.enum(['staff', 'engine', 'optimizer', 'import', 'pos']).nullable(),
  reservationId: z.uuid(),
  reservationVersion: z.int(),
  assignmentId: z.uuid().nullable(),
  seat: PlanSeat.nullable(),
  planId: z.uuid().nullable(),
  optimizerVersion: z.string().nullable(),
  mode: z.literal('advice'),
  candidates: z.array(DecisionCandidate),
  /** Reasons that apply to the reservation as a whole (`outside-service`, …) and the ones staff overrode. */
  constraints: z.object({ candidateReasons: z.array(z.string()), overridden: z.array(z.string()) }),
  scores: z.object({ weights: OptimizerWeights.nullable(), chosen: z.number().nullable() }),
  /** The moves staff ignored (kind `ignored`); null otherwise. */
  moves: z.array(z.object({ reservationId: z.uuid(), reservationVersion: z.int(), toSeatId: z.uuid() })).nullable(),
  /** The stay prediction and the ids of the predictions recorded with the reservation (block B21b; DR-89); null and empty before B21b. */
  predictedDurationMinutes: z.int().nullable(),
  predictionIds: z.array(z.uuid()),
  confidence: z.number().nullable(),
  /** Staff chose another seat than the engine's first choice. */
  staffOverride: z.boolean(),
  overrideReason: z.string().nullable(),
  actorType: z.enum(['staff', 'guest', 'system', 'import']),
  outcome: DecisionOutcome,
});
export type OptimizerDecision = z.infer<typeof OptimizerDecision>;

export const DecisionQuery = z.strictObject({
  from: LocalDateString,
  to: LocalDateString,
  reservationId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().min(1).max(200).optional(),
});
export type DecisionQuery = z.infer<typeof DecisionQuery>;

export const DecisionPage = z.object({
  items: z.array(OptimizerDecision),
  /** Pass as `cursor` for the next page; null on the last page. */
  nextCursor: z.string().nullable(),
});
export type DecisionPage = z.infer<typeof DecisionPage>;

// ---- why this table ----

/**
 * GET /assignments/{id}/explain (OPT-008, acceptance 3): the decision behind
 * an assignment as it was recorded; an assignment from before block B20 has
 * no recorded decision, and gets the same analysis computed now
 * (`source: now`).
 */
export const Explanation = z.object({
  assignmentId: z.uuid(),
  reservationId: z.uuid(),
  source: z.enum(['recorded', 'now']),
  decision: OptimizerDecision.nullable(),
  /** For `source: now`: the analysis at this moment (the other seats as they are now). */
  seat: PlanSeat,
  origin: z.enum(['staff', 'engine', 'optimizer', 'import', 'pos']),
  candidates: z.array(DecisionCandidate),
  constraints: z.object({ candidateReasons: z.array(z.string()), overridden: z.array(z.string()) }),
  weights: OptimizerWeights,
});
export type Explanation = z.infer<typeof Explanation>;

// ---- suggestions ----

/** Why a suggestion helps, as a code the screen turns into a sentence (locale files). */
export const RecommendationReason = z.enum([
  'seat-unassigned',
  'less-waste',
  'fewer-combinations',
  'less-fragmentation',
  'keeps-capacity',
  'preference',
]);
export type RecommendationReason = z.infer<typeof RecommendationReason>;

export const Recommendation = z.object({
  /** Stable for the same plan and moves. */
  id: z.string(),
  planId: z.uuid(),
  optimizerVersion: z.string(),
  date: LocalDateString,
  serviceId: z.uuid(),
  /** One move, or moves that only work together (a swap, a chain). */
  moves: z.array(PlanMove).min(1),
  reason: RecommendationReason,
  /** The score gain of applying these moves alone, with each component's share. */
  effect: z.object({
    total: z.number(),
    components: z.array(z.object({ key: ScoreComponentKey, delta: z.number() })),
  }),
});
export type Recommendation = z.infer<typeof Recommendation>;

export const RecommendationTriggerInfo = z.object({
  kind: DecisionTrigger,
  /** When it happened; null for a late arrival (still not here). */
  at: z.iso.datetime().nullable(),
  reservationId: z.uuid().nullable(),
});

export const ServiceRecommendations = z.object({
  serviceId: z.uuid(),
  name: z.string(),
  planId: z.uuid().nullable(),
  cutoffPassed: z.boolean(),
  /** The last event in this service that the suggestions answer; null when nothing happened yet. */
  trigger: RecommendationTriggerInfo.nullable(),
  recommendations: z.array(Recommendation),
  /** Suggestions hidden because staff ignored them in this situation. */
  ignored: z.int(),
  /** What the locked tables cost this service's plan (acceptance 2); null without locks or plan. */
  lockCost: z.number().nullable(),
  /** The optimizer gave no answer within its time budget; assign by hand. */
  unavailable: z.boolean(),
});

export const RecommendationList = z.object({
  date: LocalDateString,
  services: z.array(ServiceRecommendations),
});
export type RecommendationList = z.infer<typeof RecommendationList>;

export const RecommendationQuery = z.strictObject({ date: LocalDateString });
export type RecommendationQuery = z.infer<typeof RecommendationQuery>;

export const IgnoreRecommendationRequest = z.strictObject({
  planId: z.uuid(),
  optimizerVersion: z.string().min(1).max(40),
  date: LocalDateString,
  serviceId: z.uuid(),
  trigger: DecisionTrigger,
  moves: z
    .array(z.strictObject({ reservationId: z.uuid(), reservationVersion: z.int().min(1), toSeatId: z.uuid() }))
    .min(1)
    .max(50),
});
export type IgnoreRecommendationRequest = z.infer<typeof IgnoreRecommendationRequest>;

export const IgnoreRecommendationResult = z.object({ ignored: z.int() });
export type IgnoreRecommendationResult = z.infer<typeof IgnoreRecommendationResult>;

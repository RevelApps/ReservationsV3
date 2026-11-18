import { z } from 'zod';
import { Reservation } from '../reservations/reservation.ts';
import { LocalDateString } from '../services/service.ts';

/**
 * The table optimizer (block B19; OPT-002, OPT-003, OPT-004, OPT-011;
 * decision B11 advice only; ADR 0005; register DR-85;
 * docs/ai/TABLE-OPTIMIZATION-ARCHITECTURE.md § 2, § 4).
 *
 *   GET/PUT /orgs/{orgId}/optimizer/config                          HQ defaults (optimizer.configure)
 *   GET/PUT /orgs/{orgId}/locations/{locationId}/optimizer/config   effective values with their source
 *   POST    /orgs/{orgId}/locations/{locationId}/assignments/plan        a plan for one service (table.assign; read only)
 *   POST    /orgs/{orgId}/locations/{locationId}/assignments/plan/apply  apply the moves staff accept (table.assign)
 *
 * The optimizer only advises: nothing changes until a staff member applies a
 * plan, and applying re-validates every move in one transaction — one
 * deviation and nothing moves (409 STALE_PLAN). Only provisional assignments
 * and reservations without a table are planned (DR-85 c).
 */

/** The score components (§ 2). Block B19 computes the first six; the others stay at weight 0 until block B21. */
export const ScoreComponentKey = z.enum([
  'seatWaste',
  'combinationCost',
  'moveCount',
  'fragmentation',
  'futureValue',
  'guestPreference',
  'seatUtilization',
  'turnEfficiency',
  'walkInBuffer',
  'serviceLoad',
]);
export type ScoreComponentKey = z.infer<typeof ScoreComponentKey>;

/** Computed in block B19 (DR-85 a). A weight above 0 for any other component is refused (422 component_unavailable). */
export const AVAILABLE_COMPONENTS: readonly ScoreComponentKey[] = [
  'seatWaste',
  'combinationCost',
  'moveCount',
  'fragmentation',
  'futureValue',
  'guestPreference',
];

/** Whether more of a component makes the plan better (`maximise`) or worse (`minimise`). */
export const COMPONENT_DIRECTION: Readonly<Record<ScoreComponentKey, 'minimise' | 'maximise'>> = {
  seatWaste: 'minimise',
  combinationCost: 'minimise',
  moveCount: 'minimise',
  fragmentation: 'minimise',
  futureValue: 'maximise',
  guestPreference: 'maximise',
  seatUtilization: 'maximise',
  turnEfficiency: 'maximise',
  walkInBuffer: 'maximise',
  serviceLoad: 'minimise',
};

/** The built-in defaults, product owner 2026-11-18 (DR-85 a, b). */
export const DEFAULT_WEIGHTS: Readonly<Record<ScoreComponentKey, number>> = {
  seatWaste: 1,
  combinationCost: 0.8,
  moveCount: 1,
  fragmentation: 0.5,
  futureValue: 0.6,
  guestPreference: 0.7,
  seatUtilization: 0,
  turnEfficiency: 0,
  walkInBuffer: 0,
  serviceLoad: 0,
};
export const DEFAULT_CUTOFF_MINUTES = 120;

const Weight = z.number().min(0).max(10).multipleOf(0.01);
/** One weight per component, every component named. */
export const OptimizerWeights = z.strictObject(
  Object.fromEntries(ScoreComponentKey.options.map((key) => [key, Weight])) as Record<ScoreComponentKey, typeof Weight>,
);
export type OptimizerWeights = z.infer<typeof OptimizerWeights>;

const CutoffMinutes = z.int().min(0).max(1440);
const Version = z.int().min(0);

export const ScoreComponentInfo = z.object({
  key: ScoreComponentKey,
  direction: z.enum(['minimise', 'maximise']),
  /** Computed now; the others wait for block B21 and must stay at weight 0. */
  available: z.boolean(),
});

/** The organisation's defaults (HQ); version 0 while the built-in defaults apply. */
export const OrganisationOptimizerConfig = z.object({
  organisationId: z.uuid(),
  weights: OptimizerWeights,
  cutoffMinutes: CutoffMinutes,
  /** The only mode in V1 (decision B11). */
  mode: z.literal('advice'),
  components: z.array(ScoreComponentInfo),
  version: Version,
});
export type OrganisationOptimizerConfig = z.infer<typeof OrganisationOptimizerConfig>;

export const UpdateOrganisationOptimizerConfigRequest = z.strictObject({
  weights: OptimizerWeights,
  cutoffMinutes: CutoffMinutes,
  version: Version,
});
export type UpdateOrganisationOptimizerConfigRequest = z.infer<typeof UpdateOrganisationOptimizerConfigRequest>;

const inherited = <T extends z.ZodType>(value: T) =>
  z.object({ value, source: z.enum(['organisation', 'location']), organisation: value });

/** A location's effective configuration: each value, where it comes from, and HQ's value. */
export const LocationOptimizerConfig = z.object({
  locationId: z.uuid(),
  weights: inherited(OptimizerWeights),
  cutoffMinutes: inherited(CutoffMinutes),
  mode: z.literal('advice'),
  components: z.array(ScoreComponentInfo),
  /** 0 while the location has no overrides. */
  version: Version,
});
export type LocationOptimizerConfig = z.infer<typeof LocationOptimizerConfig>;

/** An override is a value; null = from HQ (removes the override). Weights are overridden as one set. */
export const UpdateLocationOptimizerConfigRequest = z.strictObject({
  overrides: z.strictObject({ weights: OptimizerWeights.nullable(), cutoffMinutes: CutoffMinutes.nullable() }),
  version: Version,
});
export type UpdateLocationOptimizerConfigRequest = z.infer<typeof UpdateLocationOptimizerConfigRequest>;

// ---- plans ----

/** POST /assignments/plan — one service of one business date. */
export const PlanRequest = z.strictObject({ date: LocalDateString, serviceId: z.uuid() });
export type PlanRequest = z.infer<typeof PlanRequest>;

export const ScoreComponent = z.object({
  key: ScoreComponentKey,
  direction: z.enum(['minimise', 'maximise']),
  /** The measured amount, in the component's own unit (see API-CONTRACT § Optimization). */
  value: z.number(),
  weight: z.number(),
  /** weight × value, negative for a component to minimise: the total is their sum (higher is better). */
  contribution: z.number(),
});
export const PlanScore = z.object({ total: z.number(), components: z.array(ScoreComponent) });
export type PlanScore = z.infer<typeof PlanScore>;

export const PlanSeat = z.object({ type: z.enum(['table', 'combination']), id: z.uuid(), label: z.string() });

/** One proposed change: a provisional reservation to another seat, or a reservation without a table to a seat. */
export const PlanMove = z.object({
  reservationId: z.uuid(),
  /** As read for the plan; applying refuses the move when it changed (STALE_PLAN). */
  reservationVersion: z.int(),
  /** The active assignment that moves; null for a reservation without a table. */
  assignmentId: z.uuid().nullable(),
  from: PlanSeat.nullable(),
  to: PlanSeat,
  partySize: z.int(),
});
export type PlanMove = z.infer<typeof PlanMove>;

/** A reservation the plan leaves where it is, and why it may not move. */
export const PlanFixed = z.object({
  reservationId: z.uuid(),
  seatId: z.uuid(),
  why: z.enum(['locked', 'final', 'cutoff']),
  /**
   * Block B20 (acceptance 2): for a locked assignment, the seat the plan would
   * give it without the lock; null when it would stay or that is not known.
   */
  wouldMoveTo: PlanSeat.nullable(),
});

export const Plan = z.object({
  /** Derived from the input and the optimizer version: the same input gives the same id and the same plan. */
  planId: z.uuid(),
  optimizerVersion: z.string(),
  date: LocalDateString,
  serviceId: z.uuid(),
  /** Service start minus the cutoff; once passed, provisional tables stay where they are. */
  cutoffAt: z.iso.datetime(),
  cutoffPassed: z.boolean(),
  weights: OptimizerWeights,
  /** The plan's score, the current tables' score and the first-fitting-table baseline's (OPT-003). */
  score: PlanScore,
  current: PlanScore,
  firstFit: PlanScore,
  moves: z.array(PlanMove),
  /** Planned reservations that keep their table. */
  unchanged: z.int(),
  fixed: z.array(PlanFixed),
  /** Reservations without a table for which no valid seat exists, with the constraint engine's reasons. */
  unseated: z.array(z.object({ reservationId: z.uuid(), reasons: z.array(z.string()) })),
  /**
   * Block B20 (acceptance 2): what the locks cost this plan — the score of the
   * plan without the locks minus this plan's (0 or more). Null without locks,
   * or when the time budget left no room to compute it.
   */
  lockCost: z.number().nullable(),
});
export type Plan = z.infer<typeof Plan>;

/**
 * Why a table decision was made (block B20; DATA-MODEL OptimizerDecision
 * `trigger`): the event the staff action or the suggestion answered.
 */
export const DecisionTrigger = z.enum(['booking', 'cancel', 'late', 'no_show', 'walk_in', 'block', 'manual', 'replan']);
export type DecisionTrigger = z.infer<typeof DecisionTrigger>;

/** POST /assignments/plan/apply — the moves staff accept, as the plan gave them. */
export const ApplyPlanRequest = z.strictObject({
  planId: z.uuid(),
  optimizerVersion: z.string().min(1).max(40),
  date: LocalDateString,
  serviceId: z.uuid(),
  moves: z
    .array(
      z.strictObject({
        reservationId: z.uuid(),
        reservationVersion: z.int().min(1),
        assignmentId: z.uuid().nullable(),
        toSeatId: z.uuid(),
      }),
    )
    .min(1)
    .max(500),
  /** Block B20: the event an accepted suggestion answered (decision log); a whole plan is `replan`. */
  trigger: DecisionTrigger.optional(),
});
export type ApplyPlanRequest = z.infer<typeof ApplyPlanRequest>;

export const ApplyPlanResult = z.object({
  planId: z.uuid(),
  applied: z.int(),
  /** The moved reservations, after the change. */
  reservations: z.array(Reservation),
});
export type ApplyPlanResult = z.infer<typeof ApplyPlanResult>;

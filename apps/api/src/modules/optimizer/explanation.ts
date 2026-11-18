import type { DecisionCandidate, OptimizerWeights, TableAttribute } from '@guestit/contracts';
import { type Candidate, feasibleSet, type World } from '../constraints/constraint-engine';
import { rankSeats } from '../capacity/capacity.service';

/**
 * Why a table (block B20; OPT-008; acceptance 3): every seat of the location
 * as the decision saw it — the chosen one, the valid ones in the placement
 * rule's order with the reservation's own score, and the discarded ones with
 * the constraint engine's reasons. Pure: the same world gives the same
 * analysis, at the moment of the decision (recorded in the decision log) or
 * now (an assignment from before block B20).
 *
 * The reservation's own score uses the per-reservation components of the
 * block B19 score (seat waste, combination, preference) with the location's
 * weights; the components that depend on the whole plan (fragmentation,
 * future value, moves) belong to a plan, not to one seat.
 */

export interface DecisionAnalysis {
  candidates: DecisionCandidate[];
  constraints: { candidateReasons: string[]; overridden: string[] };
  /** The chosen seat's own score; null when it was not valid (an override). */
  chosenScore: number | null;
  /** The engine's first choice (null when no seat was valid). */
  firstChoice: string | null;
}

export function analyse(
  world: World,
  candidate: Candidate,
  chosenSeatId: string,
  wanted: readonly TableAttribute[],
  weights: OptimizerWeights,
): DecisionAnalysis {
  const set = feasibleSet(world, candidate);
  const tables = new Map(world.tables.map((table) => [table.id, table]));
  const hours = candidate.durationMinutes / 60;
  const scoreOf = (seat: { seats: number; tableIds: readonly string[] }) => {
    const preference = wanted.filter((attribute) =>
      seat.tableIds.every((id) => tables.get(id)?.attributes.includes(attribute) ?? false),
    ).length;
    const value =
      -weights.seatWaste * Math.max(0, seat.seats - candidate.partySize) * hours -
      weights.combinationCost * Math.max(0, seat.tableIds.length - 1) +
      weights.guestPreference * preference;
    return Math.round(value * 10_000) / 10_000 || 0;
  };
  const ranked = rankSeats(set.feasible, candidate.partySize);
  const ref = (seat: { kind: 'table' | 'combination'; seatId: string; name: string }) => ({
    type: seat.kind,
    id: seat.seatId,
    label: seat.name,
  });
  const valid: DecisionCandidate[] = ranked.map((seat, index) => ({
    seat: ref(seat),
    seats: seat.seats,
    status: seat.seatId === chosenSeatId ? 'chosen' : 'feasible',
    reasons: [],
    warnings: [...seat.warnings],
    rank: index + 1,
    score: scoreOf(seat),
  }));
  const discarded: DecisionCandidate[] = set.discarded.map((seat) => ({
    seat: ref(seat),
    seats: seat.seats,
    status: seat.seatId === chosenSeatId ? 'chosen' : 'discarded',
    reasons: seat.reasons.length > 0 ? [...seat.reasons] : [...set.candidateReasons],
    warnings: [],
    rank: null,
    score: null,
  }));
  const chosen = [...valid, ...discarded].filter((entry) => entry.status === 'chosen');
  const others = [...valid, ...discarded].filter((entry) => entry.status !== 'chosen');
  return {
    candidates: [...chosen, ...others],
    constraints: { candidateReasons: [...set.candidateReasons], overridden: [...set.overridden] },
    chosenScore: chosen[0]?.score ?? null,
    firstChoice: ranked.find((seat) => seat.proposable)?.seatId ?? ranked[0]?.seatId ?? null,
  };
}

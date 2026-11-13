/**
 * The two axes of a reservation (RES-004..006; PRODUCT-DECISIONS §11;
 * decision B3; register DR-62) as pure rules. Booking status:
 *
 *   request ──confirm──▶ confirmed ──cancel──▶ cancelled ──restore──▶ confirmed
 *   request ──cancel───▶ cancelled             confirmed ──no_show──▶ no_show ──restore──▶ confirmed
 *
 * A command whose target is already the status is a no-op (cancelling twice
 * writes one audit record). Visit status (expected, arrived, seated, done)
 * moves freely, but only while the booking is confirmed; cancelling or a
 * no-show needs the visit still expected. Capacity, permissions and the
 * table are checked by the reservations service, not here.
 */

export const BOOKING_STATUSES = ['confirmed', 'request', 'cancelled', 'no_show'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const VISIT_STATUSES = ['expected', 'arrived', 'seated', 'done'] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

export type BookingCommand = 'confirm' | 'cancel' | 'no_show' | 'restore';

const TARGET: Record<BookingCommand, BookingStatus> = {
  confirm: 'confirmed',
  cancel: 'cancelled',
  no_show: 'no_show',
  restore: 'confirmed',
};

const FROM: Record<BookingCommand, readonly BookingStatus[]> = {
  confirm: ['request'],
  cancel: ['confirmed', 'request'],
  no_show: ['confirmed'],
  restore: ['cancelled', 'no_show'],
};

/** Statuses that hold capacity (decision B14): cancelled and no-show never count. */
export const LIVE: readonly BookingStatus[] = ['confirmed', 'request'];

export type Verdict = { kind: 'apply'; to: BookingStatus } | { kind: 'noop' } | { kind: 'invalid'; code: string };

export function bookingTransition(from: BookingStatus, visit: VisitStatus, command: BookingCommand): Verdict {
  const to = TARGET[command];
  if (from === to) return { kind: 'noop' };
  if (!FROM[command].includes(from)) return { kind: 'invalid', code: `${from}->${to}` };
  if ((command === 'cancel' || command === 'no_show') && visit !== 'expected') {
    return { kind: 'invalid', code: 'visit-in-progress' };
  }
  return { kind: 'apply', to };
}

export type VisitVerdict = { kind: 'apply' } | { kind: 'noop' } | { kind: 'invalid'; code: string };

export function visitTransition(booking: BookingStatus, from: VisitStatus, to: VisitStatus): VisitVerdict {
  if (booking !== 'confirmed') return { kind: 'invalid', code: `visit-needs-confirmed` };
  if (from === to) return { kind: 'noop' };
  return { kind: 'apply' };
}

/** The moments a visit status records (prototype `setVisit`): earlier moments are kept, later ones cleared. */
export function visitMoments(
  to: VisitStatus,
  current: { arrivedAt: Date | null; seatedAt: Date | null },
  now: Date,
): { arrivedAt: Date | null; seatedAt: Date | null; leftAt: Date | null } {
  switch (to) {
    case 'expected':
      return { arrivedAt: null, seatedAt: null, leftAt: null };
    case 'arrived':
      return { arrivedAt: current.arrivedAt ?? now, seatedAt: null, leftAt: null };
    case 'seated':
      return { arrivedAt: current.arrivedAt ?? now, seatedAt: current.seatedAt ?? now, leftAt: null };
    case 'done':
      return { arrivedAt: current.arrivedAt ?? now, seatedAt: current.seatedAt ?? now, leftAt: now };
  }
}

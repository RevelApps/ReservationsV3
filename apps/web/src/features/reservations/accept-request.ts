import type { ConfirmRequestRequest, Reservation } from '@guestit/contracts';
import { ApiError } from '../../lib/api/client';
import { api, type Scope } from '../../lib/api/endpoints';

type Seat = NonNullable<ConfirmRequestRequest['seat']>;

/** DR-210: the server found no table for this party by itself; staff then get the list of every table. */
export const nothingFits = (error: unknown) =>
  error instanceof ApiError &&
  error.details.some((d) => d.code === 'no-fitting-seat' || d.code === 'no-table' || d.code === 'occupied');

/**
 * Accepts a request, on the table staff chose or the one the server finds in the request's zone. An online
 * large party arrives in the location's first zone, whether it fits there or not (RES-014): when that zone
 * has no table for the party, the best free table of the whole location is taken, as "choose a table" offers it.
 */
export async function acceptRequest(
  scope: Scope,
  request: Pick<Reservation, 'id' | 'version' | 'seatId'>,
  options: { seat?: Seat | null; override?: ConfirmRequestRequest['override']; mayAssign: boolean },
) {
  const confirm = (seat?: Seat | null) =>
    api.confirmRequest(scope, request.id, {
      version: request.version,
      ...(seat ? { seat } : {}),
      ...(options.override ? { override: options.override } : {}),
    });
  try {
    return await confirm(options.seat);
  } catch (error) {
    const elsewhere = error instanceof ApiError && error.details.some((d) => d.code === 'no-fitting-seat');
    if (!elsewhere || options.seat || request.seatId || !options.mayAssign) throw error;
    // Without a free table the first refusal stands: it says what is wrong.
    const best = await api.feasible(scope, request.id).then(
      (found) => found.items.find((seat) => seat.best),
      () => undefined,
    );
    if (!best) throw error;
    return confirm({ type: best.type, id: best.id });
  }
}

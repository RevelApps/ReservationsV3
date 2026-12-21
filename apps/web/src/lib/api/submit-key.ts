import { useCallback, useRef } from 'react';
import { ApiError, NetworkError, newIdempotencyKey } from './client';

/**
 * Whether a failed submit keeps its key: a lost connection (the change may have
 * arrived) and 403 CAPTCHA_REQUIRED (DR-77, review round 3: the challenge's
 * answer repeats the same change, so a change whose answer got lost is replayed,
 * never made twice). Any other answer is definite and renews it.
 */
export function keepsSubmitKey(error: unknown): boolean {
  return error instanceof NetworkError || (error instanceof ApiError && error.code === 'CAPTCHA_REQUIRED');
}

/**
 * The Idempotency-Key of one submit (block B17; BUILD-PLAN: "one
 * Idempotency-Key per submit makes a double click harmless"). The key stays
 * the same until the server gave a definite answer — a double click or a
 * retry after a lost connection repeats the same change — and is renewed
 * after it, so a corrected form is a new change.
 */
export function useSubmitKey() {
  const key = useRef(newIdempotencyKey());
  const inFlight = useRef(false);
  const current = useCallback(() => key.current, []);
  const renew = useCallback(() => {
    key.current = newIdempotencyKey();
  }, []);
  /**
   * Runs one submit at a time: a second click while the first is on its way
   * does nothing, even before the screen has re-rendered the disabled button.
   */
  const once = useCallback((run: () => Promise<unknown>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    void run()
      .catch(() => undefined) // the mutation's onError shows the problem
      .finally(() => {
        inFlight.current = false;
      });
  }, []);
  return { current, renew, once };
}

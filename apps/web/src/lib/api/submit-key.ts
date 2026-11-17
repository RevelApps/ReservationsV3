import { useCallback, useRef } from 'react';
import { newIdempotencyKey } from './client';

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

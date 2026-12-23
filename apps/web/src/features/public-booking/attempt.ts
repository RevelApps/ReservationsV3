import {
  ATTEMPT_DEVICE_HEADER,
  ATTEMPT_HEADER,
  ATTEMPT_QUERY_HEADER,
  type AttemptClientKind,
  type AttemptDevice,
  type AttemptEventRequest,
} from '@guestit/contracts';
import { useEffect, useMemo } from 'react';
import { randomId } from '../../lib/api/client';
import { publicApi } from './api';

/**
 * FEAT-039 (DR-199): the steps of one widget attempt, for the booking analysis. Only when the location measures
 * (`measureAttempts`) and never in the editor's preview.
 *
 * - The attempt is a random id, kept in this tab's session storage, so a reload, going back or returning from
 *   a payment keeps it. After 30 minutes without a step, or after a booking, the next step starts a new one.
 * - No names, contact details, free text or fingerprints: the device is a category from the screen width.
 * - Every call is fire-and-forget: a failure is swallowed, so measuring never stops the guest.
 */

const QUIET_MS = 30 * 60_000;
const storageKey = (slug: string) => `guestit.attempt.${slug}`;

export interface AttemptTracker {
  /** Reports a step; `once` steps are sent at most once per attempt. */
  track(kind: AttemptClientKind, extra?: Partial<AttemptEventRequest>, once?: boolean): void;
  /** A new search: a fresh query id, the guest's wish (unknown here: the widget asks for none) and the headers. */
  search(date: string, partySize: number): Record<string, string>;
  /** The headers for the booking request. */
  headers(): Record<string, string>;
  /** After a booking: the next step starts a new attempt. */
  finish(): void;
  /** The guest's first action: true only the first time. Before it nothing is sent. */
  start(): boolean;
  /** What to do at that first action (the latest one set counts). */
  onStart(run: () => void): void;
}

const OFF: AttemptTracker = {
  track: () => {},
  search: () => ({}),
  headers: () => ({}),
  finish: () => {},
  start: () => false,
  onStart: () => {},
};

function deviceOf(): AttemptDevice {
  try {
    const width = window.screen?.width ?? 0;
    if (!width) return 'unknown';
    if (width < 768) return 'mobile';
    if (width < 1080) return 'tablet';
    return 'desktop';
  } catch {
    return 'unknown';
  }
}

function surfaceOf(): 'embed' | 'page' {
  try {
    return window.self === window.top ? 'page' : 'embed';
  } catch {
    return 'embed';
  }
}

interface Stored {
  id: string;
  lastAt: number;
  sent: string[];
}

type BaseTracker = Omit<AttemptTracker, 'start' | 'onStart'> & {
  /** An attempt the guest already started in this tab, less than 30 minutes ago (a reload, a return). */
  live(): boolean;
};

function makeTracker(slug: string): BaseTracker {
  let memory: Stored | null = null;
  const read = (): Stored | null => {
    try {
      const raw = window.sessionStorage.getItem(storageKey(slug));
      return raw ? (JSON.parse(raw) as Stored) : memory;
    } catch {
      return memory;
    }
  };
  const write = (value: Stored | null) => {
    memory = value;
    try {
      if (value) window.sessionStorage.setItem(storageKey(slug), JSON.stringify(value));
      else window.sessionStorage.removeItem(storageKey(slug));
    } catch {
      // Storage blocked (a third-party frame): the attempt lives in memory for this page.
    }
  };
  const current = (): Stored => {
    const now = Date.now();
    const stored = read();
    const live = stored && typeof stored.id === 'string' && now - stored.lastAt < QUIET_MS ? stored : null;
    const next = live ? { ...live, lastAt: now } : { id: randomId(), lastAt: now, sent: [] };
    write(next);
    return next;
  };
  let queryId: string | null = null;
  const device = deviceOf();
  const surface = surfaceOf();
  const send = (attempt: Stored, kind: AttemptClientKind, extra: Partial<AttemptEventRequest>) => {
    const eventId = randomId();
    const body: AttemptEventRequest = { eventId, attemptId: attempt.id, queryId, kind, device, surface, ...extra };
    publicApi.attemptEvent(slug, body, eventId).catch(() => {});
  };
  return {
    live() {
      try {
        const stored = read();
        return Boolean(
          stored &&
          typeof stored.id === 'string' &&
          Date.now() - stored.lastAt < QUIET_MS &&
          stored.sent.includes('widget_opened'),
        );
      } catch {
        return false;
      }
    },
    track(kind, extra = {}, once = false) {
      try {
        const attempt = current();
        if (once) {
          if (attempt.sent.includes(kind)) return;
          write({ ...attempt, sent: [...attempt.sent, kind] });
        }
        send(attempt, kind, extra);
      } catch {
        // Never in the guest's way.
      }
    },
    search(date, partySize): Record<string, string> {
      try {
        queryId = randomId();
        const attempt = current();
        send(attempt, 'preference_selected', { date, partySize, preference: 'unknown', desiredTime: null });
        return { [ATTEMPT_HEADER]: attempt.id, [ATTEMPT_QUERY_HEADER]: queryId, [ATTEMPT_DEVICE_HEADER]: device };
      } catch {
        return {};
      }
    },
    headers(): Record<string, string> {
      try {
        const attempt = current();
        return {
          [ATTEMPT_HEADER]: attempt.id,
          ...(queryId ? { [ATTEMPT_QUERY_HEADER]: queryId } : {}),
          [ATTEMPT_DEVICE_HEADER]: device,
        };
      } catch {
        return {};
      }
    },
    finish() {
      queryId = null;
      write(null);
    },
  };
}

/** Nothing is sent, and no search carries the attempt, before the guest's first action. */
function gated(tracker: BaseTracker): AttemptTracker {
  let started = tracker.live();
  let run: (() => void) | null = null;
  return {
    track: (kind, extra, once) => {
      if (started) tracker.track(kind, extra, once);
    },
    search: (date, partySize) => (started ? tracker.search(date, partySize) : {}),
    headers: () => (started ? tracker.headers() : {}),
    finish: () => tracker.finish(),
    start: () => {
      if (started) return false;
      started = true;
      tracker.track('widget_opened', {}, true);
      try {
        run?.();
      } catch {
        // Never in the guest's way.
      }
      return true;
    },
    onStart: (next) => {
      run = next;
    },
  };
}

/**
 * The tracker for this widget. An attempt starts with the guest's first action in the widget (a click, a tap, a
 * key that activates, typing): showing the widget, or opening it from the restaurant's floating button, is not an
 * attempt. What the page does at that moment is set with `onStart`.
 */
export function useAttempt(slug: string, on: boolean): AttemptTracker {
  const tracker = useMemo(() => (on ? gated(makeTracker(slug)) : OFF), [slug, on]);
  useEffect(() => {
    if (!on) return;
    const start = () => {
      tracker.start();
    };
    const events = ['click', 'input', 'change'] as const;
    for (const name of events) document.addEventListener(name, start, true);
    return () => {
      for (const name of events) document.removeEventListener(name, start, true);
    };
  }, [on, tracker]);
  return tracker;
}

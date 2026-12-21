import {
  ATTEMPT_DEVICE_HEADER,
  ATTEMPT_HEADER,
  ATTEMPT_QUERY_HEADER,
  type AttemptClientKind,
  type AttemptDevice,
  type AttemptEventRequest,
} from '@guestit/contracts';
import { useEffect, useMemo, useRef } from 'react';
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
}

const OFF: AttemptTracker = { track: () => {}, search: () => ({}), headers: () => ({}), finish: () => {} };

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

function makeTracker(slug: string): AttemptTracker {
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

/**
 * The tracker for this widget. `widget_opened` is sent once the widget is actually on screen: a frame loaded
 * out of view, or in a hidden tab, does not count until the guest can see it.
 */
export function useAttempt(slug: string, on: boolean): AttemptTracker {
  const tracker = useMemo(() => (on ? makeTracker(slug) : OFF), [slug, on]);
  const opened = useRef(false);
  useEffect(() => {
    if (!on || opened.current) return;
    const open = () => {
      if (opened.current || document.visibilityState !== 'visible') return;
      opened.current = true;
      tracker.track('widget_opened', {}, true);
    };
    // Without IntersectionObserver the page counts as on screen once the tab is visible.
    let onScreen = typeof IntersectionObserver !== 'function';
    let observer: IntersectionObserver | null = null;
    if (!onScreen) {
      observer = new IntersectionObserver((entries) => {
        onScreen = entries.some((entry) => entry.isIntersecting);
        if (onScreen) open();
      });
      observer.observe(document.body);
    } else {
      open();
    }
    const onVisible = () => {
      if (onScreen) open();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [on, tracker]);
  return tracker;
}

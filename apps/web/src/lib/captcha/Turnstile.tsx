import { useEffect, useRef, useState } from 'react';

/**
 * Cloudflare Turnstile in the browser (register DR-67 a, DR-77 a). The script
 * is loaded only when a challenge is shown — after the server answered 403
 * CAPTCHA_REQUIRED — never for an ordinary visit. The Content-Security-Policy
 * allows exactly this origin as script and frame source
 * (apps/web/security-headers.conf and its siblings).
 */
export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';
export const TURNSTILE_SCRIPT_URL = `${TURNSTILE_ORIGIN}/turnstile/v0/api.js?render=explicit`;

interface TurnstileRenderOptions {
  sitekey: string;
  language?: string;
  callback: (token: string) => void;
  'error-callback': () => void;
  'expired-callback': () => void;
}

export interface TurnstileApi {
  render(container: HTMLElement, options: TurnstileRenderOptions): string | undefined;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;

/** Adds Cloudflare's script once (explicit rendering) and resolves with its API. */
export function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  const script = document.createElement('script');
  script.src = TURNSTILE_SCRIPT_URL;
  script.async = true;
  loading = new Promise<TurnstileApi>((resolve, reject) => {
    script.addEventListener('load', () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile: no API after load')),
    );
    script.addEventListener('error', () => reject(new Error('turnstile: script failed to load')));
  }).catch((error: unknown) => {
    // A later challenge may try again.
    loading = null;
    script.remove();
    throw error;
  });
  document.head.appendChild(script);
  return loading;
}

/**
 * DR-77: a challenge whose answer the server refused again is shown once
 * more on its own; after that automatic retry the person starts each new
 * widget with a click, so a widget that solves itself can never loop the
 * page into the rate limit.
 */
export const CAPTCHA_AUTO_RETRIES = 1;

/** How many answers in a row the server refused: an answered request adds one, a fresh request starts at 0. */
export const refusedAnswers = (previous: number, refusedWithAnswer: boolean) => (refusedWithAnswer ? previous + 1 : 0);

/** Whether the next challenge waits for the person (more refused answers than automatic retries). */
export const challengeWaits = (refused: number) => refused > CAPTCHA_AUTO_RETRIES;

interface Props {
  siteKey: string;
  /** The page's language (nl, en, de, fr), for the widget's own text. */
  language?: string;
  /** The widget's token; the page repeats the refused request with it (header X-Captcha-Token). */
  onSolved: (token: string) => void;
  /** Shown when the widget cannot load or reports an error. */
  failedText: string;
  /**
   * The widget waits for a click before it loads (challengeWaits): `text`
   * says the last answer was not accepted, `retry` labels the button.
   */
  waiting?: { text: string; retry: string; className?: string };
}

/**
 * The Turnstile widget. Each mount renders a fresh widget, so a refused token
 * (tokens verify once) is never sent again: a new challenge mounts a new one.
 */
export function TurnstileWidget({ siteKey, language, onSolved, failedText, waiting }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const solved = useRef(onSolved);
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(waiting !== undefined);

  useEffect(() => {
    solved.current = onSolved;
  }, [onSolved]);

  useEffect(() => {
    if (paused) return;
    let gone = false;
    let widgetId: string | undefined;
    loadTurnstile().then(
      (turnstile) => {
        if (gone || !box.current) return;
        try {
          widgetId = turnstile.render(box.current, {
            sitekey: siteKey,
            ...(language ? { language } : {}),
            callback: (token) => {
              if (!gone) solved.current(token);
            },
            'error-callback': () => {
              if (!gone) setFailed(true);
            },
            'expired-callback': () => undefined,
          });
        } catch {
          // Cloudflare's script throws on a bad site key or option: the same fallback as a load error.
          if (!gone) setFailed(true);
        }
      },
      () => {
        if (!gone) setFailed(true);
      },
    );
    return () => {
      gone = true;
      if (widgetId !== undefined) window.turnstile?.remove(widgetId);
    };
  }, [siteKey, language, paused]);

  if (paused && waiting) {
    return (
      <>
        <p role="status">{waiting.text}</p>
        <button type="button" className={waiting.className} onClick={() => setPaused(false)}>
          {waiting.retry}
        </button>
      </>
    );
  }

  return (
    <>
      <div ref={box} className="captcha-turnstile" data-testid="turnstile-widget" />
      {failed ? <p role="alert">{failedText}</p> : null}
    </>
  );
}

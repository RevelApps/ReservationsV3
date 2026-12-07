import { useSyncExternalStore } from 'react';

/**
 * The layout of the staff workspace (FEAT-018; register DR-143).
 *
 * `desktop` is the default on every screen wider than a phone: a tablet shows
 * what a laptop shows. `touch` is the "adapted tablet view" a user switches on
 * per device in the user menu: larger controls and the overlay page menu of
 * DR-122 to DR-127. The choice lives in this browser only, like the language
 * before sign-in (browser memory, never a secret).
 *
 * Two attributes on <html> carry it to the style sheets:
 * - `data-layout`: `desktop` | `touch`, the choice;
 * - `data-nav`: `overlay` when the page menu lies over the screen instead of
 *   beside it: from 561 to 760 px always (the desktop layout does not fit
 *   there), and up to 1279 px in the adapted view. At 560 px and below the
 *   phone layout applies whatever the choice.
 * The layout is a decision in the app, never a forced viewport width (item 3).
 */
export type LayoutMode = 'desktop' | 'touch';

const KEY = 'guestit.layoutMode';
const NARROW = '(max-width: 760px)';
/**
 * FEAT-017: the phone version — at most 560 px wide, or a phone held sideways
 * (a touch screen at most 500 px high in landscape), so turning the phone keeps
 * the phone layout and its state while the upright message shows (AC-6).
 */
const PHONE = '(max-width: 560px), (orientation: landscape) and (max-height: 500px) and (pointer: coarse)';
const STANDALONE = '(display-mode: standalone)';
const TABLET = '(min-width: 561px) and (max-width: 1279px)';

function stored(): LayoutMode {
  try {
    return window.localStorage.getItem(KEY) === 'touch' ? 'touch' : 'desktop';
  } catch {
    return 'desktop';
  }
}

const matches = (query: string) => (typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false);

let mode: LayoutMode = typeof window === 'undefined' ? 'desktop' : stored();
const listeners = new Set<() => void>();

/** Whether the page menu is an overlay that starts closed and closes after a choice. */
export function overlayNavigation(): boolean {
  return matches(NARROW) || (mode === 'touch' && matches(TABLET));
}

/** FEAT-017: the phone version applies (see PHONE). */
export function phoneLayout(): boolean {
  return matches(PHONE);
}

/** FEAT-017 item 5: running installed from the home screen (iOS Safari also reports navigator.standalone). */
export function standalone(): boolean {
  return matches(STANDALONE) || (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function apply() {
  const root = document.documentElement;
  root.dataset.layout = mode;
  if (phoneLayout()) root.dataset.phone = '';
  else delete root.dataset.phone;
  if (standalone()) root.dataset.standalone = '';
  else delete root.dataset.standalone;
  if (overlayNavigation()) root.dataset.nav = 'overlay';
  else delete root.dataset.nav;
}

let installed = false;
/** Sets the attributes now and keeps `data-nav` right when the window or the device turns. */
export function installLayoutMode(): void {
  apply();
  if (installed || typeof window.matchMedia !== 'function') return;
  installed = true;
  for (const query of [NARROW, TABLET, PHONE, STANDALONE]) {
    window.matchMedia(query).addEventListener('change', () => {
      apply();
      listeners.forEach((listener) => listener());
    });
  }
}

export const layoutMode = {
  get: (): LayoutMode => mode,
  /** Switches in place: nothing remounts, so the screen, an open panel and unsaved input stay (AC-3). */
  set(next: LayoutMode) {
    mode = next;
    try {
      if (next === 'touch') window.localStorage.setItem(KEY, next);
      else window.localStorage.removeItem(KEY);
    } catch {
      // Storage unavailable: the choice lasts until the page reloads.
    }
    apply();
    listeners.forEach((listener) => listener());
  },
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The current choice, re-rendering when it changes. */
export function useLayoutMode(): LayoutMode {
  return useSyncExternalStore(subscribe, layoutMode.get, () => 'desktop');
}

/** Whether the page menu is an overlay now, re-rendering when that changes. */
export function useOverlayNavigation(): boolean {
  return useSyncExternalStore(subscribe, overlayNavigation, () => false);
}

/** FEAT-017: whether the phone version applies now, re-rendering when that changes. */
export function usePhoneLayout(): boolean {
  return useSyncExternalStore(subscribe, phoneLayout, () => false);
}

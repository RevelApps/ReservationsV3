import type { TFunction } from 'i18next';
import { useEffect, useState } from 'react';
import { addDays, formatBusinessDateShort } from '../../lib/i18n';

/** FEAT-024 P2: the prototype's date label — today, tomorrow, yesterday, otherwise a short date. */
export function relativeDay(t: TFunction, date: string, today: string, locale: string): string {
  if (date === today) return t('day.rel.today');
  if (date === addDays(today, 1)) return t('day.rel.tomorrow');
  if (date === addDays(today, -1)) return t('day.rel.yesterday');
  return formatBusinessDateShort(date, locale as Parameters<typeof formatBusinessDateShort>[1], today);
}

export function countBy<T, K>(items: readonly T[], key: (item: T) => K): Map<K, number> {
  const counts = new Map<K, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return counts;
}

const FOCUS_KEY = 'guestit.planFocus';

/**
 * FEAT-024 P2: full-screen planning (prototype `zetPlanFocus`): hides the top
 * bar and the rail, Escape leaves it, and the choice is remembered on this device.
 */
export function usePlanFocus(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(FOCUS_KEY) === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    const root = document.documentElement;
    if (on) root.dataset.planfocus = '1';
    else delete root.dataset.planfocus;
    try {
      if (on) localStorage.setItem(FOCUS_KEY, '1');
      else localStorage.removeItem(FOCUS_KEY);
    } catch {
      // Private mode: the choice lasts this visit only.
    }
    if (!on) return;
    const leave = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('.filtermenu, .slideover, .qp, [role="dialog"]'))
        setOn(false);
    };
    window.addEventListener('keydown', leave);
    return () => {
      window.removeEventListener('keydown', leave);
      delete root.dataset.planfocus;
    };
  }, [on]);
  return [on, setOn];
}

const ORIENTATION_KEY = 'guestit.mxOrientation';
const portrait = () => typeof globalThis.innerHeight === 'number' && globalThis.innerHeight > globalThis.innerWidth;

/**
 * FEAT-024 P2 (prototype `mxVerticaal`): the matrix orientation. Without a
 * choice it follows the screen (portrait = vertical); a choice in Filters is
 * remembered on this device.
 */
export function useMatrixOrientation(): [boolean, (vertical: boolean) => void] {
  const [choice, setChoice] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ORIENTATION_KEY);
    } catch {
      return null;
    }
  });
  const [tall, setTall] = useState(portrait);
  useEffect(() => {
    const onResize = () => setTall(portrait());
    globalThis.addEventListener?.('resize', onResize);
    return () => globalThis.removeEventListener?.('resize', onResize);
  }, []);
  const vertical = choice === 'v' ? true : choice === 'h' ? false : tall;
  const set = (next: boolean) => {
    const value = next ? 'v' : 'h';
    try {
      localStorage.setItem(ORIENTATION_KEY, value);
    } catch {
      /* private mode: the choice lasts for this page */
    }
    setChoice(value);
  };
  return [vertical, set];
}

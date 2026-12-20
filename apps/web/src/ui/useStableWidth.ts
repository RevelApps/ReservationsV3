import { useEffect, useLayoutEffect, useRef } from 'react';
import { addDays } from '../lib/i18n';

/**
 * Product owner 20-12-2026: "nothing jumps". A label that changes (a date, a week, a month) keeps one width, so the
 * buttons beside and after it never move. The width is the widest of every text the label can show, measured
 * in the label's own font; it is set as the box's min-width. `sets` maps a selector of the text element inside
 * the box to its possible texts; the first one that is shown decides (a full and a short date at two widths).
 */
export function useStableWidth<T extends HTMLElement = HTMLSpanElement>(
  sets: Readonly<Record<string, readonly string[]>>,
) {
  const box = useRef<T | null>(null);
  const key = Object.entries(sets)
    .map(([selector, texts]) => `${selector}\u0001${texts.join('\u0000')}`)
    .join('\u0002');

  // After every render: the box may be a new element (a day label becomes a week label), so the width is set
  // again; the measurement itself is cached per font and set of texts.
  useLayoutEffect(() => {
    applyStableWidth(box.current, sets);
  });

  // A layout change (a narrower bar showing the short date) and late fonts measure again.
  useEffect(() => {
    let alive = true;
    const again = () => alive && applyStableWidth(box.current, sets);
    void document.fonts?.ready.then(again);
    const parent = box.current?.parentElement;
    const observer = parent && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(again) : null;
    if (parent) observer?.observe(parent);
    return () => {
      alive = false;
      observer?.disconnect();
    };
    // `key` stands for `sets`: the same texts need no new observer
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  return box;
}

function applyStableWidth(el: HTMLElement | null, sets: Readonly<Record<string, readonly string[]>>) {
  if (!el || !el.isConnected) return;
  for (const [selector, texts] of Object.entries(sets)) {
    const text = el.querySelector<HTMLElement>(selector);
    // a label hidden for the eye but kept for screen readers (1 px, clipped) is not the one on screen
    if (!text || text.getClientRects().length === 0 || text.getBoundingClientRect().width <= 1) continue;
    const widest = measure(text, texts);
    if (!widest) return;
    const width = `${Math.ceil(widest + overhead(el, text))}px`;
    if (el.style.minWidth !== width) el.style.minWidth = width;
    return;
  }
}

/** Every weekday in every month of this year and the next (a year is added outside the current year). */
export function sampleDates(today: string): string[] {
  const year = Number(today.slice(0, 4));
  const dates = [addDays(today, -1), today, addDays(today, 1)];
  for (const y of [year, year + 1])
    for (let m = 1; m <= 12; m++) for (let d = 22; d <= 28; d++) dates.push(`${y}-${String(m).padStart(2, '0')}-${d}`);
  return dates;
}

let canvas: HTMLCanvasElement | null = null;

const measured = new Map<string, number>();

function measure(text: HTMLElement, texts: readonly string[]): number {
  const style = getComputedStyle(text);
  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const spacing = Number.parseFloat(style.letterSpacing) || 0;
  const cacheKey = `${font}\u0001${spacing}\u0001${texts.join('\u0000')}`;
  const cached = measured.get(cacheKey);
  if (cached !== undefined) return cached;
  // a test DOM (jsdom) has no canvas and no layout: nothing to reserve
  if (/jsdom/i.test(navigator.userAgent)) return 0;
  canvas ??= document.createElement('canvas');
  const context = canvas.getContext?.('2d');
  if (!context) return 0;
  context.font = font;
  let widest = 0;
  for (const t of texts) widest = Math.max(widest, context.measureText(t).width + spacing * t.length);
  // tabular figures and the canvas's own rounding: a little room so the widest text never ends in an ellipsis
  const width = widest * 1.03 + 2;
  // fonts still loading measure with the fallback: keep those out of the cache
  if (document.fonts?.status !== 'loading') measured.set(cacheKey, width);
  return width;
}

/** The box's own room: padding, border, and every other child in the flow (an icon) with the gaps between. */
function overhead(box: HTMLElement, text: HTMLElement): number {
  const style = getComputedStyle(box);
  const px = (v: string) => Number.parseFloat(v) || 0;
  let room = px(style.paddingLeft) + px(style.paddingRight) + px(style.borderLeftWidth) + px(style.borderRightWidth);
  const gap = px(style.columnGap);
  let inFlow = 0;
  for (const child of Array.from(box.children) as HTMLElement[]) {
    const cs = getComputedStyle(child);
    if (cs.position === 'absolute' || cs.position === 'fixed' || child.getClientRects().length === 0) continue;
    inFlow++;
    if (child.contains(text)) continue;
    room += child.getBoundingClientRect().width + px(cs.marginLeft) + px(cs.marginRight);
  }
  return room + gap * Math.max(0, inFlow - 1);
}

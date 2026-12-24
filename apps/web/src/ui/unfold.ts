/**
 * The motion of the website widget's button and panel (public/embed.js): the panel grows out of the button and
 * shrinks back into it. The same curve and times, so both buttons feel alike (owner of De Koncurrent, 2026-12-23).
 */
export const UNFOLD = { ease: 'cubic-bezier(.22,.9,.25,1)', openMs: 460, closeMs: 320 } as const;

type Box = Pick<DOMRect, 'top' | 'left' | 'right' | 'bottom' | 'width' | 'height'>;

/** The panel's clip as the rectangle of the button it grows from, in the panel's own coordinates. */
export function clipFrom(panel: Box, button: Box | null): string {
  if (!button?.width || !button.height) return 'inset(40% 0px 0px 0px round 20px)';
  const inside = (value: number, max: number) => Math.min(Math.max(0, value), Math.max(0, max));
  const top = inside(button.top - panel.top, panel.height - 1);
  const left = inside(button.left - panel.left, panel.width - 1);
  const right = inside(panel.right - button.right, panel.width - left - 1);
  const bottom = inside(panel.bottom - button.bottom, panel.height - top - 1);
  return `inset(${top}px ${right}px ${bottom}px ${left}px round ${Math.min(30, button.height / 2)}px)`;
}

/** No motion where the device asks for none, or cannot do it. */
const still = (el: Element) =>
  typeof el.animate !== 'function' ||
  (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

/** Plays the panel open or shut; `done` runs at the end (at once without motion). Returns how to stop it. */
export function unfold(
  panel: HTMLElement,
  scrim: HTMLElement | null,
  button: HTMLElement | null,
  way: 'open' | 'close',
  done?: () => void,
): () => void {
  if (still(panel)) {
    done?.();
    return () => {};
  }
  const small = clipFrom(panel.getBoundingClientRect(), button?.getBoundingClientRect() ?? null);
  const full = 'inset(0px 0px 0px 0px round 20px)';
  const open = way === 'open';
  const timing: KeyframeAnimationOptions = {
    duration: open ? UNFOLD.openMs : UNFOLD.closeMs,
    easing: UNFOLD.ease,
    // The end of closing holds until the panel is gone, so it never flashes back.
    fill: open ? 'none' : 'forwards',
  };
  const playing = [
    panel.animate({ clipPath: open ? [small, full] : [full, small] }, timing),
    scrim?.animate({ opacity: open ? [0, 1] : [1, 0] }, { ...timing, easing: 'ease' }),
  ];
  if (done) playing[0]!.onfinish = done;
  return () => playing.forEach((animation) => animation?.cancel());
}

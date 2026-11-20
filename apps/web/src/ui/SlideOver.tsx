import { type ReactNode, useEffect, useRef } from 'react';

interface SlideOverProps {
  /** Accessible name of the dialog. */
  label: string;
  onClose: () => void;
  /** A lighter backdrop, for looking at an existing item (the approved UI's `scrim licht`). */
  light?: boolean;
  children: ReactNode;
}

/**
 * The right-hand panel of the approved UI (`prototype/approved-ui/reserveringen.html`,
 * `slideHTML`; register DR-27): a slide-over above the screen with a backdrop,
 * never a column that is always there. Escape or a click on the backdrop closes
 * it; focus moves into it on open and back to where it was on close.
 */
export function SlideOver({ label, onClose, light = false, children }: SlideOverProps) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const node = panel.current;
    if (node && !node.contains(document.activeElement)) node.focus();
    const onKey = (event: KeyboardEvent) => {
      // A dialog opened inside the panel (a menu, a confirmation) handles its own Escape.
      if (event.key === 'Escape' && !event.defaultPrevented) close.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (before && document.contains(before)) before.focus();
    };
  }, []);

  return (
    <>
      <div className={`scrim${light ? ' licht' : ''}`} onClick={onClose} aria-hidden="true" />
      <div ref={panel} className="slideover" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        {children}
      </div>
    </>
  );
}

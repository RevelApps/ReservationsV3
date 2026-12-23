import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDock } from './Docked';
import { unfold } from './unfold';

interface SlideOverProps {
  /** Accessible name of the dialog. */
  label: string;
  onClose: () => void;
  /** A lighter backdrop, for looking at an existing item (the approved UI's `scrim licht`). */
  light?: boolean;
  /**
   * The panel grows out of this button and shrinks back into it, as the website widget does. The owner sets
   * `closing` and removes the panel on `onClosed`.
   */
  growFrom?: { button: RefObject<HTMLElement | null>; closing: boolean; onClosed: () => void };
  children: ReactNode;
}

/**
 * The right-hand panel of the approved UI (`prototype/approved-ui/reserveringen.html`,
 * `slideHTML`; register DR-27): a slide-over above the screen with a backdrop,
 * never a column that is always there. Escape or a click on the backdrop closes
 * it; focus moves into it on open and back to where it was on close.
 *
 * FEAT-024 P4 (DR-161): inside a `DockedLayout` on a wide screen it renders
 * into the docked right column instead — a non-modal dialog without a
 * backdrop, as in the prototype; Escape still closes it.
 */
export function SlideOver({ label, onClose, light = false, growFrom, children }: SlideOverProps) {
  const panel = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  const closed = useRef(growFrom?.onClosed);
  const dock = useDock();
  const register = dock?.register;
  useLayoutEffect(() => {
    if (!register) return;
    register(true);
    return () => register(false);
  }, [register]);
  useEffect(() => {
    close.current = onClose;
    closed.current = growFrom?.onClosed;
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

  const button = growFrom?.button;
  const closing = growFrom?.closing ?? false;
  useLayoutEffect(() => {
    if (!button || !panel.current) return;
    return unfold(
      panel.current,
      scrim.current,
      button.current,
      closing ? 'close' : 'open',
      closing ? () => closed.current?.() : undefined,
    );
  }, [button, closing]);

  if (dock)
    return createPortal(
      <div ref={panel} className="slideover docked" role="dialog" aria-label={label} tabIndex={-1}>
        {children}
      </div>,
      dock.slot!,
    );

  const motion = growFrom ? ` unfolds${closing ? ' closing' : ''}` : '';
  return (
    <>
      <div ref={scrim} className={`scrim${light ? ' licht' : ''}${motion}`} onClick={onClose} aria-hidden="true" />
      <div
        ref={panel}
        className={`slideover${motion}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        inert={closing}
      >
        {children}
      </div>
    </>
  );
}

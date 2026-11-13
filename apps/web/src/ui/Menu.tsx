import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';

interface MenuProps {
  /** Accessible name of the trigger. */
  label: string;
  /** Visible content of the trigger. */
  trigger: ReactNode;
  triggerClassName?: string;
  align?: 'left' | 'right';
  /** Items: elements with role="menuitem" (or menuitemradio). Choosing one closes the menu. */
  children: ReactNode;
}

/**
 * A disclosure menu (acceptance 3): Enter/Space/ArrowDown open it and focus
 * the first item, arrows move, Home/End jump, Escape or Tab closes it and
 * focus returns to the trigger. A click outside or on an item closes it too.
 */
export function Menu({ label, trigger, triggerClassName, align = 'right', children }: MenuProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  const items = () => [...(list.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];

  const close = useCallback((restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) button.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!list.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const all = items();
    const index = all.indexOf(document.activeElement as HTMLElement);
    const move = (to: number) => all[(to + all.length) % all.length]?.focus();
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      move(index + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(index - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      move(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      move(all.length - 1);
    } else if (event.key === 'Tab') {
      close(false);
    }
  };

  return (
    <div className="popover-anchor">
      <button
        ref={button}
        type="button"
        className={triggerClassName}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {trigger}
      </button>
      {open ? (
        <div
          ref={list}
          id={id}
          role="menu"
          aria-label={label}
          className={`menupop ${align}`}
          onKeyDown={onKeyDown}
          onClick={(event) => {
            // After the item's own handler: close without stealing focus from where it navigated.
            if ((event.target as HTMLElement).closest('[role^="menuitem"]')) close(false);
          }}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

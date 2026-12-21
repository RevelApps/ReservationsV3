import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../ui/Icon';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The number of active filters, shown on the button (FEAT-014 AC-2). */
  active: number;
  onClear: () => void;
  /** The button's icon and name; by default the Filters button. */
  icon?: ComponentProps<typeof Icon>['name'];
  label?: string;
  children: ReactNode;
}

/**
 * The Filters menu of the day planner (FEAT-014 item 2): every filter under
 * one button, in a non-modal layer below it. Escape closes it and returns
 * focus to the button; a click outside closes it; the rest of the screen stays
 * usable while it is open.
 */
export function FiltersMenu({ open, onOpenChange, active, onClear, icon = 'sliders', label, children }: Props) {
  const { t } = useTranslation();
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const change = useRef(onOpenChange);
  useEffect(() => {
    change.current = onOpenChange;
  });

  // The toolbar's middle part clips what sticks out, so the layer is placed on the page, below the button.
  const [place, setPlace] = useState<CSSProperties>({});
  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const box = button.current?.getBoundingClientRect();
      if (!box) return;
      const width = Math.min(420, window.innerWidth - 24);
      setPlace({ top: box.bottom + 6, left: Math.max(12, Math.min(box.left, window.innerWidth - width - 12)), width });
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      change.current(false);
      button.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(event.target as Node)) change.current(false);
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  const base = label ?? t('res.filter.label');
  const filters = active ? t('res.filter.labelActive', { count: active }) : t('res.filter.label');
  const name = label ? (active ? `${label}, ${filters}` : label) : filters;
  return (
    <span className="filterwrap" ref={wrap}>
      <button
        ref={button}
        type="button"
        className={`icbtn${active ? ' on' : ''}`}
        aria-label={name}
        title={name}
        aria-expanded={open}
        aria-controls="res-filters"
        onClick={() => onOpenChange(!open)}
      >
        <Icon name={icon} />
      </button>
      {active ? (
        <i className="filtercount" aria-hidden="true">
          {active}
        </i>
      ) : null}
      {open ? (
        <div className="filtermenu" id="res-filters" role="group" aria-label={base} style={place}>
          {children}
          {active ? (
            <div className="filtermenu-foot">
              <button type="button" className="btn-text" onClick={onClear}>
                {t('res.filter.clear')}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </span>
  );
}

/** One labelled row of choices inside the Filters menu. */
export function FilterRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="filterrow">
      <span className="lbl">{label}</span>
      <span className="filterchips">{children}</span>
    </div>
  );
}

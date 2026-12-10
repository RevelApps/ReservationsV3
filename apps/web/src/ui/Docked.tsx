import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from './Icon';
import { useMedia } from './useMedia';

/**
 * FEAT-024 P4 (register DR-161; prototype v48 `modegrid` + `edwrap`,
 * `emptyPanel`, `applyFold`): the fixed three-part layout — navigation,
 * middle, editor. On a wide screen the right column is always there: a
 * `SlideOver` inside `DockedLayout` renders into it as a non-modal panel, and
 * with nothing open it shows an empty state. The column folds into a narrow
 * "Details" rail (remembered per screen on this device). Below 1241 px the
 * prototype stacks the columns; there the panel stays an overlay.
 */
export const DOCK_MEDIA = '(min-width: 1241px)';

interface DockState {
  slot: HTMLElement | null;
  /** A panel opened (true) or closed (false) in the slot. */
  register: (open: boolean) => void;
}

const DockContext = createContext<DockState | null>(null);

/** The slot a SlideOver renders into, or null when it is an overlay. */
export function useDock(): DockState | null {
  return useContext(DockContext);
}

export interface DockEmpty {
  title: string;
  body: string;
  action?: ReactNode;
}

const foldKey = (id: string) => `guestit.dock.${id}.folded`;
const readFold = (id: string) => {
  try {
    return localStorage.getItem(foldKey(id)) === '1';
  } catch {
    return false;
  }
};

export function DockedLayout({
  id,
  empty,
  narrow = false,
  children,
}: {
  /** The screen, for remembering the fold. */
  id: string;
  empty: DockEmpty;
  /** The prototype's `modegrid.narrow` (a smaller editor column). */
  narrow?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const wide = useMedia(DOCK_MEDIA);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(0);
  const [folded, setFolded] = useState(() => readFold(id));
  const fold = useCallback(
    (value: boolean) => {
      try {
        localStorage.setItem(foldKey(id), value ? '1' : '0');
      } catch {
        /* private mode: the fold lasts for this page */
      }
      setFolded(value);
    },
    [id],
  );
  const register = useCallback((opened: boolean) => {
    // Called from the panel's layout effect, so the empty state goes in the same paint.
    if (opened) {
      setOpen(1);
      // A panel that opens while the column is folded unfolds it, so the choice is visible.
      setFolded(false);
    }
  }, []);
  // Whether a panel is open is read from the column itself: robust against panels that
  // replace each other within one update.
  useEffect(() => {
    if (!slot) return;
    const check = () => setOpen(slot.querySelector(':scope > .slideover') ? 1 : 0);
    check();
    const observer = new MutationObserver(check);
    observer.observe(slot, { childList: true });
    return () => observer.disconnect();
  }, [slot]);
  const state = useMemo<DockState | null>(() => (wide && slot ? { slot, register } : null), [wide, slot, register]);

  if (!wide) return <>{children}</>;
  return (
    <DockContext.Provider value={state}>
      <div className={`modegrid docked${narrow ? ' narrow' : ''}${folded ? ' folded' : ''}`}>
        <div className="dockmain">{children}</div>
        <div className="edwrap dock">
          {folded ? (
            <button
              type="button"
              className="foldrail"
              title={t('dock.unfold')}
              aria-label={t('dock.unfold')}
              onClick={() => fold(false)}
            >
              <Icon name="left" />
              {open > 0 ? <span className="dotmark" /> : null}
              <b>{t('dock.details')}</b>
            </button>
          ) : null}
          <div className={`dockslot${folded ? ' hidden' : ''}`} ref={setSlot}>
            {open === 0 && !folded ? (
              <div className="edcard dockempty">
                <div className="edbar">
                  <span className="saved">{t('dock.nothing')}</span>
                  <button
                    type="button"
                    className="iconbtn foldbtn"
                    title={t('dock.fold')}
                    aria-label={t('dock.fold')}
                    onClick={() => fold(true)}
                  >
                    <Icon name="right" />
                  </button>
                </div>
                <div className="pbody">
                  <div className="empty">
                    <b>{empty.title}</b>
                    <span>{empty.body}</span>
                    {empty.action ? <div className="dockempty-act">{empty.action}</div> : null}
                  </div>
                </div>
                <div className="pfoot">
                  <span className="mtd">{t('dock.choose')}</span>
                </div>
              </div>
            ) : null}
          </div>
          {open > 0 && !folded ? (
            <button
              type="button"
              className="iconbtn foldbtn dockfold"
              title={t('dock.fold')}
              aria-label={t('dock.fold')}
              onClick={() => fold(true)}
            >
              <Icon name="right" />
            </button>
          ) : null}
        </div>
      </div>
    </DockContext.Provider>
  );
}

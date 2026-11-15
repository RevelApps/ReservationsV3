import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

/** An action offered with a message, such as undoing what was just done (prototype toast(message, undo)). */
export interface ToastAction {
  label: string;
  run: () => void;
}

interface ToastApi {
  show: (message: string, action?: ToastAction) => void;
}

const ToastContext = createContext<ToastApi>({ show: () => undefined });

interface Item {
  id: number;
  message: string;
  action?: ToastAction;
}

/**
 * Toasts (prototype A-36): dark boxes bottom-centre, announced to screen
 * readers. Each stays six seconds; several can show at once (a conflict and
 * the failed action that caused it), at most three.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const nextId = useRef(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const show = useCallback((message: string, action?: ToastAction) => {
    const id = (nextId.current += 1);
    setItems((current) => [...current.filter((i) => i.message !== message), { id, message, action }].slice(-3));
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      setItems((current) => current.filter((i) => i.id !== id));
    }, 6000);
    timers.current.add(timer);
  }, []);
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);
  const api = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {items.map((item) => (
          <div key={item.id} className="toast">
            {item.message}
            {item.action ? (
              <button
                type="button"
                className="toast-act"
                onClick={() => {
                  setItems((current) => current.filter((i) => i.id !== item.id));
                  item.action!.run();
                }}
              >
                {item.action.label}
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

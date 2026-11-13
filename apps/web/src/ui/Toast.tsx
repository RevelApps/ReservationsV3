import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

interface ToastApi {
  show: (message: string) => void;
}

const ToastContext = createContext<ToastApi>({ show: () => undefined });

interface Item {
  id: number;
  message: string;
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
  const show = useCallback((message: string) => {
    const id = (nextId.current += 1);
    setItems((current) => [...current.filter((i) => i.message !== message), { id, message }].slice(-3));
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
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

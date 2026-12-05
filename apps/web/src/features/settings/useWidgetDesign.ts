import type { WidgetDesign, WidgetDesignState } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { useScope } from '../reservations/queries';

export type SaveStatus = 'idle' | 'saving' | 'stale' | 'failed';

/** How long the editor waits after a change before it saves the draft (FEAT-021 item 6). */
export const AUTOSAVE_MS = 500;

/**
 * The widget editor's design (FEAT-021): the draft is edited locally, so the
 * preview follows every change at once (AC-1), and saved automatically a
 * moment later with the version last read; saves never overlap. Publish and
 * Restore first save what is still waiting.
 */
export function useWidgetDesign() {
  const scope = useScope();
  const query = useQuery({
    queryKey: ['widget-design', scope.locationId],
    queryFn: () => api.widgetDesign(scope),
    staleTime: Infinity,
  });
  const [server, setServer] = useState<WidgetDesignState | null>(null);
  const [design, setDesign] = useState<WidgetDesign | null>(null);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [waiting, setWaiting] = useState(false);
  const [acting, setActing] = useState<'publish' | 'restore' | null>(null);
  const version = useRef(0);
  const pending = useRef<WidgetDesign | null>(null);
  const flight = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // The first answer (and a reload after a conflict) becomes the editor's state.
  const [seen, setSeen] = useState<WidgetDesignState | undefined>(undefined);
  if (query.data && query.data !== seen) {
    setSeen(query.data);
    setServer(query.data);
    setDesign(query.data.draft);
    setStatus('idle');
    setWaiting(false);
  }
  useEffect(() => {
    if (query.data) version.current = query.data.version;
  }, [query.data]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const accept = (state: WidgetDesignState) => {
    version.current = state.version;
    setServer(state);
  };

  const run = useCallback(async () => {
    while (pending.current) {
      const next = pending.current;
      pending.current = null;
      setStatus('saving');
      try {
        accept(await api.saveWidgetDraft(scope, { version: version.current, design: next }));
      } catch (error) {
        pending.current = null;
        setStatus(error instanceof ApiError && error.code === 'STALE_VERSION' ? 'stale' : 'failed');
        if (!(error instanceof ApiError && error.code === 'STALE_VERSION')) pending.current ??= next;
        return false;
      }
    }
    setStatus('idle');
    setWaiting(false);
    return true;
  }, [scope]);

  /** Saves what is waiting now; resolves false when it could not be saved. */
  const flush = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current);
    if (flight.current) await flight.current;
    if (!pending.current) return true;
    let ok = true;
    flight.current = run()
      .then((result) => {
        ok = result;
      })
      .finally(() => {
        flight.current = null;
      });
    await flight.current;
    return ok;
  }, [run]);

  const change = (next: WidgetDesign) => {
    setDesign(next);
    pending.current = next;
    setWaiting(true);
    if (status === 'failed') setStatus('idle');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), AUTOSAVE_MS);
  };

  const act = async (kind: 'publish' | 'restore') => {
    setActing(kind);
    try {
      if (!(await flush())) return;
      const state =
        kind === 'publish'
          ? await api.publishWidgetDesign(scope, version.current)
          : await api.restoreWidgetDesign(scope, version.current);
      accept(state);
      if (kind === 'restore') setDesign(state.draft);
      setStatus('idle');
      return state;
    } catch (error) {
      setStatus(error instanceof ApiError && error.code === 'STALE_VERSION' ? 'stale' : 'failed');
    } finally {
      setActing(null);
    }
  };

  return {
    query,
    server,
    design,
    status,
    /** A change not saved yet. */
    waiting,
    acting,
    change,
    publish: () => act('publish'),
    restore: () => act('restore'),
    retry: () => void flush(),
    reload: () => {
      pending.current = null;
      void query.refetch();
    },
  };
}

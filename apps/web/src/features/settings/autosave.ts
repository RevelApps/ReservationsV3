import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isCode } from '../../lib/api/messages';
import { useToast } from '../../ui/Toast';
import { describeProblem } from '../reservations/labels';
import { useScope } from '../reservations/queries';

/**
 * FEAT-024 P8 (register DR-161 b): the settings editors save every change
 * on its own, as the prototype ("All changes saved"). Changes run one after
 * the other, each with the version the previous answer returned; a stale
 * version reloads the settings and says so; a refusal is shown in the bar.
 */
export function useAutosave<T extends { version: number }>(item: T | null) {
  const { t } = useTranslation();
  const toast = useToast();
  const scope = useScope();
  const queryClient = useQueryClient();
  const latest = useRef(item);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [saving, setSaving] = useState(0);
  const [problem, setProblem] = useState<string[]>([]);
  /** Changes refused so far: settled() tells whether one of those it waited for was refused. */
  const refused = useRef(0);
  useEffect(() => {
    // A newer copy from the server (after a reload) replaces ours; an older one never does.
    if (item && (!latest.current || item.version >= latest.current.version)) latest.current = item;
  }, [item]);

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['settings', scope.locationId] }),
      queryClient.invalidateQueries({ queryKey: ['reservations', scope.locationId] }),
      queryClient.invalidateQueries({ queryKey: ['floor'] }),
      // FEAT-024 P9: head office's own catalogues (HQ offers) autosave too.
      queryClient.invalidateQueries({ queryKey: ['settings', 'org'] }),
    ]);

  /** Queues one change built on the newest copy; resolves with the saved copy, or null when refused. */
  const save = (send: (current: T) => Promise<T>): Promise<T | null> => {
    const run = queue.current.then(async () => {
      const current = latest.current;
      if (!current) return null;
      setSaving((n) => n + 1);
      try {
        const saved = await send(current);
        latest.current = saved;
        setProblem([]);
        void refresh();
        return saved;
      } catch (error) {
        refused.current += 1;
        if (isCode(error, 'STALE_VERSION')) {
          toast.show(t('settings.stale'));
          await refresh();
        } else {
          setProblem(describeProblem(error, t).messages);
        }
        return null;
      } finally {
        setSaving((n) => n - 1);
      }
    });
    queue.current = run;
    return run;
  };
  /**
   * Waits for every queued change; resolves with the newest saved copy (ZC item 14, Codex: copy after a blur),
   * or null when one of the changes it waited for was refused (ZC item 14, Codex: never copy an unsaved change).
   */
  const settled = async (): Promise<T | null> => {
    const before = refused.current;
    await queue.current.catch(() => undefined);
    return refused.current === before ? latest.current : null;
  };
  return { save, saving: saving > 0, problem, latest, refresh, settled };
}

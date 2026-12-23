import type { Reservation, WaitlistEntry } from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { type ReactNode, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { useCan } from '../../lib/session/permissions';
import { Icon, type IconName } from '../../ui/Icon';
import { useToast } from '../../ui/Toast';
import { describeProblem } from './labels';
import { ProposeTime } from './ProposeTime';
import { useRefreshReservations, useScope } from './queries';

/** "Advanced" at the foot of a card: closed until somebody who manages the location opens it. */
export function AdvancedRows({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div className="bc-adv">
      <button type="button" className="bc-row head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="sliders" />
        <span>{t('res.simple.advanced')}</span>
        <Icon name={open ? 'chevup' : 'chev'} />
      </button>
      {open ? children : null}
    </div>
  );
}

export function AdvancedRow(p: { icon: IconName; label: string; danger?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`bc-row${p.danger ? ' danger' : ''}`} onClick={p.onClick}>
      <Icon name={p.icon} />
      <span>{p.label}</span>
    </button>
  );
}

/** What a manager can do with a waiting guest besides accepting: another time, a note, decline. */
export function WaitingAdvanced({
  request,
  entry,
  onDeclined,
}: {
  request: Reservation | null;
  entry: WaitlistEntry | null;
  onDeclined: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const can = useCan();
  const scope = useScope();
  const toast = useToast();
  const refresh = useRefreshReservations();
  const [doing, setDoing] = useState<'time' | 'note' | 'decline' | null>(null);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const failed = (error: unknown) => setProblem(describeProblem(error, t).messages.join(' '));
  const save = useMutation({
    mutationFn: async () => {
      const patch = { note: note.trim() || null };
      if (request) await api.updateReservation(scope, request.id, { version: request.version, patch });
      else await api.updateWaitlistEntry(scope, entry!.id, { version: entry!.version, patch });
    },
    onSuccess: () => {
      setDoing(null);
      toast.show(t('res.waiting.noteSaved'));
    },
    onError: failed,
    onSettled: refresh,
  });
  const decline = useMutation({
    mutationFn: async () => {
      if (request) await api.cancelReservation(scope, request.id, { version: request.version });
      else await api.removeFromWaitlist(scope, entry!.id);
    },
    onSuccess: () => {
      toast.show(t('res.waiting.declined'));
      onDeclined();
    },
    onError: failed,
    onSettled: refresh,
  });
  const start = (what: 'time' | 'note' | 'decline') => {
    setProblem('');
    setNote((request ?? entry)?.note ?? '');
    setDoing(what);
  };
  return (
    <AdvancedRows>
      {problem ? (
        <div className="vmsg fout" role="alert">
          <Icon name="x" />
          <span>{problem}</span>
        </div>
      ) : null}
      {doing === 'time' && request ? (
        <ProposeTime reservation={request} onClose={() => setDoing(null)} />
      ) : doing === 'note' ? (
        <div className="bc-form">
          <label htmlFor={`${id}-note`}>{t('res.waiting.note')}</label>
          <textarea
            id={`${id}-note`}
            rows={3}
            maxLength={1000}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="sr-two">
            <button type="button" className="btn-secondary" onClick={() => setDoing(null)}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>
              {t('res.waiting.saveNote')}
            </button>
          </div>
        </div>
      ) : doing === 'decline' ? (
        <div className="bc-form" role="group" aria-label={t('res.waiting.declineAsk')}>
          <b>{t('res.waiting.declineAsk')}</b>
          <div className="sr-two">
            <button type="button" className="btn-secondary" onClick={() => setDoing(null)}>
              {t('res.simple.askNo')}
            </button>
            <button
              type="button"
              className="btn-secondary danger"
              disabled={decline.isPending}
              onClick={() => decline.mutate()}
            >
              {t('res.waiting.declineYes')}
            </button>
          </div>
        </div>
      ) : (
        <>
          {request && can('reservation.modify') ? (
            <AdvancedRow icon="clock" label={t('res.waiting.otherTime')} onClick={() => start('time')} />
          ) : null}
          {can(request ? 'reservation.modify' : 'reservation.create') ? (
            <AdvancedRow icon="pencil" label={t('res.waiting.addNote')} onClick={() => start('note')} />
          ) : null}
          {can(request ? 'reservation.cancel' : 'reservation.create') ? (
            <div className="bc-last">
              <AdvancedRow
                icon="decline"
                danger
                label={t(request ? 'res.waiting.decline' : 'res.waiting.declineEntry')}
                onClick={() => start('decline')}
              />
            </div>
          ) : null}
        </>
      )}
    </AdvancedRows>
  );
}

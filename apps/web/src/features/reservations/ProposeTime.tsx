import type { Reservation } from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { useToast } from '../../ui/Toast';
import { describeProblem } from './labels';
import { useRefreshReservations, useScope } from './queries';

/**
 * ZC item 6: the proposal that is marked in the list, the matrix and on a phone:
 * only while the reservation is an open request, the same status check as the
 * guest's manage page (a request, guest not yet arrived). No time check: a
 * proposal whose time passed stays marked, so staff follow it up. Once the
 * request is confirmed or cancelled there is no mark, whatever the data says.
 */
export function openProposal(
  r: Pick<Reservation, 'proposal' | 'bookingStatus' | 'visitStatus'>,
): NonNullable<Reservation['proposal']> | null {
  return r.bookingStatus === 'request' && r.visitStatus === 'expected' ? (r.proposal ?? null) : null;
}

/**
 * ZC item 6: the mark on a request with an open time proposal, in the list,
 * the matrix and on a phone; the title says the proposed date and time, as the
 * editor's pill.
 */
export function ProposalBadge({ reservation }: { reservation: Reservation }) {
  const { t } = useTranslation();
  const proposal = openProposal(reservation);
  if (!proposal) return null;
  return (
    <span className="pill sig propmark" title={t('res.proposal.pill', { date: proposal.date, time: proposal.time })}>
      {t('res.proposal.badge')}
    </span>
  );
}

/**
 * ZC item 6 (Zenchef: propose a new time on a request): staff pick another
 * date and time for a request; the guest gets the proposal by e-mail and
 * accepts it from the manage page. A form of its own, so the editor's autosave
 * never moves the request itself.
 */
export function ProposeTime({ reservation, onClose }: { reservation: Reservation; onClose: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  const scope = useScope();
  const toast = useToast();
  const refresh = useRefreshReservations();
  const [date, setDate] = useState(reservation.proposal?.date ?? reservation.date);
  const [time, setTime] = useState(reservation.proposal?.time ?? reservation.time);
  const [problem, setProblem] = useState<string[]>([]);
  const propose = useMutation({
    mutationFn: () => api.proposeTime(scope, reservation.id, { date, time, version: reservation.version }),
    onSuccess: async () => {
      await refresh();
      toast.show(t('res.done.proposed'));
      onClose();
    },
    onError: (error) => setProblem(describeProblem(error, t).messages),
  });
  const same = date === reservation.date && time === reservation.time;
  return (
    <div className="edsec" role="group" aria-label={t('res.proposal.title')}>
      <h3>{t('res.proposal.title')}</h3>
      <p className="sub">{t('res.proposal.sub')}</p>
      {problem.length > 0 ? (
        <p className="t-sm neg" role="alert">
          {problem.join(' ')}
        </p>
      ) : null}
      <div className="rowflex">
        <div className="field">
          <label htmlFor={`${id}-date`}>{t('res.proposal.date')}</label>
          <input id={`${id}-date`} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-time`}>{t('res.proposal.time')}</label>
          <input id={`${id}-time`} type="time" step={900} value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
      </div>
      <div className="rowflex">
        <button type="button" className="btn-secondary" onClick={onClose}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="btn-primary"
          disabled={same || date === '' || time === '' || propose.isPending}
          onClick={() => propose.mutate()}
        >
          {t('res.proposal.send')}
        </button>
      </div>
    </div>
  );
}

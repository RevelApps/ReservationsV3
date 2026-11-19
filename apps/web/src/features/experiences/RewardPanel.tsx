import {
  type ExperienceDecision,
  type Locale,
  type Redemption,
  type Reservation,
  rewardCount,
} from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { formatBusinessDate, formatDateTime } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { useToast } from '../../ui/Toast';
import { describeProblem } from '../reservations/labels';
import { isLive } from '../reservations/model';
import { useRefreshReservations, useScope } from '../reservations/queries';

/** The staff marker of a reservation with a live Booking Experience (FEAT-007 § 2 item 12). */
export function GiftMark({ r }: { r: Pick<Reservation, 'hasExperience' | 'experienceIssued'> }) {
  const { t } = useTranslation();
  if (!r.hasExperience) return null;
  const label = r.experienceIssued ? t('bx.mark.issued') : t('bx.mark.open');
  return (
    <span
      className={`bxmark${r.experienceIssued ? ' done' : ''}`}
      role="img"
      aria-label={label}
      title={label}
      data-testid="gift"
    >
      <Icon name="gift" />
    </span>
  );
}

/**
 * The reward block in the reservation (block B32; FEAT-007 P2, P7, O2; DR-95
 * b): the frozen agreement, what was given, *Beloning verstrekt* for
 * everything still open (reservation.service — Floor Staff included) and
 * *Corrigeren* with a reason (reservation.modify; a redemption is reversed,
 * never deleted). When the editor moves the reservation to another date or
 * time, the block warns that the agreement was for the original moment and
 * staff choose to keep or drop the reward; the server refuses the move
 * without that choice. The server decides every quantity.
 */
export function RewardPanel({
  r,
  moving,
  decision,
  onDecision,
}: {
  r: Reservation;
  /** The editor changes the date or time. */
  moving: boolean;
  decision: ExperienceDecision | null;
  onDecision: (decision: ExperienceDecision) => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const can = useCan();
  const toast = useToast();
  const scope = useScope();
  const refresh = useRefreshReservations();
  const id = useId();
  const [correcting, setCorrecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const onError = (error: unknown) => toast.show(describeProblem(error, t).messages.join(' '));
  const issue = useMutation({
    mutationFn: () => api.redeemReward(scope, r.id, r.version),
    onSuccess: () => toast.show(t('bx.issued')),
    onError,
    onSettled: refresh,
  });
  const reverse = useMutation({
    mutationFn: (redemption: Redemption) =>
      api.reverseRedemption(scope, r.id, redemption.id, { version: r.version, reason: reason.trim() }),
    onSuccess: () => {
      setCorrecting(null);
      setReason('');
      toast.show(t('bx.corrected'));
    },
    onError,
    onSettled: refresh,
  });
  const x = r.experience;
  if (!x) return null;
  const dropped = x.status === 'dropped';
  const live = isLive(r);
  const applied = x.redemptions.filter((d) => d.status === 'applied');
  const state = dropped
    ? t('bx.state.dropped')
    : x.used === 0
      ? t('bx.state.open')
      : x.open === 0
        ? t('bx.state.issued')
        : t('bx.state.partly', { used: x.used, total: x.total });
  return (
    <div className="edsec bxpanel" data-info="experience">
      <h3>
        <Icon name="gift" /> {t('bx.title')}
      </h3>
      <p className="sub">{x.experienceName}</p>
      <dl className="bxdl">
        <div>
          <dt>{t('bx.reward')}</dt>
          <dd>{dropped ? <s>{rewardCount(x.rewardLabel, x.total)}</s> : rewardCount(x.rewardLabel, x.total)}</dd>
        </div>
        <div>
          <dt>{t('bx.agreedFor')}</dt>
          <dd>
            {t('bx.agreedMoment', {
              date: formatBusinessDate(x.bookedDate, locale),
              time: x.bookedTime,
              original: x.originalTime,
            })}
          </dd>
        </div>
        {x.guestConditions ? (
          <div>
            <dt>{t('bx.conditions')}</dt>
            <dd>{x.guestConditions}</dd>
          </div>
        ) : null}
        <div>
          <dt>{t('bx.status')}</dt>
          <dd>
            <span className={`pill ${dropped ? 'neu' : x.open === 0 ? 'pos' : 'cau'}`}>{state}</span>
          </dd>
        </div>
      </dl>

      {moving && !dropped ? (
        <div className="secguide warn" role="group" aria-labelledby={`${id}-move`}>
          <p id={`${id}-move`}>
            <b>{t('bx.move.title')}</b> {t('bx.move.text', { time: x.bookedTime })}
          </p>
          <label className="radio">
            <input
              type="radio"
              name={`${id}-decision`}
              checked={decision === 'keep'}
              onChange={() => onDecision('keep')}
            />{' '}
            {t('bx.move.keep')}
          </label>
          <label className="radio">
            <input
              type="radio"
              name={`${id}-decision`}
              checked={decision === 'drop'}
              disabled={x.used > 0}
              onChange={() => onDecision('drop')}
            />{' '}
            {t('bx.move.drop')}
          </label>
          {x.used > 0 ? <p className="t-sm ink2">{t('bx.move.usedHint')}</p> : null}
        </div>
      ) : null}

      {!dropped && live && x.open > 0 && can('reservation.service') ? (
        <button type="button" className="btn-primary" disabled={issue.isPending} onClick={() => issue.mutate()}>
          <Icon name="check" /> {t('bx.issue')}
        </button>
      ) : null}

      {x.redemptions.length ? (
        <ul className="bxhist" aria-label={t('bx.history')}>
          {x.redemptions.map((d) => (
            <li key={d.id} className={d.status === 'reversed' ? 'ink3' : undefined}>
              <span>
                {t(d.status === 'reversed' ? 'bx.line.reversed' : 'bx.line.applied', {
                  count: d.quantity,
                  when: formatDateTime(d.appliedAt, locale),
                })}
                {d.status === 'reversed' && d.reversalReason ? ` — ${d.reversalReason}` : null}
              </span>
              {d.status === 'applied' && can('reservation.modify') && correcting !== d.id ? (
                <button
                  type="button"
                  className="btn-quiet"
                  onClick={() => {
                    setCorrecting(d.id);
                    setReason('');
                  }}
                >
                  {t('bx.correct')}
                </button>
              ) : null}
              {correcting === d.id ? (
                <span className="bxcorrect">
                  <label htmlFor={`${id}-reason`}>{t('bx.reason')}</label>
                  <input
                    id={`${id}-reason`}
                    type="text"
                    maxLength={300}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <button type="button" className="btn-quiet" onClick={() => setCorrecting(null)}>
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={reverse.isPending || reason.trim().length < 3}
                    onClick={() => reverse.mutate(d)}
                  >
                    {t('bx.correctConfirm')}
                  </button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {applied.length === 0 && dropped ? <p className="t-sm ink2">{t('bx.droppedHint')}</p> : null}
    </div>
  );
}

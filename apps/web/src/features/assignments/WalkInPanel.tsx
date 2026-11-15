import type { FeasibleSeat } from '@guestit/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { Icon } from '../../ui/Icon';
import { useToast } from '../../ui/Toast';
import { describeProblem } from '../reservations/labels';
import { useRefreshReservations, useScope, useSubmitKey } from '../reservations/queries';

const PARTIES = [1, 2, 3, 4, 5, 6, 8, 10] as const;

/**
 * Placing a walk-in (block B18; the prototype's walkinHTML; RES-008;
 * register DR-71 d): the party size, then the free tables now — the
 * server's best first, at most six — and one click seats the guests. A name
 * is not needed (added later in the reservation). Nothing free: the
 * waitlist is the way on. A slide-over: one task, the floor stays visible.
 */
export function WalkInPanel({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { location } = useCurrent();
  const scope = useScope();
  const toast = useToast();
  const refresh = useRefreshReservations();
  const submitKey = useSubmitKey();
  const [party, setParty] = useState(2);
  const first = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    first.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const options = useQuery({
    queryKey: ['reservations', scope.locationId, 'walk-in-options', party],
    queryFn: () => api.walkInOptions(scope, party),
    retry: false,
  });
  const place = useMutation({
    mutationFn: (seat: FeasibleSeat) =>
      api.createWalkIn(
        scope,
        { partySize: party, seat: { type: seat.type, id: seat.id } },
        { idempotencyKey: submitKey.current() },
      ),
    onSuccess: async (_result, seat) => {
      submitKey.renew();
      toast.show(t('walkin.done', { count: party, table: seat.label }));
      await refresh();
      onClose();
    },
    onError: (error) => {
      if (error instanceof ApiError) submitKey.renew();
      toast.show(describeProblem(error, t).messages.join(' '));
      void options.refetch();
    },
  });

  const items = options.data?.items ?? [];
  const off =
    options.error instanceof ApiError && options.error.details.some((d) => d.field === 'walkins' && d.code === 'off');
  const reasons = options.data?.reasons ?? [];

  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div className="slideover" role="dialog" aria-modal="true" aria-labelledby="walkin-title">
        <div className="edcard">
          <div className="edbar">
            <span className="saved">
              {options.data ? t('walkin.at', { time: options.data.time }) : t('walkin.button')}
            </span>
            <button
              type="button"
              className="icbtn"
              aria-label={t('res.editor.close')}
              title={t('res.editor.close')}
              onClick={onClose}
            >
              <Icon name="x" />
            </button>
          </div>
          <div className="edtitle">
            <h2 id="walkin-title">{t('walkin.title')}</h2>
            <p className="meta">{t('walkin.meta')}</p>
          </div>
          <div className="pbody">
            <div className="edsec">
              <h3>{t('walkin.partyTitle')}</h3>
              <p className="sub">{t('walkin.partySub')}</p>
              <div className="statusrow" role="group" aria-label={t('walkin.partyTitle')}>
                {PARTIES.map((n, index) => (
                  <button
                    key={n}
                    ref={index === 0 ? first : undefined}
                    type="button"
                    className={`chip${party === n ? ' on' : ''}`}
                    aria-pressed={party === n}
                    aria-label={t('res.guests', { count: n })}
                    onClick={() => setParty(n)}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <div className="edsec">
              <h3>{t('walkin.seatsTitle')}</h3>
              {off ? (
                <div className="secguide" role="status" style={{ margin: 0 }}>
                  {t('walkin.off')}
                </div>
              ) : options.isPending ? (
                <p className="t-sm ink3">{t('common.loading')}</p>
              ) : options.isError ? (
                <p className="t-sm ink3">{describeProblem(options.error, t).messages.join(' ')}</p>
              ) : items.length ? (
                <>
                  <p className="sub">
                    {t('walkin.stay', {
                      count: options.data.durationMinutes,
                      until: endOf(options.data.time, options.data.durationMinutes),
                    })}
                  </p>
                  {items.map((o) => (
                    <div key={o.id} className="linkrow">
                      <span className="tx">
                        <b>
                          {o.label}
                          {o.best ? (
                            <>
                              {' '}
                              <span className="pill sig">{t('walkin.best')}</span>
                            </>
                          ) : null}
                        </b>
                        <span>
                          {t('res.field.seatSize', { count: o.seats })}
                          {o.type === 'combination' ? ` · ${t('assign.panel.combination')}` : ''}
                          {o.spare > 0 ? ` · ${t('walkin.spare', { count: o.spare })}` : ''}
                          {o.excluded ? ` · ${t('assign.panel.excluded')}` : ''}
                        </span>
                      </span>
                      <button
                        type="button"
                        className={o.best ? 'btn-primary' : 'btn-secondary'}
                        disabled={place.isPending}
                        aria-label={t('walkin.placeLabel', { table: o.label })}
                        onClick={() => submitKey.once(() => place.mutateAsync(o))}
                      >
                        {t('walkin.place')}
                      </button>
                    </div>
                  ))}
                </>
              ) : (
                <div className="secguide" role="status" style={{ margin: 0 }}>
                  {reasons.length
                    ? reasons.map((code) => t(`res.problem.codes.${code}`, { defaultValue: code })).join(' ')
                    : t('walkin.nothing')}{' '}
                  <Link className="btn-text" to={`/l/${location.id}/waitlist`} onClick={onClose}>
                    {t('walkin.toWaitlist')}
                  </Link>
                </div>
              )}
            </div>
          </div>
          <div className="pfoot">
            <span className="mtd">{t('walkin.foot')}</span>
          </div>
        </div>
      </div>
    </>
  );
}

function endOf(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number) as [number, number];
  const total = (h * 60 + m + minutes) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

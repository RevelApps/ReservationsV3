import type { Recommendation, RecommendationList, Reservation } from '@guestit/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { Icon } from '../../ui/Icon';
import { useToast } from '../../ui/Toast';
import { describeProblem } from '../reservations/labels';
import { useRefreshReservations, useReservations, useScope } from '../reservations/queries';

type ServiceSuggestions = RecommendationList['services'][number];

/** Refetched on every reservation change (the key starts with ['reservations', locationId]) and every 30 s. */
export function useRecommendations(date: string, enabled: boolean) {
  const scope = useScope();
  return useQuery({
    queryKey: ['reservations', scope.locationId, 'recommendations', date],
    queryFn: () => api.recommendations(scope, date),
    enabled,
    refetchInterval: 30_000,
  });
}

/**
 * Suggestions of the table planner (block B20; OPT-005, OPT-006; decision
 * B11 advice only; register DR-86): per service, each suggestion names the
 * reservation, the table it leaves and the one it gets, why, and the gain.
 * Nothing changes until a staff member applies one — through the server's
 * plan application, which refuses an outdated suggestion (STALE_PLAN) — and
 * ignoring one is recorded. The list follows every change: a cancellation,
 * a walk-in or a move refreshes it, and it names the event it answers.
 */
export function RecommendationPanel({ date, serviceId }: { date: string; serviceId?: string | null }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const refresh = useRefreshReservations();
  const list = useRecommendations(date, true);
  const day = useReservations(date);
  const byId = useMemo(() => new Map((day.data?.items ?? []).map((r) => [r.id, r])), [day.data]);

  const onError = async (error: Error) => {
    if (error instanceof ApiError && error.code === 'STALE_PLAN') toast.show(t('optimizer.stale'));
    else toast.show(describeProblem(error, t).messages.join(' '));
    await refresh();
  };
  const apply = useMutation({
    mutationFn: ({ service, suggestion }: { service: ServiceSuggestions; suggestion: Recommendation }) =>
      api.applyPlan(scope, {
        planId: suggestion.planId,
        optimizerVersion: suggestion.optimizerVersion,
        date: suggestion.date,
        serviceId: suggestion.serviceId,
        ...(service.trigger ? { trigger: service.trigger.kind } : {}),
        moves: suggestion.moves.map((move) => ({
          reservationId: move.reservationId,
          reservationVersion: move.reservationVersion,
          assignmentId: move.assignmentId,
          toSeatId: move.to.id,
        })),
      }),
    onSuccess: async () => {
      toast.show(t('optimizer.applied'));
      await refresh();
    },
    onError,
  });
  const ignore = useMutation({
    mutationFn: ({ service, suggestion }: { service: ServiceSuggestions; suggestion: Recommendation }) =>
      api.ignoreRecommendation(scope, {
        planId: suggestion.planId,
        optimizerVersion: suggestion.optimizerVersion,
        date: suggestion.date,
        serviceId: suggestion.serviceId,
        trigger: service.trigger?.kind ?? 'manual',
        moves: suggestion.moves.map((move) => ({
          reservationId: move.reservationId,
          reservationVersion: move.reservationVersion,
          toSeatId: move.to.id,
        })),
      }),
    onSuccess: async () => {
      toast.show(t('optimizer.ignored'));
      await refresh();
    },
    onError,
  });
  const busy = apply.isPending || ignore.isPending;
  const services = (list.data?.services ?? []).filter((service) => !serviceId || service.serviceId === serviceId);
  const count = services.reduce((n, service) => n + service.recommendations.length, 0);

  return (
    <section className="card suggestions" aria-labelledby="suggestions-title">
      <div className="sughead">
        <h2 id="suggestions-title">
          {t('optimizer.title')}
          {count > 0 ? <span className="pill sig">{count}</span> : null}
        </h2>
        <p className="sub">{t('optimizer.sub')}</p>
      </div>
      {list.isPending ? (
        <p className="t-sm ink3">{t('common.loading')}</p>
      ) : list.isError ? (
        <p className="t-sm ink3" role="status">
          {describeProblem(list.error, t).messages.join(' ')}{' '}
          <button type="button" className="btn-link" onClick={() => void list.refetch()}>
            {t('common.retry')}
          </button>
        </p>
      ) : services.length === 0 ? (
        <p className="t-sm ink3">{t('optimizer.noService')}</p>
      ) : (
        services.map((service) => (
          <div key={service.serviceId} className="sugservice">
            <h3>
              {service.name}
              {service.trigger ? <span className="t-sm ink3"> · {triggerText(service, t)}</span> : null}
            </h3>
            {service.unavailable ? (
              <p className="t-sm cau" role="status">
                {t('optimizer.unavailable')}
              </p>
            ) : service.recommendations.length === 0 ? (
              <p className="t-sm ink3">
                {t('optimizer.none')}
                {service.ignored > 0 ? ` ${t('optimizer.hidden', { count: service.ignored })}` : ''}
              </p>
            ) : (
              <ul className="suglist">
                {service.recommendations.map((suggestion) => (
                  <li key={suggestion.id} className="sugitem">
                    <div className="sugtext">
                      {suggestion.moves.map((move) => (
                        <div key={move.reservationId}>
                          <b>{nameOf(byId.get(move.reservationId), t)}</b>{' '}
                          <span className="mono">{byId.get(move.reservationId)?.time ?? ''}</span>{' '}
                          {move.from
                            ? t('optimizer.move', { party: move.partySize, from: move.from.label, to: move.to.label })
                            : t('optimizer.seat', { party: move.partySize, to: move.to.label })}
                        </div>
                      ))}
                      <div className="t-sm ink3">
                        {t(`optimizer.reason.${suggestion.reason}`)}
                        {/* Seating a booking without a table may cost score (more empty seats): no "gain" then. */}
                        {suggestion.effect.total > 0
                          ? ` · ${t('optimizer.effect', { value: suggestion.effect.total.toFixed(1) })}`
                          : ''}
                      </div>
                    </div>
                    <div className="rowflex">
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={busy}
                        onClick={() => apply.mutate({ service, suggestion })}
                      >
                        {t('optimizer.apply')}
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={busy}
                        onClick={() => ignore.mutate({ service, suggestion })}
                      >
                        {t('optimizer.ignore')}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {service.cutoffPassed && !service.unavailable ? (
              <p className="t-sm ink3">{t('optimizer.cutoffPassed')}</p>
            ) : null}
            {service.lockCost !== null && service.lockCost > 0 ? (
              <p className="t-sm ink3">
                <Icon name="lock" /> {t('optimizer.lockCost', { value: service.lockCost.toFixed(1) })}
              </p>
            ) : null}
          </div>
        ))
      )}
    </section>
  );
}

function nameOf(reservation: Reservation | undefined, t: (key: string) => string): string {
  return reservation?.guest?.name ?? t('res.noName');
}

function triggerText(service: ServiceSuggestions, t: (key: string, options?: Record<string, unknown>) => string) {
  const label = t(`optimizer.trigger.${service.trigger!.kind}`);
  if (!service.trigger!.at) return label;
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(
    new Date(service.trigger!.at),
  );
  return t('optimizer.triggerAt', { label, time });
}

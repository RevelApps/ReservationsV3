import type { DecisionCandidate } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { describeProblem } from '../reservations/labels';
import { useScope } from '../reservations/queries';

/**
 * Why this table (block B20; OPT-008; acceptance 3): the decision behind a
 * reservation's table as the server recorded it — who chose it, the other
 * seats in the engine's order with their score, and why each discarded seat
 * did not fit. An assignment from before the decision log is explained as
 * the floor is now, and says so.
 */
export function WhyThisTable({ assignmentId }: { assignmentId: string }) {
  const { t } = useTranslation();
  const scope = useScope();
  const query = useQuery({
    queryKey: ['reservations', scope.locationId, 'explain', assignmentId],
    queryFn: () => api.explainAssignment(scope, assignmentId),
  });
  const reasonText = (code: string) => t(`res.problem.codes.${code}`, { defaultValue: code });
  const line = (candidate: DecisionCandidate) =>
    candidate.status === 'discarded'
      ? candidate.reasons.map(reasonText).join(' ')
      : t('explain.score', { rank: candidate.rank ?? '—', score: candidate.score?.toFixed(1) ?? '—' });
  return (
    <div className="edsec">
      <h3>{t('explain.title')}</h3>
      {query.isPending ? (
        <p className="t-sm ink3">{t('common.loading')}</p>
      ) : query.isError ? (
        <p className="t-sm ink3">{describeProblem(query.error, t).messages.join(' ')}</p>
      ) : (
        <>
          <p className="sub">
            {t(`explain.origin.${query.data.origin}`, { table: query.data.seat.label })}
            {query.data.decision?.staffOverride ? ` ${t('explain.override')}` : ''}
            {query.data.source === 'now' ? ` ${t('explain.now')}` : ''}
          </p>
          <ul className="whylist" aria-label={t('explain.title')}>
            {query.data.candidates.map((candidate) => (
              <li key={candidate.seat.id} className={`why-${candidate.status}`}>
                <b>{candidate.seat.label}</b> <span className="ink3">{candidate.seats}p</span>{' '}
                <span className={`pill ${candidate.status === 'chosen' ? 'sig' : 'neu'}`}>
                  {t(`explain.status.${candidate.status}`)}
                </span>{' '}
                <span className="t-sm ink3">{candidate.status === 'chosen' ? '' : line(candidate)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

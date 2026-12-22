import type { AdviceChange, AdviceItem, Locale } from '@guestit/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import type { Scope } from '../../lib/api/endpoints';
import { addDays, formatBusinessDate } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { applyAdvice } from './adviceApply';

/** The watcher looks this many days ahead, today included. */
export const ADVICE_DAYS = 31;
/** At most this many dates are named in one piece of advice; the rest is a count. */
const NAMED_DATES = 4;

/**
 * The watcher (FEAT-037; register DR-197): advice on the tables and their
 * rules, computed by the booking engine for the coming weeks. Nothing changes
 * by itself: staff who may change the floor can carry a piece of advice out
 * with one click, after they saw and confirmed every change.
 */
export function AdviceCard({ scope, today, locale }: { scope: Scope; today: string; locale: Locale }) {
  const { t } = useTranslation();
  const can = useCan();
  const to = addDays(today, ADVICE_DAYS - 1);
  const advice = useQuery({
    queryKey: ['reports', scope.locationId, 'advice', today, to],
    queryFn: () => api.locationAdvice(scope, today, to),
  });
  if (!advice.data) return null;
  const { items, datesChecked } = advice.data;
  const mayApply = can('settings.modify');
  return (
    <section className="card reportcard advicecard" aria-labelledby="rep-advice">
      <h2 id="rep-advice">{t('reports.advice.title')}</h2>
      <p className="t-sm ink3">{t('reports.advice.sub', { count: ADVICE_DAYS })}</p>
      <AdviceSummaryText scope={scope} from={today} to={to} locale={locale} />
      {items.length === 0 ? (
        <p className="t-sm ink3">{t('reports.advice.none', { count: datesChecked })}</p>
      ) : (
        <ul className="advicelist">
          {items.map((item) => (
            <li key={`${item.kind}-${item.partySize ?? item.subjects.join(',')}`} className="adviceitem">
              <AdviceText item={item} locale={locale} />
              {mayApply && item.changes.length > 0 ? <AdviceApply scope={scope} changes={item.changes} /> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type Step = 'idle' | 'confirm' | 'busy' | 'applied' | 'stale' | 'failed';

/** One click to see the changes, one to confirm them. Nothing is written before the second. */
function AdviceApply({ scope, changes }: { scope: Scope; changes: AdviceChange[] }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [step, setStep] = useState<Step>('idle');
  const run = async () => {
    setStep('busy');
    try {
      const outcome = await applyAdvice(scope, changes);
      setStep(outcome);
      void client.invalidateQueries({ queryKey: ['reports', scope.locationId, 'advice'] });
    } catch {
      setStep('failed');
    }
  };
  if (step === 'applied')
    return (
      <p className="advicenote" role="status">
        {t('reports.advice.applied')}
      </p>
    );
  if (step === 'stale' || step === 'failed') {
    return (
      <p className="advicenote" role="alert">
        {t(step === 'stale' ? 'reports.advice.stale' : 'reports.advice.failed')}
      </p>
    );
  }
  if (step === 'idle') {
    return (
      <div className="adviceactions">
        <button type="button" className="btn-secondary" onClick={() => setStep('confirm')}>
          {t('reports.advice.apply')}
        </button>
      </div>
    );
  }
  return (
    <div className="adviceconfirm">
      <p>{t('reports.advice.confirmTitle', { count: changes.length })}</p>
      <ul>
        {changes.map((change) => (
          <li key={`${change.target}-${change.id}-${change.field}`}>{changeText(change, t)}</li>
        ))}
      </ul>
      <div className="adviceactions">
        <button type="button" className="btn-primary" disabled={step === 'busy'} onClick={() => void run()}>
          {t('reports.advice.confirm')}
        </button>
        <button type="button" className="btn-secondary" disabled={step === 'busy'} onClick={() => setStep('idle')}>
          {t('reports.advice.cancel')}
        </button>
      </div>
    </div>
  );
}

function changeText(change: AdviceChange, t: (key: string, values?: Record<string, unknown>) => string): string {
  if (change.field === 'onlineBookable') return t('reports.advice.changeOnline', { label: change.label });
  const key = change.field === 'seats' ? 'reports.advice.changeSeats' : 'reports.advice.changeMin';
  return t(key, { label: change.label, from: change.from, to: change.to });
}

function AdviceText({ item, locale }: { item: AdviceItem; locale: Locale }) {
  const { t } = useTranslation();
  const list = (values: string[]) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(values);
  if (item.kind === 'combination-seats') {
    return (
      <>
        <strong>{t('reports.advice.combinationTitle', { name: item.subjects[0] })}</strong>
        <p>{t('reports.advice.combinationBody', { name: item.subjects[0], max: item.maxParty, seats: item.seats })}</p>
        <p className="advicedo">{t('reports.advice.combinationDo', { seats: item.seats })}</p>
      </>
    );
  }
  if (item.kind === 'searches-without-time') {
    return (
      <>
        <strong>{t('reports.advice.searchesTitle', { count: item.partySize ?? 0 })}</strong>
        <p>
          {t('reports.advice.searchesBody', { count: item.count ?? 0, of: item.of ?? 0, party: item.partySize ?? 0 })}
        </p>
        <p className="advicedo">{t('reports.advice.searchesDo')}</p>
      </>
    );
  }
  if (item.kind === 'idle-tables') {
    return (
      <>
        <strong>{t('reports.advice.idleTitle', { count: item.count ?? 0 })}</strong>
        <p>
          {t('reports.advice.idleBody', {
            count: item.count ?? 0,
            tables: list(item.subjects),
            bookings: item.of ?? 0,
          })}
        </p>
        <p className="advicedo">{t('reports.advice.idleDo', { count: item.count ?? 0 })}</p>
      </>
    );
  }
  if (item.kind === 'no-shows') {
    const day = new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(
      new Date(Date.UTC(2024, 0, item.weekday ?? 1)),
    );
    const share = new Intl.NumberFormat(locale, { style: 'percent' }).format(
      (item.count ?? 0) / Math.max(1, item.of ?? 1),
    );
    return (
      <>
        <strong>{t('reports.advice.noShowTitle', { day, share })}</strong>
        <p>{t('reports.advice.noShowBody', { count: item.count ?? 0, of: item.of ?? 0, day })}</p>
        <p className="advicedo">{t('reports.advice.noShowDo')}</p>
      </>
    );
  }
  if (item.kind === 'large-table-online') {
    return (
      <>
        <strong>{t('reports.advice.largeTitle', { tables: list(item.subjects) })}</strong>
        <p>{t('reports.advice.largeBody', { tables: list(item.subjects) })}</p>
        <p className="advicedo">{t('reports.advice.largeDo')}</p>
      </>
    );
  }
  if (item.kind === 'minimum-hindsight') return <HindsightText item={item} locale={locale} />;
  const party = item.partySize ?? 0;
  const named = item.days.slice(0, NAMED_DATES).map((day) => {
    const times = day.times.length === 1 ? day.times[0]! : `${day.times[0]}–${day.times.at(-1)}`;
    return `${formatBusinessDate(day.date, locale)} (${times})`;
  });
  const more = item.days.length - named.length;
  return (
    <>
      <strong>{t('reports.advice.minimumTitle', { count: party, days: item.days.length })}</strong>
      <p>
        {t('reports.advice.minimumBody', { count: party, dates: list(named) })}
        {more > 0 ? ` ${t('reports.advice.moreDates', { count: more })}` : ''}
      </p>
      {item.subjects.length > 0 ? (
        <p>{t('reports.advice.minimumTables', { count: item.subjects.length, tables: list(item.subjects) })}</p>
      ) : null}
      {item.demand && item.demand.requests > 0 ? (
        <p className="t-sm ink3">
          {t('reports.advice.demand', { count: item.demand.requests, rejected: item.demand.rejected, party })}
        </p>
      ) : null}
      <p className="t-sm ink3">{t('reports.advice.minimumOpen')}</p>
      <p className="advicedo">{t('reports.advice.minimumDo', { count: party })}</p>
    </>
  );
}

/** FEAT-039: looking back. Missed only when the tables stayed empty; filled tables mean the minimum was right. */
function HindsightText({ item, locale }: { item: AdviceItem; locale: Locale }) {
  const { t } = useTranslation();
  const list = (values: string[]) => new Intl.ListFormat(locale, { type: 'conjunction' }).format(values);
  const party = item.partySize ?? 0;
  const dates = (verdict: 'missed' | 'deliberate') => {
    const days = item.days.filter((day) => day.verdict === verdict);
    const named = days.slice(0, NAMED_DATES).map((day) => formatBusinessDate(day.date, locale));
    const more = days.length - named.length;
    return {
      count: days.length,
      text: list(named) + (more > 0 ? ` ${t('reports.advice.moreDates', { count: more })}` : ''),
    };
  };
  const missed = dates('missed');
  const deliberate = dates('deliberate');
  const lost = item.count ?? 0;
  return (
    <>
      <strong>
        {missed.count > 0
          ? t('reports.advice.hindsightMissedTitle', { count: party, guests: lost })
          : t('reports.advice.hindsightDeliberateTitle', { count: party })}
      </strong>
      {missed.count > 0 ? (
        <p>{t('reports.advice.hindsightMissedBody', { count: party, guests: lost, dates: missed.text })}</p>
      ) : null}
      {missed.count > 0 && item.subjects.length > 0 ? (
        <p>{t('reports.advice.hindsightTables', { count: item.subjects.length, tables: list(item.subjects) })}</p>
      ) : null}
      {deliberate.count > 0 ? (
        <p>{t('reports.advice.hindsightDeliberateBody', { count: party, dates: deliberate.text })}</p>
      ) : null}
      <p className="advicedo">
        {missed.count > 0 ? t('reports.advice.minimumDo', { count: party }) : t('reports.advice.hindsightDeliberateDo')}
      </p>
    </>
  );
}

/** FEAT-037 part 4: Claude's wording of the same advice, shown only when the AI is on and answered. Plain text. */
function AdviceSummaryText({ scope, from, to, locale }: { scope: Scope; from: string; to: string; locale: Locale }) {
  const { t } = useTranslation();
  const summary = useQuery({
    queryKey: ['reports', scope.locationId, 'advice', 'summary', from, to, locale],
    queryFn: () => api.locationAdviceSummary(scope, from, to, locale),
    staleTime: 60 * 60_000,
    retry: false,
  });
  if (!summary.data?.available || !summary.data.text) return null;
  return (
    <div className="advicesummary">
      <p>{summary.data.text}</p>
      <p className="t-sm ink3">{t('reports.advice.summaryBy')}</p>
    </div>
  );
}

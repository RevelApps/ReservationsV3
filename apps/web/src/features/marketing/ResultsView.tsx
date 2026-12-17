import type { Locale, MarketingCampaign, MarketingLeftOutReason, MarketingResults } from '@guestit/contracts';
import { useTranslation } from 'react-i18next';
import { formatMoney } from '../../lib/i18n/format';
import { ErrorState, LoadingState } from '../../ui/States';
import { useResults } from './queries';

const LEFT_OUT: Record<MarketingLeftOutReason, string> = {
  no_consent: 'mkt.leftOut.no_consent',
  unsubscribed: 'mkt.leftOut.unsubscribed',
  no_address: 'mkt.leftOut.no_address',
  merged: 'mkt.leftOut.merged',
  anonymised: 'mkt.leftOut.anonymised',
  blocked: 'mkt.leftOut.blocked',
  frequency_cap: 'mkt.leftOut.frequency_cap',
  cancelled: 'mkt.leftOut.cancelled',
  budget: 'mkt.leftOut.budget',
};

/**
 * A campaign's results (FEAT-026 § 8): sent, delivered, bounced,
 * unsubscribed and clicked, and the reservations made through its link
 * within the attribution window, with the number of different guests. Opens
 * are not tracked (O3); who was left out is counted by reason. P2 (DR-176): an
 * SMS campaign adds its segments and cost; delivered counts only what the
 * provider reported (with CM.com not yet: sent only), and it has no clicks.
 */
export function ResultsView({ campaign }: { campaign: MarketingCampaign }) {
  const { t } = useTranslation();
  const results = useResults(campaign.id, campaign.status !== 'draft');
  if (campaign.status === 'draft') return <p className="sub">{t('mkt.results.notYet')}</p>;
  if (results.isPending) return <LoadingState />;
  if (results.isError) return <ErrorState error={results.error} onRetry={() => void results.refetch()} />;
  return <ResultsTiles results={results.data} />;
}

/** The figures of a campaign, or of every run of an automation together (P3, DR-177): the same tiles. */
export function ResultsTiles({ results: r }: { results: MarketingResults }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const tiles: [string, string, number][] = [
    ['recipients', 'mkt.results.recipients', r.recipients],
    ['sent', 'mkt.results.sent', r.sent],
    ['delivered', 'mkt.results.delivered', r.delivered],
    ['bounced', 'mkt.results.bounced', r.bounced],
    ['unsubscribed', 'mkt.results.unsubscribed', r.unsubscribed],
    ['clicked', 'mkt.results.clicked', r.clicked],
  ];
  const sms = r.sms;
  if (sms) tiles.splice(tiles.length - 1, 1, ['segments', 'mkt.results.segments', sms.segments]);
  const left = (Object.entries(r.leftOut) as [MarketingLeftOutReason, number][]).filter(([, n]) => n > 0);
  return (
    <div className="mkt-results">
      <div className="reportgrid">
        {tiles.map(([k, label, value]) => (
          <div key={k} className="card tile" data-result={k}>
            <div className="tl">{t(label)}</div>
            <div className="tv mono">{value}</div>
          </div>
        ))}
      </div>
      <div className="reportgrid" style={{ marginTop: 10 }}>
        <div className="card tile" data-result="reservations">
          <div className="tl">{t('mkt.results.reservations')}</div>
          <div className="tv mono">{r.reservations}</div>
          <div className="t-sm ink3">{t('mkt.results.window', { count: r.attributionDays })}</div>
        </div>
        <div className="card tile" data-result="guests">
          <div className="tl">{t('mkt.results.guests')}</div>
          <div className="tv mono">{r.guests}</div>
        </div>
      </div>
      {sms ? (
        <div className="reportgrid" style={{ marginTop: 10 }}>
          <div className="card tile" data-result="cost">
            <div className="tl">{t('mkt.results.cost')}</div>
            <div className="tv mono">{formatMoney(sms.costCents, 'EUR', locale)}</div>
            <div className="t-sm ink3">
              {t('mkt.results.price', { price: formatMoney(sms.priceMillis / 10, 'EUR', locale) })}
            </div>
          </div>
        </div>
      ) : null}
      <p className="hint">{t(sms ? 'mkt.results.smsNote' : 'mkt.results.noOpens')}</p>
      {left.length ? (
        <div className="edsec">
          <h3>{t('mkt.results.leftOut')}</h3>
          <ul className="mkt-leftout">
            {left.map(([reason, n]) => (
              <li key={reason}>
                {t(sms && reason === 'no_address' ? 'mkt.leftOut.noMobile' : LEFT_OUT[reason])}:{' '}
                <b className="mono">{n}</b>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

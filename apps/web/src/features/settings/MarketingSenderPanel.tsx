import { MARKETING_LIMITS, type MarketingDomainStatus, type MarketingSettings } from '@guestit/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { useSubmitKey } from '../../lib/api/submit-key';
import { ErrorState, LoadingState } from '../../ui/States';
import { marketingProblem } from '../marketing/problem';
import { marketingSettingsKey, useMarketingSettings } from '../marketing/queries';
import { SenderNotice } from '../marketing/SenderWarning';
import { useScope } from '../reservations/queries';

const DOMAIN_PILL: Record<MarketingDomainStatus, [string, string]> = {
  none: ['neu', 'mkt.domain.none'],
  pending: ['cau', 'mkt.domain.pending'],
  verified: ['pos', 'mkt.domain.verified'],
  failed: ['neg', 'mkt.domain.failed'],
};

const PURPOSE: Record<string, string> = {
  spf: 'mkt.dns.spf',
  dkim: 'mkt.dns.dkim',
  return_path: 'mkt.dns.return_path',
  dmarc: 'mkt.dns.dmarc',
};

/**
 * Settings → Marketing sender (FEAT-026; register DR-175), for the whole
 * organisation: by default campaigns go out as "<restaurant> via Guestit" from
 * Guestit's no-reply address, and the screen says plainly that replies are
 * lost unless a reply-to is set. An own address shows the DNS records to add
 * and is used only after Verify confirmed them. Also the quiet hours, the
 * frequency cap, the attribution window, the approval step and soft opt-in.
 */
export function MarketingSenderPanel({ readOnly }: { readOnly: boolean }) {
  const settings = useMarketingSettings();
  if (settings.isPending) return <LoadingState />;
  if (settings.isError) return <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />;
  return <SenderForm key={settings.data.version} settings={settings.data} readOnly={readOnly} />;
}

function SenderForm({ settings, readOnly }: { settings: MarketingSettings; readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const queryClient = useQueryClient();
  const key = useSubmitKey();
  const id = useId();
  const [ownFromAddress, setOwn] = useState(settings.ownAddress?.address ?? '');
  const [replyTo, setReplyTo] = useState(settings.replyTo ?? '');
  const [footerAddress, setFooter] = useState(settings.footerAddress ?? '');
  const [quietStart, setQuietStart] = useState(settings.quietStart);
  const [quietEnd, setQuietEnd] = useState(settings.quietEnd);
  const [frequencyCap, setCap] = useState(String(settings.frequencyCap));
  const [frequencyDays, setDays] = useState(String(settings.frequencyDays));
  const [attributionDays, setAttribution] = useState(String(settings.attributionDays));
  const [approvalRequired, setApproval] = useState(settings.approvalRequired);
  const [softOptIn, setSoftOptIn] = useState(settings.softOptIn);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const store = (next: MarketingSettings) => {
    queryClient.setQueryData(marketingSettingsKey(scope.organisationId), next);
    void queryClient.invalidateQueries({ queryKey: ['marketing', scope.locationId, 'sender'] });
  };
  const save = useMutation({
    mutationFn: () =>
      api.updateMarketingSettings(
        scope.organisationId,
        {
          ownFromAddress: ownFromAddress.trim() || null,
          replyTo: replyTo.trim() || null,
          footerAddress: footerAddress.trim() || null,
          quietStart,
          quietEnd,
          frequencyCap: Number(frequencyCap),
          frequencyDays: Number(frequencyDays),
          attributionDays: Number(attributionDays),
          approvalRequired,
          softOptIn,
          version: settings.version,
        },
        { idempotencyKey: key.current() },
      ),
    onSuccess: (next) => {
      key.renew();
      setProblem(null);
      setSaved(true);
      store(next);
    },
    onError: (error) => {
      key.renew();
      setSaved(false);
      setProblem(marketingProblem(error, t));
    },
  });
  const verify = useMutation({
    mutationFn: () => api.verifyMarketingSender(scope.organisationId, settings.version),
    onSuccess: (next) => {
      setProblem(null);
      store(next);
    },
    onError: (error) => setProblem(marketingProblem(error, t)),
  });
  const own = settings.ownAddress;
  const [pill, label] = DOMAIN_PILL[own?.status ?? 'none'];
  const number = (value: string, max: number) => {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= max;
  };
  const valid =
    number(frequencyCap, MARKETING_LIMITS.maxFrequencyCap) &&
    number(frequencyDays, MARKETING_LIMITS.maxFrequencyDays) &&
    number(attributionDays, MARKETING_LIMITS.maxAttributionDays) &&
    quietStart !== quietEnd;
  return (
    <form
      className="mkt-settings"
      onSubmit={(e) => {
        e.preventDefault();
        if (!readOnly && valid) key.once(() => save.mutateAsync());
      }}
    >
      <SenderNotice sender={settings.sender} />

      <div className="card edsec">
        <h3>{t('mkt.settings.sender')}</h3>
        <p className="sub">{t('mkt.settings.senderSub', { address: settings.defaultFromAddress })}</p>
        <div className="field">
          <label htmlFor={`${id}-reply`}>{t('mkt.settings.replyTo')}</label>
          <input
            id={`${id}-reply`}
            type="email"
            maxLength={254}
            value={replyTo}
            disabled={readOnly}
            onChange={(e) => setReplyTo(e.target.value)}
          />
          <span className="hint">{t('mkt.settings.replyToHint')}</span>
        </div>
        <div className="field">
          <label htmlFor={`${id}-own`}>{t('mkt.settings.own')}</label>
          <input
            id={`${id}-own`}
            type="email"
            maxLength={254}
            value={ownFromAddress}
            disabled={readOnly}
            onChange={(e) => setOwn(e.target.value)}
          />
          <span className="hint">{t('mkt.settings.ownHint')}</span>
        </div>
        {own ? (
          <div className="mkt-domain" data-testid="mkt-domain">
            <p>
              <span className={`pill ${pill}`}>{t(label)}</span> <span className="mono">{own.domain}</span>
            </p>
            <p className="sub">{t('mkt.dns.sub')}</p>
            <div className="card flush listscroll">
              <table className="tbl">
                <caption className="sr-only">{t('mkt.dns.title')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('mkt.dns.purpose')}</th>
                    <th scope="col">{t('mkt.dns.type')}</th>
                    <th scope="col">{t('mkt.dns.host')}</th>
                    <th scope="col">{t('mkt.dns.value')}</th>
                  </tr>
                </thead>
                <tbody>
                  {own.records.map((r) => (
                    <tr key={`${r.purpose}-${r.host}`}>
                      <td>
                        {t(PURPOSE[r.purpose] ?? 'mkt.dns.spf')}
                        {r.required ? null : <div className="t-sm ink3">{t('mkt.dns.advice')}</div>}
                      </td>
                      <td className="mono">{r.type}</td>
                      <td className="mono mkt-break">{r.host}</td>
                      <td className="mono mkt-break">{r.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {readOnly ? null : (
              <button
                type="button"
                className="btn-secondary"
                style={{ marginTop: 8 }}
                disabled={verify.isPending || !settings.verificationAvailable}
                onClick={() => verify.mutate()}
              >
                {t('mkt.dns.verify')}
              </button>
            )}
            {settings.verificationAvailable ? null : <p className="hint">{t('mkt.dns.unavailable')}</p>}
          </div>
        ) : null}
        <div className="field">
          <label htmlFor={`${id}-footer`}>{t('mkt.settings.footer')}</label>
          <input
            id={`${id}-footer`}
            maxLength={200}
            value={footerAddress}
            disabled={readOnly}
            onChange={(e) => setFooter(e.target.value)}
          />
          <span className="hint">{t('mkt.settings.footerHint')}</span>
        </div>
      </div>

      <div className="card edsec">
        <h3>{t('mkt.settings.rules')}</h3>
        <div className="rowflex" style={{ gap: 8, flexWrap: 'wrap' }}>
          <div className="field">
            <label htmlFor={`${id}-qs`}>{t('mkt.settings.quietStart')}</label>
            <input
              id={`${id}-qs`}
              type="time"
              value={quietStart}
              disabled={readOnly}
              onChange={(e) => setQuietStart(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-qe`}>{t('mkt.settings.quietEnd')}</label>
            <input
              id={`${id}-qe`}
              type="time"
              value={quietEnd}
              disabled={readOnly}
              onChange={(e) => setQuietEnd(e.target.value)}
            />
          </div>
        </div>
        <div className="rowflex" style={{ gap: 8, flexWrap: 'wrap' }}>
          <div className="field">
            <label htmlFor={`${id}-cap`}>{t('mkt.settings.cap')}</label>
            <input
              id={`${id}-cap`}
              type="number"
              min={1}
              max={MARKETING_LIMITS.maxFrequencyCap}
              value={frequencyCap}
              disabled={readOnly}
              onChange={(e) => setCap(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-days`}>{t('mkt.settings.capDays')}</label>
            <input
              id={`${id}-days`}
              type="number"
              min={1}
              max={MARKETING_LIMITS.maxFrequencyDays}
              value={frequencyDays}
              disabled={readOnly}
              onChange={(e) => setDays(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-attr`}>{t('mkt.settings.attribution')}</label>
            <input
              id={`${id}-attr`}
              type="number"
              min={1}
              max={MARKETING_LIMITS.maxAttributionDays}
              value={attributionDays}
              disabled={readOnly}
              onChange={(e) => setAttribution(e.target.value)}
            />
          </div>
        </div>
        <p className="hint">{t('mkt.settings.rate', { count: settings.ratePerMinute })}</p>
        <label className="radio">
          <input
            type="checkbox"
            checked={approvalRequired}
            disabled={readOnly}
            onChange={(e) => setApproval(e.target.checked)}
          />{' '}
          {t('mkt.settings.approval')}
        </label>
        <label className="radio">
          <input
            type="checkbox"
            checked={softOptIn}
            disabled={readOnly}
            onChange={(e) => setSoftOptIn(e.target.checked)}
          />{' '}
          {t('mkt.settings.softOptIn')}
        </label>
        <p className="hint">{t('mkt.settings.softOptInHint')}</p>
      </div>

      {problem ? (
        <p className="field-error" role="alert">
          {problem}
        </p>
      ) : null}
      {saved && !problem ? (
        <p className="hint" role="status">
          {t('mkt.settings.saved')}
        </p>
      ) : null}
      {readOnly ? null : (
        <button type="submit" className="btn-primary" disabled={!valid || save.isPending}>
          {t('mkt.settings.save')}
        </button>
      )}
    </form>
  );
}

import type { Locale, MarketingAudience } from '@guestit/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { formatDateTime } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { EmptyState, ErrorState, LoadingState } from '../../ui/States';
import { NotFoundPage } from '../system/NotFoundPage';
import { AudiencePanel } from './AudiencePanel';
import { CampaignPanel } from './CampaignPanel';
import { STATUS_LABEL, STATUS_PILL, useAudiences, useCampaigns } from './queries';
import { SenderWarning } from './SenderWarning';
import { SmsBudgetPanel } from './SmsFields';

type Tab = 'campaigns' | 'audiences' | 'sms' | 'automations';
type Open = { kind: 'campaign'; id: string | null } | { kind: 'audience'; audience: MarketingAudience | null } | null;

const TAB_LABEL: Record<Tab, string> = {
  campaigns: 'mkt.tabs.campaigns',
  audiences: 'mkt.tabs.audiences',
  sms: 'mkt.tabs.sms',
  automations: 'mkt.tabs.automations',
};

/**
 * `/l/:locationId/marketing` (FEAT-026 P1): the Marketing menu, with
 * Campaigns as the first tab, then Audiences, and Automations, which arrive
 * with P3. A campaign or audience opens in the side panel. The server decides
 * every permission, every count and who may be mailed. P2 (DR-176): the SMS
 * tab shows the location's monthly SMS budget and what is used of it.
 */
export function MarketingPage() {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const can = useCan();
  const [tab, setTab] = useState<Tab>('campaigns');
  const [open, setOpen] = useState<Open>(null);
  const campaigns = useCampaigns();
  const audiences = useAudiences();
  useEffect(() => {
    document.title = `${t('mkt.title')} · ${t('app.documentTitle')}`;
  }, [t]);
  if (!can('marketing.read')) return <NotFoundPage />;
  const close = () => setOpen(null);
  const mayEdit = can('marketing.edit');
  const when = (value: string | null) => (value ? formatDateTime(value, locale, location.timezone) : '—');
  return (
    <div className="resscreen marketing">
      <div className="screenhead">
        <div>
          <h1>{t('mkt.title')}</h1>
          <p className="sub">{t('mkt.sub')}</p>
        </div>
        {mayEdit && (tab === 'campaigns' || tab === 'audiences') ? (
          <div className="rowflex">
            <button
              type="button"
              className="btn-primary"
              onClick={() =>
                setOpen(tab === 'campaigns' ? { kind: 'campaign', id: null } : { kind: 'audience', audience: null })
              }
            >
              {t(tab === 'campaigns' ? 'mkt.newCampaign' : 'mkt.newAudience')} <Icon name="plus" />
            </button>
          </div>
        ) : null}
      </div>

      <div className="pivot" role="tablist" aria-label={t('mkt.tabs.label')} style={{ marginBottom: 10 }}>
        {(Object.keys(TAB_LABEL) as Tab[]).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            className={tab === k ? 'on' : undefined}
            onClick={() => setTab(k)}
          >
            {t(TAB_LABEL[k])}
          </button>
        ))}
      </div>

      {tab === 'campaigns' ? (
        <>
          <SenderWarning />
          {campaigns.isPending ? (
            <LoadingState />
          ) : campaigns.isError ? (
            <ErrorState error={campaigns.error} onRetry={() => void campaigns.refetch()} />
          ) : campaigns.data.items.length === 0 ? (
            <EmptyState title={t('mkt.empty.title')} icon={<Icon name="mail" />}>
              {t('mkt.empty.body')}
            </EmptyState>
          ) : (
            <div className="card flush listscroll">
              <table className="tbl">
                <caption className="sr-only">{t('mkt.tabs.campaigns')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('mkt.col.campaign')}</th>
                    <th scope="col">{t('mkt.col.audience')}</th>
                    <th scope="col">{t('mkt.col.when')}</th>
                    <th scope="col">{t('mkt.col.recipients')}</th>
                    <th scope="col">{t('mkt.col.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {campaigns.data.items.map((c) => {
                    const on = open?.kind === 'campaign' && open.id === c.id;
                    const show = () => setOpen({ kind: 'campaign', id: c.id });
                    return (
                      <tr key={c.id} className={on ? 'on' : undefined} data-campaign={c.id}>
                        <td>
                          <button type="button" className="rowlink" aria-pressed={on} onClick={show}>
                            <b>{c.name}</b>
                          </button>{' '}
                          <span className="pill neu" data-channel={c.channel}>
                            {t(c.channel === 'sms' ? 'mkt.channel.sms' : 'mkt.channel.email')}
                          </span>
                          {c.subject ? <div className="t-sm ink3">{c.subject}</div> : null}
                        </td>
                        <td className="ink2" onClick={show}>
                          {c.audienceName ?? t('mkt.composer.everyone')}
                        </td>
                        <td className="ink2" onClick={show}>
                          {when(c.finishedAt ?? c.scheduledAt)}
                        </td>
                        <td className="mono" onClick={show}>
                          {c.recipients ?? '—'}
                        </td>
                        <td onClick={show}>
                          <span className={`pill ${STATUS_PILL[c.status]}`}>{t(STATUS_LABEL[c.status])}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : tab === 'audiences' ? (
        audiences.isPending ? (
          <LoadingState />
        ) : audiences.isError ? (
          <ErrorState error={audiences.error} onRetry={() => void audiences.refetch()} />
        ) : audiences.data.items.length === 0 ? (
          <EmptyState title={t('mkt.audiences.emptyTitle')} icon={<Icon name="users" />}>
            {t('mkt.audiences.emptyBody')}
          </EmptyState>
        ) : (
          <div className="card flush listscroll">
            <table className="tbl">
              <caption className="sr-only">{t('mkt.tabs.audiences')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('mkt.audience.name')}</th>
                  <th scope="col">{t('mkt.col.updated')}</th>
                </tr>
              </thead>
              <tbody>
                {audiences.data.items.map((a) => (
                  <tr key={a.id} data-audience={a.id}>
                    <td>
                      <button
                        type="button"
                        className="rowlink"
                        onClick={() => setOpen({ kind: 'audience', audience: a })}
                      >
                        <b>{a.name}</b>
                      </button>
                    </td>
                    <td className="ink2">{when(a.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : tab === 'sms' ? (
        <SmsBudgetPanel />
      ) : (
        <EmptyState title={t('mkt.automations.title')} icon={<Icon name="spark" />}>
          {t('mkt.automations.body')}
        </EmptyState>
      )}

      {open?.kind === 'campaign' ? (
        <SlideOver label={t('mkt.panel.label')} onClose={close} light>
          <CampaignPanel id={open.id} onClose={close} />
        </SlideOver>
      ) : null}
      {open?.kind === 'audience' ? (
        <SlideOver label={t('mkt.audience.label')} onClose={close}>
          <AudiencePanel audience={open.audience} onClose={close} />
        </SlideOver>
      ) : null}
    </div>
  );
}

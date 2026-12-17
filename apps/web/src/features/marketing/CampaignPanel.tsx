import {
  type Locale,
  type MarketingCampaign,
  type MarketingScheduleRequest,
  SUPPORTED_LOCALES,
} from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { API_BASE, ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { useSubmitKey } from '../../lib/api/submit-key';
import { formatDateTime } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { CampaignComposer } from './CampaignComposer';
import { marketingProblem } from './problem';
import { STATUS_LABEL, STATUS_PILL, useCampaign, usePreview, useRefreshMarketing } from './queries';
import { ResultsView } from './ResultsView';
import { SenderNotice } from './SenderWarning';
import { SmsTestNumber } from './SmsFields';

type Tab = 'compose' | 'preview' | 'send' | 'results';

const TAB_LABEL: Record<Tab, string> = {
  compose: 'mkt.panel.tab.compose',
  preview: 'mkt.panel.tab.preview',
  send: 'mkt.panel.tab.send',
  results: 'mkt.panel.tab.results',
};

/**
 * One campaign in the side panel (FEAT-026 § 4–6): a draft opens on the
 * composer, then the preview per language with a test send, then sending —
 * now or at a local time of the location, or for approval when the user may
 * not send. A campaign under way or sent opens on its results.
 */
export function CampaignPanel({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [currentId, setCurrentId] = useState(id);
  const campaign = useCampaign(currentId);
  const data = currentId ? campaign.data : null;
  const draft = !data || data.status === 'draft';
  const tabs: Tab[] = !data ? ['compose'] : draft ? ['compose', 'preview', 'send'] : ['results', 'preview', 'send'];
  const [tab, setTab] = useState<Tab | null>(null);
  const shown = tab && tabs.includes(tab) ? tab : tabs[0]!;
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{data ? data.name : t('mkt.panel.new')}</span>
        <button
          type="button"
          className="icbtn"
          aria-label={t('common.close')}
          title={t('common.close')}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <h2>{data ? data.name : t('mkt.panel.new')}</h2>
        {data ? (
          <p className="meta">
            <span className={`pill ${STATUS_PILL[data.status]}`}>{t(STATUS_LABEL[data.status])}</span>
          </p>
        ) : (
          <p className="meta">{t('mkt.panel.newSub')}</p>
        )}
      </div>
      {currentId && campaign.isPending ? (
        <LoadingState />
      ) : currentId && campaign.isError ? (
        <ErrorState error={campaign.error} onRetry={() => void campaign.refetch()} />
      ) : (
        <>
          {tabs.length > 1 ? (
            <div className="pivot" role="tablist" aria-label={t('mkt.panel.tabs')} style={{ margin: '0 16px 8px' }}>
              {tabs.map((k) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={shown === k}
                  className={shown === k ? 'on' : undefined}
                  onClick={() => setTab(k)}
                >
                  {t(TAB_LABEL[k])}
                </button>
              ))}
            </div>
          ) : null}
          {shown === 'compose' ? (
            <CampaignComposer
              key={data?.version ?? 'new'}
              campaign={data ?? null}
              onSaved={(saved) => {
                setCurrentId(saved.id);
                setTab('preview');
              }}
            />
          ) : shown === 'preview' && data ? (
            <PreviewTab campaign={data} />
          ) : shown === 'send' && data ? (
            <SendTab campaign={data} />
          ) : data ? (
            <div className="pbody">
              <ResultsView campaign={data} />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

/** The e-mail as a guest gets it, per language, and a test to the user's own address (DR-175: with the warning). */
function PreviewTab({ campaign }: { campaign: MarketingCampaign }) {
  const { t } = useTranslation();
  const scope = useScope();
  const sms = campaign.channel === 'sms';
  const languages = SUPPORTED_LOCALES.filter((l) => (sms ? campaign.sms?.content[l] : campaign.content[l]));
  const [language, setLanguage] = useState<Locale>(campaign.defaultLanguage);
  const preview = usePreview(campaign.id, language, true);
  const [sent, setSent] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const test = useMutation({
    mutationFn: () => api.testMarketingCampaign(scope, campaign.id, language),
    onSuccess: (queued) => {
      setProblem(null);
      setSent(t(sms ? 'mkt.test.sentSms' : 'mkt.test.sent', { to: queued.toMasked }));
    },
    onError: (error) => {
      setSent(null);
      setProblem(marketingProblem(error, t));
    },
  });
  return (
    <div className="pbody">
      {languages.length > 1 ? (
        <div
          className="rowflex"
          role="group"
          aria-label={t('mkt.composer.languages')}
          style={{ gap: 6, flexWrap: 'wrap' }}
        >
          {languages.map((l) => (
            <button
              key={l}
              type="button"
              className={`chip${language === l ? ' on' : ''}`}
              aria-pressed={language === l}
              onClick={() => setLanguage(l)}
            >
              {t(`language.${l}`)}
            </button>
          ))}
        </div>
      ) : null}
      {preview.isPending ? (
        <LoadingState />
      ) : preview.isError ? (
        <ErrorState error={preview.error} onRetry={() => void preview.refetch()} />
      ) : preview.data.sms ? (
        // P2 (DR-176): the SMS as the phone shows it, with the opt-out line and how it is counted.
        <div className="edsec mkt-sms" data-testid="mkt-sms-preview">
          <p className="hint">
            {preview.data.sms.sender
              ? t('mkt.sms.previewFromName', { sender: preview.data.sms.sender })
              : t('mkt.sms.previewFromShared')}
          </p>
          <div className="mkt-sms-bubble" style={{ whiteSpace: 'pre-wrap' }}>
            {preview.data.sms.text}
          </div>
          <p className="hint">
            {t(preview.data.sms.encoding === 'gsm7' ? 'mkt.sms.counterGsm' : 'mkt.sms.counterUnicode', {
              characters: preview.data.sms.characters,
              segments: preview.data.sms.segments,
              per:
                preview.data.sms.encoding === 'gsm7'
                  ? preview.data.sms.segments > 1
                    ? 153
                    : 160
                  : preview.data.sms.segments > 1
                    ? 67
                    : 70,
            })}
          </p>
          <p className="hint">{t(preview.data.sms.stopReply ? 'mkt.sms.stopWorks' : 'mkt.sms.stopNamed')}</p>
        </div>
      ) : (
        <>
          <SenderNotice sender={preview.data.sender} />
          <dl className="mkt-envelope">
            <div>
              <dt>{t('mkt.composer.subject')}</dt>
              <dd>{preview.data.subject}</dd>
            </div>
            {preview.data.previewText ? (
              <div>
                <dt>{t('mkt.composer.previewText')}</dt>
                <dd>{preview.data.previewText}</dd>
              </div>
            ) : null}
          </dl>
          {/* The server's rendering as a page of its own (as FEAT-022): its CSP sandbox runs no script. */}
          <iframe
            key={`${campaign.version}-${language}`}
            className="mkt-preview"
            title={t('mkt.preview.frame')}
            src={
              `${API_BASE}/orgs/${encodeURIComponent(scope.organisationId)}/locations/` +
              `${encodeURIComponent(scope.locationId)}/marketing/campaigns/${encodeURIComponent(campaign.id)}` +
              `/preview/page?language=${language}`
            }
          />
        </>
      )}
      <div className={sms ? 'edsec mkt-sms' : 'edsec'}>
        <h3>{t(sms ? 'mkt.test.titleSms' : 'mkt.test.title')}</h3>
        <p className="sub">{t(sms ? 'mkt.test.subSms' : 'mkt.test.sub')}</p>
        {sms ? <SmsTestNumber /> : null}
        <button
          type="button"
          className="btn-secondary"
          style={sms ? { marginTop: 8 } : undefined}
          disabled={test.isPending}
          onClick={() => test.mutate()}
        >
          <Icon name="mail" /> {t(sms ? 'mkt.test.sendSms' : 'mkt.test.send')}
        </button>
        {sent ? (
          <p className="hint" role="status">
            {sent}
          </p>
        ) : null}
        {problem ? (
          <p className="field-error" role="alert">
            {problem}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Sending (FEAT-026 § 5): now, or at a date and time of the location (ADR
 * 0016: a time that does not exist is refused; one that occurs twice asks
 * which). With the approval step on, a user without marketing.send submits it.
 */
function SendTab({ campaign }: { campaign: MarketingCampaign }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const { location } = useCurrent();
  const scope = useScope();
  const can = useCan();
  const refresh = useRefreshMarketing();
  const key = useSubmitKey();
  const id = useId();
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('10:00');
  const [occurrence, setOccurrence] = useState<'first' | 'second' | null>(null);
  const [ambiguous, setAmbiguous] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const done = (error?: unknown) => {
    key.renew();
    setProblem(error ? marketingProblem(error, t) : null);
  };
  const schedule = useMutation({
    mutationFn: () => {
      const body: MarketingScheduleRequest =
        when === 'now'
          ? { when: 'now', version: campaign.version }
          : { when: 'later', date, time, version: campaign.version, ...(occurrence ? { occurrence } : {}) };
      return api.scheduleMarketingCampaign(scope, campaign.id, body, { idempotencyKey: key.current() });
    },
    onSuccess: () => done(),
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'ambiguous-local-time') {
        key.renew();
        setAmbiguous(true);
        setProblem(t('mkt.send.ambiguous'));
        return;
      }
      done(error);
    },
    onSettled: refresh,
  });
  const approve = useMutation({
    mutationFn: () => api.approveMarketingCampaign(scope, campaign.id, campaign.version),
    onSuccess: () => done(),
    onError: (error) => done(error),
    onSettled: refresh,
  });
  const cancel = useMutation({
    mutationFn: () => api.cancelMarketingCampaign(scope, campaign.id, campaign.version),
    onSuccess: () => done(),
    onError: (error) => done(error),
    onSettled: refresh,
  });
  const at = (value: string) => formatDateTime(value, locale, location.timezone);
  const mayEdit = can('marketing.edit');
  const maySend = can('marketing.send');
  return (
    <div className="pbody">
      {campaign.status === 'draft' && mayEdit ? (
        <form
          className="edsec"
          onSubmit={(e) => {
            e.preventDefault();
            key.once(() => schedule.mutateAsync());
          }}
        >
          <h3>{t('mkt.send.title')}</h3>
          <p className="sub">{t(maySend ? 'mkt.send.sub' : 'mkt.send.subApproval')}</p>
          <div role="radiogroup" aria-label={t('mkt.send.title')}>
            <label className="radio">
              <input type="radio" name={`${id}-when`} checked={when === 'now'} onChange={() => setWhen('now')} />{' '}
              {t('mkt.send.now')}
            </label>
            <label className="radio">
              <input type="radio" name={`${id}-when`} checked={when === 'later'} onChange={() => setWhen('later')} />{' '}
              {t('mkt.send.later')}
            </label>
          </div>
          {when === 'later' ? (
            <div className="rowflex" style={{ gap: 8, flexWrap: 'wrap' }}>
              <div className="field">
                <label htmlFor={`${id}-date`}>{t('mkt.send.date')}</label>
                <input
                  id={`${id}-date`}
                  type="date"
                  value={date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    setAmbiguous(false);
                    setOccurrence(null);
                  }}
                />
              </div>
              <div className="field">
                <label htmlFor={`${id}-time`}>{t('mkt.send.time')}</label>
                <input
                  id={`${id}-time`}
                  type="time"
                  value={time}
                  onChange={(e) => {
                    setTime(e.target.value);
                    setAmbiguous(false);
                    setOccurrence(null);
                  }}
                />
                <span className="hint">{t('mkt.send.zone', { zone: location.timezone })}</span>
              </div>
            </div>
          ) : null}
          {ambiguous ? (
            <div role="radiogroup" aria-label={t('mkt.send.occurrence')}>
              <label className="radio">
                <input
                  type="radio"
                  name={`${id}-occ`}
                  checked={occurrence === 'first'}
                  onChange={() => setOccurrence('first')}
                />{' '}
                {t('mkt.send.first')}
              </label>
              <label className="radio">
                <input
                  type="radio"
                  name={`${id}-occ`}
                  checked={occurrence === 'second'}
                  onChange={() => setOccurrence('second')}
                />{' '}
                {t('mkt.send.second')}
              </label>
            </div>
          ) : null}
          <p className="hint">{t('mkt.send.rules')}</p>
          <button
            type="submit"
            className="btn-primary"
            disabled={schedule.isPending || (when === 'later' && (!date || !time)) || (ambiguous && !occurrence)}
          >
            {t(maySend ? (when === 'now' ? 'mkt.send.submitNow' : 'mkt.send.submitLater') : 'mkt.send.submitApproval')}
          </button>
        </form>
      ) : (
        <div className="edsec">
          <h3>{t('mkt.send.state')}</h3>
          <dl className="mkt-envelope">
            {campaign.submittedAt ? (
              <div>
                <dt>{t('mkt.send.submittedAt')}</dt>
                <dd>{at(campaign.submittedAt)}</dd>
              </div>
            ) : null}
            {campaign.scheduledAt ? (
              <div>
                <dt>{t('mkt.send.scheduledAt')}</dt>
                <dd>{at(campaign.scheduledAt)}</dd>
              </div>
            ) : null}
            {campaign.startedAt ? (
              <div>
                <dt>{t('mkt.send.startedAt')}</dt>
                <dd>{at(campaign.startedAt)}</dd>
              </div>
            ) : null}
            {campaign.finishedAt ? (
              <div>
                <dt>{t('mkt.send.finishedAt')}</dt>
                <dd>{at(campaign.finishedAt)}</dd>
              </div>
            ) : null}
            {campaign.cancelledAt ? (
              <div>
                <dt>{t('mkt.send.cancelledAt')}</dt>
                <dd>{at(campaign.cancelledAt)}</dd>
              </div>
            ) : null}
          </dl>
          <div className="rowflex" style={{ gap: 8, flexWrap: 'wrap' }}>
            {campaign.status === 'awaiting_approval' && maySend ? (
              <button
                type="button"
                className="btn-primary"
                disabled={approve.isPending}
                onClick={() => approve.mutate()}
              >
                {t('mkt.send.approve')}
              </button>
            ) : null}
            {['awaiting_approval', 'scheduled', 'sending'].includes(campaign.status) && maySend ? (
              <button
                type="button"
                className="btn-secondary"
                disabled={cancel.isPending}
                onClick={() => cancel.mutate()}
              >
                {t('mkt.send.cancel')}
              </button>
            ) : null}
          </div>
        </div>
      )}
      {problem ? (
        <p className="field-error" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

import {
  type Locale,
  MARKETING_AUTOMATION_DAYS,
  MARKETING_LIMITS,
  MARKETING_PLACEHOLDERS,
  type MarketingAutomation,
  type MarketingAutomationChannel,
  type MarketingAutomationKind,
  type MarketingContent,
  type MarketingContentByLanguage,
  type MarketingCta,
  type MarketingSmsContentByLanguage,
  SUPPORTED_LOCALES,
} from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { useSubmitKey } from '../../lib/api/submit-key';
import { formatBusinessDate } from '../../lib/i18n/format';
import { Icon } from '../../ui/Icon';
import { useCan } from '../../lib/session/permissions';
import { SlideOver } from '../../ui/SlideOver';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { CtaPicker, ImagePicker } from './CampaignComposer';
import { marketingProblem } from './problem';
import {
  AUTOMATION_STATUS_PILL,
  useApplyAutomation,
  useAutomationPreview,
  useAutomationResults,
  useAutomations,
  useMarketingSms,
  useRefreshMarketing,
} from './queries';
import { ResultsTiles } from './ResultsView';
import { SmsComposerFields, smsSenderOk } from './SmsFields';

const EMPTY: MarketingContent = { subject: '', previewText: null, heading: null, body: '', buttonLabel: '' };
const CHANNELS: MarketingAutomationChannel[] = ['email', 'sms', 'email_or_sms'];
type Tab = 'edit' | 'preview' | 'results';

/**
 * The Automations tab (FEAT-026 P3; DR-177): a card per automation —
 * win-back and thank-you — with its switch, condition, channel and the last
 * 30 days; birthday and the gift card reminder are explained, not offered.
 * An automation opens in the side panel to edit (only while off), preview and
 * see its results. Switching on needs marketing.send, or goes for approval
 * when the approval step is on; the server decides.
 */
export function AutomationsTab() {
  const { t } = useTranslation();
  const automations = useAutomations();
  const [open, setOpen] = useState<{ kind: MarketingAutomationKind; tab: Tab } | null>(null);
  if (automations.isPending) return <LoadingState />;
  if (automations.isError) return <ErrorState error={automations.error} onRetry={() => void automations.refetch()} />;
  const chosen = open ? automations.data.items.find((a) => a.kind === open.kind) : undefined;
  return (
    <div className="mkt-automations">
      <div className="reportgrid">
        {automations.data.items.map((a) => (
          <AutomationCard key={a.kind} automation={a} onOpen={(tab) => setOpen({ kind: a.kind, tab })} />
        ))}
        <div className="card" data-automation="birthday">
          <h3>{t('mkt.auto.kind.birthday')}</h3>
          <p className="sub">{t('mkt.auto.birthdayNote')}</p>
        </div>
        <div className="card" data-automation="gift_card">
          <h3>{t('mkt.auto.kind.gift_card')}</h3>
          <p className="sub">{t('mkt.auto.giftCardNote')}</p>
        </div>
      </div>
      {open && chosen ? (
        <SlideOver label={t(`mkt.auto.kind.${chosen.kind}`)} onClose={() => setOpen(null)} light>
          <AutomationPanel automation={chosen} start={open.tab} onClose={() => setOpen(null)} />
        </SlideOver>
      ) : null}
    </div>
  );
}

function AutomationCard({ automation: a, onOpen }: { automation: MarketingAutomation; onOpen: (tab: Tab) => void }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  return (
    <div className="card" data-automation={a.kind}>
      <div className="rowflex" style={{ justifyContent: 'space-between', gap: 8 }}>
        <h3>{t(`mkt.auto.kind.${a.kind}`)}</h3>
        <span className={`pill ${AUTOMATION_STATUS_PILL[a.status]}`} data-status={a.status}>
          {t(`mkt.auto.status.${a.status}`)}
        </span>
      </div>
      <p className="sub">{t(`mkt.auto.condition.${a.kind}`, { count: a.days, start: a.windowStart })}</p>
      <p className="t-sm ink3">
        {t(`mkt.auto.channel.${a.channel}`)} · {t('mkt.auto.window', { start: a.windowStart, end: a.windowEnd })}
      </p>
      <p className="t-sm" data-testid={`mkt-auto-summary-${a.kind}`}>
        {t('mkt.auto.summary', { sent: a.summary.sent, reservations: a.summary.reservations })}
      </p>
      {a.lastRunDate ? (
        <p className="t-sm ink3">{t('mkt.auto.lastRun', { date: formatBusinessDate(a.lastRunDate, locale) })}</p>
      ) : null}
      <div className="rowflex" style={{ gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        <button type="button" className="btn-secondary" onClick={() => onOpen('edit')}>
          {t('mkt.auto.open')}
        </button>
        {a.version > 0 ? (
          <button type="button" className="btn-text" onClick={() => onOpen('results')}>
            {t('mkt.panel.tab.results')}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function AutomationPanel({
  automation,
  start,
  onClose,
}: {
  automation: MarketingAutomation;
  start: Tab;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>(automation.version === 0 ? 'edit' : start);
  const tabs: Tab[] = automation.version === 0 ? ['edit'] : ['edit', 'preview', 'results'];
  const name = t(`mkt.auto.kind.${automation.kind}`);
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{name}</span>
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
        <h2>{name}</h2>
        <p className="meta">{t(`mkt.auto.about.${automation.kind}`)}</p>
      </div>
      <div style={{ margin: '0 16px' }}>
        <SwitchRow automation={automation} />
        <div className="pivot" role="tablist" aria-label={t('mkt.auto.label')} style={{ marginBottom: 8 }}>
          {tabs.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              className={tab === k ? 'on' : undefined}
              onClick={() => setTab(k)}
            >
              {t(`mkt.auto.tab.${k}`)}
            </button>
          ))}
        </div>
      </div>
      {tab === 'edit' ? (
        <AutomationEditor automation={automation} />
      ) : tab === 'preview' ? (
        <AutomationPreview automation={automation} />
      ) : (
        <AutomationResults automation={automation} />
      )}
    </div>
  );
}

/** The switch: on, off, or approve; the server answers awaiting_approval when the user may not send. */
function SwitchRow({ automation: a }: { automation: MarketingAutomation }) {
  const { t } = useTranslation();
  const scope = useScope();
  const can = useCan();
  const refresh = useRefreshMarketing();
  const apply = useApplyAutomation();
  const [problem, setProblem] = useState<string | null>(null);
  const change = useMutation({
    mutationFn: (action: 'enable' | 'approve' | 'disable') =>
      api.switchMarketingAutomation(scope, a.kind, action, a.version),
    onSuccess: (saved) => {
      apply(saved);
      setProblem(null);
    },
    onError: (error) => setProblem(marketingProblem(error, t)),
    onSettled: refresh,
  });
  const mayEdit = can('marketing.edit');
  return (
    <div className="edsec" data-testid="mkt-auto-switch">
      <div className="rowflex" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <span className={`pill ${AUTOMATION_STATUS_PILL[a.status]}`}>{t(`mkt.auto.status.${a.status}`)}</span>
        {a.status === 'off' && mayEdit ? (
          <button
            type="button"
            className="btn-primary"
            disabled={a.version === 0 || change.isPending}
            onClick={() => change.mutate('enable')}
          >
            {t(can('marketing.send') ? 'mkt.auto.enable' : 'mkt.auto.submit')}
          </button>
        ) : null}
        {a.status === 'awaiting_approval' && can('marketing.send') ? (
          <button
            type="button"
            className="btn-primary"
            disabled={change.isPending}
            onClick={() => change.mutate('approve')}
          >
            {t('mkt.auto.approve')}
          </button>
        ) : null}
        {a.status !== 'off' && mayEdit ? (
          <button
            type="button"
            className="btn-secondary"
            disabled={change.isPending}
            onClick={() => change.mutate('disable')}
          >
            {t('mkt.auto.disable')}
          </button>
        ) : null}
      </div>
      {a.version === 0 ? <p className="hint">{t('mkt.auto.saveFirst')}</p> : null}
      {a.status === 'awaiting_approval' ? <p className="hint">{t('mkt.auto.awaiting')}</p> : null}
      {a.status === 'off' && a.version > 0 ? <p className="hint">{t('mkt.auto.fromNow')}</p> : null}
      {problem ? (
        <p className="field-error" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/** The editor: condition, send window, channel and the message, composed like a campaign. Only while off. */
function AutomationEditor({ automation: a }: { automation: MarketingAutomation }) {
  const { t } = useTranslation();
  const scope = useScope();
  const can = useCan();
  const { location } = useCurrent();
  const refresh = useRefreshMarketing();
  const apply = useApplyAutomation();
  const key = useSubmitKey();
  const id = useId();
  const smsSettings = useMarketingSms();
  const locked = a.status !== 'off' || !can('marketing.edit');
  const range = MARKETING_AUTOMATION_DAYS[a.kind];
  const [days, setDays] = useState(String(a.days));
  const [windowStart, setWindowStart] = useState(a.windowStart);
  const [windowEnd, setWindowEnd] = useState(a.windowEnd);
  const [channel, setChannel] = useState<MarketingAutomationChannel>(a.channel);
  const [defaultLanguage, setDefaultLanguage] = useState<Locale>(a.defaultLanguage);
  const [language, setLanguage] = useState<Locale>(a.defaultLanguage);
  const [content, setContent] = useState<MarketingContentByLanguage>(
    Object.keys(a.content).length ? a.content : { [a.defaultLanguage]: { ...EMPTY } },
  );
  const [smsSender, setSmsSender] = useState(a.sms?.sender ?? '');
  const [smsContent, setSmsContent] = useState<MarketingSmsContentByLanguage>(
    a.sms?.content ?? { [a.defaultLanguage]: { text: '' } },
  );
  const [imageAssetId, setImageAssetId] = useState<string | null>(a.imageAssetId);
  const [cta, setCta] = useState<MarketingCta>(a.cta);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const email = channel !== 'sms';
  const sms = channel !== 'email';
  const text = content[language];
  const edit = (patch: Partial<MarketingContent>) =>
    setContent((all) => ({ ...all, [language]: { ...(all[language] ?? EMPTY), ...patch } }));
  const dayCount = Number(days);
  const daysOk = Number.isInteger(dayCount) && dayCount >= range.min && dayCount <= range.max;
  const windowOk = windowStart < windowEnd;
  const main = content[defaultLanguage];
  const emailOk =
    !email ||
    (main !== undefined &&
      main.subject.trim() !== '' &&
      main.body.trim() !== '' &&
      main.buttonLabel.trim() !== '' &&
      (cta.kind === 'booking' || cta.id !== ''));
  const smsOk = !sms || ((smsContent[defaultLanguage]?.text.trim() ?? '') !== '' && smsSenderOk(smsSender));
  const ready = !locked && daysOk && windowOk && emailOk && smsOk;

  const save = useMutation({
    mutationFn: () => {
      const clean = Object.fromEntries(
        Object.entries(content)
          .filter(([, c]) => c && (c.subject.trim() || c.body.trim()))
          .map(([l, c]) => [
            l,
            {
              subject: c.subject.trim(),
              previewText: c.previewText?.trim() || null,
              heading: c.heading?.trim() || null,
              body: c.body.trim(),
              buttonLabel: c.buttonLabel.trim(),
            },
          ]),
      ) as MarketingContentByLanguage;
      const cleanSms = Object.fromEntries(
        Object.entries(smsContent)
          .filter(([, c]) => c && c.text.trim())
          .map(([l, c]) => [l, { text: c!.text.trim() }]),
      ) as MarketingSmsContentByLanguage;
      return api.updateMarketingAutomation(
        scope,
        a.kind,
        {
          channel,
          days: dayCount,
          windowStart,
          windowEnd,
          defaultLanguage,
          content: email ? clean : {},
          sms: sms ? { sender: smsSender.trim() || null, content: cleanSms } : null,
          imageAssetId: channel === 'sms' ? null : imageAssetId,
          cta: email ? cta : { kind: 'booking' },
          version: a.version,
        },
        { idempotencyKey: key.current() },
      );
    },
    onSuccess: (saved) => {
      apply(saved);
      key.renew();
      setProblem(null);
      setSaved(true);
    },
    onError: (error) => {
      key.renew();
      setSaved(false);
      setProblem(marketingProblem(error, t));
    },
    onSettled: refresh,
  });

  return (
    <form
      style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) key.once(() => save.mutateAsync());
      }}
    >
      <div className="pbody">
        {locked && a.status !== 'off' ? (
          <p className="alert" role="note">
            {t('mkt.auto.lockedOn')}
          </p>
        ) : null}
        <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="edsec">
            <h3>{t('mkt.auto.when')}</h3>
            <div className="field">
              <label htmlFor={`${id}-days`}>{t(`mkt.auto.days.${a.kind}`)}</label>
              <input
                id={`${id}-days`}
                type="number"
                inputMode="numeric"
                min={range.min}
                max={range.max}
                value={days}
                aria-invalid={!daysOk}
                onChange={(e) => setDays(e.target.value)}
              />
              <span className="hint">{t('mkt.auto.daysRange', { min: range.min, max: range.max })}</span>
            </div>
            <div className="rowflex" style={{ gap: 12, alignItems: 'flex-start' }}>
              <div className="field">
                <label htmlFor={`${id}-start`}>{t('mkt.auto.windowStart')}</label>
                <input
                  id={`${id}-start`}
                  type="time"
                  value={windowStart}
                  onChange={(e) => setWindowStart(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor={`${id}-end`}>{t('mkt.auto.windowEnd')}</label>
                <input
                  id={`${id}-end`}
                  type="time"
                  value={windowEnd}
                  aria-invalid={!windowOk}
                  onChange={(e) => setWindowEnd(e.target.value)}
                />
              </div>
            </div>
            <span className="hint">{t('mkt.auto.windowHint', { zone: location.timezone })}</span>
            {windowOk ? null : (
              <p className="field-error" role="alert">
                {t('mkt.auto.windowInvalid')}
              </p>
            )}
          </div>
          <div className="edsec">
            <div className="field" role="radiogroup" aria-label={t('mkt.channel.label')}>
              <span className="lbl">{t('mkt.channel.label')}</span>
              <div className="rowflex" style={{ gap: 6, flexWrap: 'wrap' }}>
                {CHANNELS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={channel === c}
                    className={`chip${channel === c ? ' on' : ''}`}
                    disabled={c !== 'email' && smsSettings.data?.available === false}
                    onClick={() => setChannel(c)}
                  >
                    {t(`mkt.auto.channel.${c}`)}
                  </button>
                ))}
              </div>
              {channel === 'email_or_sms' ? <span className="hint">{t('mkt.auto.emailOrSmsHint')}</span> : null}
            </div>
          </div>
          {email ? (
            <div className="edsec">
              <h3>{t('mkt.composer.content')}</h3>
              <div
                className="pivot"
                role="tablist"
                aria-label={t('mkt.composer.languages')}
                style={{ marginBottom: 10 }}
              >
                {SUPPORTED_LOCALES.map((l) => (
                  <button
                    key={l}
                    type="button"
                    role="tab"
                    aria-selected={language === l}
                    className={language === l ? 'on' : undefined}
                    onClick={() => setLanguage(l)}
                  >
                    {t(`language.${l}`)}
                    {content[l] ? ' ✓' : ''}
                  </button>
                ))}
              </div>
              {text ? (
                <>
                  <div className="field">
                    <label htmlFor={`${id}-subject`}>
                      {t('mkt.composer.subject')}
                      <span className="req">*</span>
                    </label>
                    <input
                      id={`${id}-subject`}
                      maxLength={MARKETING_LIMITS.subject}
                      value={text.subject}
                      onChange={(e) => edit({ subject: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`${id}-preview`}>{t('mkt.composer.previewText')}</label>
                    <input
                      id={`${id}-preview`}
                      maxLength={MARKETING_LIMITS.previewText}
                      value={text.previewText ?? ''}
                      onChange={(e) => edit({ previewText: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`${id}-heading`}>{t('mkt.composer.heading')}</label>
                    <input
                      id={`${id}-heading`}
                      maxLength={MARKETING_LIMITS.heading}
                      value={text.heading ?? ''}
                      onChange={(e) => edit({ heading: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`${id}-body`}>
                      {t('mkt.composer.body')}
                      <span className="req">*</span>
                    </label>
                    <textarea
                      id={`${id}-body`}
                      rows={8}
                      maxLength={MARKETING_LIMITS.body}
                      value={text.body}
                      onChange={(e) => edit({ body: e.target.value })}
                    />
                    <span className="hint">
                      {t('mkt.composer.placeholders', {
                        list: MARKETING_PLACEHOLDERS.map((p) => `{${p}}`).join(' · '),
                      })}
                    </span>
                  </div>
                  <div className="field">
                    <label htmlFor={`${id}-button`}>
                      {t('mkt.composer.buttonLabel')}
                      <span className="req">*</span>
                    </label>
                    <input
                      id={`${id}-button`}
                      maxLength={MARKETING_LIMITS.buttonLabel}
                      value={text.buttonLabel}
                      onChange={(e) => edit({ buttonLabel: e.target.value })}
                    />
                  </div>
                  {language !== defaultLanguage ? (
                    <div className="rowflex" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <button type="button" className="btn-secondary" onClick={() => setDefaultLanguage(language)}>
                        {t('mkt.composer.makeDefault')}
                      </button>
                      <button
                        type="button"
                        className="btn-text"
                        onClick={() =>
                          setContent((all) => {
                            const next = { ...all };
                            delete next[language];
                            return next;
                          })
                        }
                      >
                        {t('mkt.composer.removeLanguage')}
                      </button>
                    </div>
                  ) : (
                    <span className="pill neu">{t('mkt.composer.defaultLanguage')}</span>
                  )}
                </>
              ) : (
                <div className="empty">
                  <b>{t('mkt.composer.noText')}</b>
                  {t('mkt.composer.noTextBody')}
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ marginTop: 8 }}
                    onClick={() =>
                      setContent((all) => ({ ...all, [language]: { ...(all[defaultLanguage] ?? EMPTY) } }))
                    }
                  >
                    {t('mkt.composer.addLanguage')}
                  </button>
                </div>
              )}
            </div>
          ) : null}
          {sms ? (
            <SmsComposerFields
              sender={smsSender}
              onSender={setSmsSender}
              content={smsContent}
              onContent={setSmsContent}
              language={language}
              onLanguage={setLanguage}
              defaultLanguage={defaultLanguage}
              onDefaultLanguage={setDefaultLanguage}
              reachable={null}
            />
          ) : null}
          {email ? <ImagePicker value={imageAssetId} onChange={setImageAssetId} /> : null}
          {email ? <CtaPicker value={cta} onChange={setCta} canBrowse={can('marketing.edit')} /> : null}
        </fieldset>
        {saved ? (
          <p className="hint" role="status">
            {t('mkt.auto.saved')}
          </p>
        ) : null}
        {problem ? (
          <p className="field-error" role="alert">
            {problem}
          </p>
        ) : null}
      </div>
      {locked ? null : (
        <div className="pfoot">
          <button type="submit" className="btn-primary" disabled={!ready || save.isPending}>
            {t('mkt.composer.save')}
          </button>
        </div>
      )}
    </form>
  );
}

/** The message as the guest gets it, rendered by the server; the e-mail as its plain text (no HTML here). */
function AutomationPreview({ automation: a }: { automation: MarketingAutomation }) {
  const { t } = useTranslation();
  const both = a.channel === 'email_or_sms';
  const [channel, setChannel] = useState<'email' | 'sms'>(a.channel === 'sms' ? 'sms' : 'email');
  const languages = SUPPORTED_LOCALES.filter((l) => (channel === 'sms' ? a.sms?.content[l] : a.content[l]));
  const [language, setLanguage] = useState<Locale>(a.defaultLanguage);
  const preview = useAutomationPreview(a.kind, language, channel, true);
  return (
    <div className="pbody">
      <div className="rowflex" style={{ gap: 6, flexWrap: 'wrap' }}>
        {both
          ? (['email', 'sms'] as const).map((c) => (
              <button
                key={c}
                type="button"
                className={`chip${channel === c ? ' on' : ''}`}
                aria-pressed={channel === c}
                onClick={() => setChannel(c)}
              >
                {t(c === 'sms' ? 'mkt.channel.sms' : 'mkt.channel.email')}
              </button>
            ))
          : null}
        {languages.length > 1
          ? languages.map((l) => (
              <button
                key={l}
                type="button"
                className={`chip${language === l ? ' on' : ''}`}
                aria-pressed={language === l}
                onClick={() => setLanguage(l)}
              >
                {t(`language.${l}`)}
              </button>
            ))
          : null}
      </div>
      {preview.isPending ? (
        <LoadingState />
      ) : preview.isError ? (
        <ErrorState error={preview.error} onRetry={() => void preview.refetch()} />
      ) : preview.data.sms ? (
        <div className="edsec mkt-sms" data-testid="mkt-auto-preview-sms">
          <div className="mkt-sms-bubble" style={{ whiteSpace: 'pre-wrap' }}>
            {preview.data.sms.text}
          </div>
          <p className="hint">{t(preview.data.sms.stopReply ? 'mkt.sms.stopWorks' : 'mkt.sms.stopNamed')}</p>
        </div>
      ) : (
        <div className="edsec" data-testid="mkt-auto-preview-email">
          <dl className="mkt-envelope">
            <div>
              <dt>{t('mkt.composer.subject')}</dt>
              <dd>{preview.data.subject}</dd>
            </div>
          </dl>
          <div className="card" style={{ whiteSpace: 'pre-wrap' }}>
            {preview.data.text}
          </div>
          <p className="hint">{t('mkt.auto.previewNote')}</p>
        </div>
      )}
    </div>
  );
}

function AutomationResults({ automation: a }: { automation: MarketingAutomation }) {
  const { t } = useTranslation();
  const results = useAutomationResults(a.kind, true);
  return (
    <div className="pbody">
      <p className="sub">{t('mkt.auto.resultsSub')}</p>
      {results.isPending ? (
        <LoadingState />
      ) : results.isError ? (
        <ErrorState error={results.error} onRetry={() => void results.refetch()} />
      ) : (
        <ResultsTiles results={results.data} />
      )}
    </div>
  );
}

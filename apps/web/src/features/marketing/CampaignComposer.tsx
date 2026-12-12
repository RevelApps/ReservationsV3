import {
  type Locale,
  MARKETING_LIMITS,
  MARKETING_PLACEHOLDERS,
  type MarketingCampaign,
  type MarketingChannel,
  type MarketingContent,
  type MarketingContentByLanguage,
  type MarketingCta,
  type MarketingSmsContentByLanguage,
  SUPPORTED_LOCALES,
} from '@guestit/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { API_BASE } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { useSubmitKey } from '../../lib/api/submit-key';
import { useCan } from '../../lib/session/permissions';
import { useScope } from '../reservations/queries';
import { marketingProblem } from './problem';
import { useAudienceCount, useAudiences, useMarketingImages, useRefreshMarketing } from './queries';
import { SenderWarning } from './SenderWarning';
import { SmsComposerFields, smsSenderOk } from './SmsFields';

const EMPTY: MarketingContent = { subject: '', previewText: null, heading: null, body: '', buttonLabel: '' };

const CTA_LABEL: Record<MarketingCta['kind'], string> = {
  booking: 'mkt.cta.booking',
  offer: 'mkt.cta.offer',
  experience: 'mkt.cta.experience',
  gift_card: 'mkt.cta.gift_card',
};

/**
 * The composer (FEAT-026 § 4): a name, the audience with its live count, the
 * text per language (subject, preview text, heading, body and button label;
 * placeholders, no HTML), one image from the location's file storage and what
 * the button leads to — the booking page, or an offer, experience or gift card
 * chosen from what exists (read only here). The server renders it into the
 * fixed e-mail layout (FEAT-022). Saving keeps a draft; sending is the next step.
 * P2 (DR-176): the channel is chosen first — e-mail or SMS; an SMS is plain
 * text with a live counter and a cost estimate, and no image or button.
 */
export function CampaignComposer({
  campaign,
  onSaved,
}: {
  campaign: MarketingCampaign | null;
  onSaved: (campaign: MarketingCampaign) => void;
}) {
  const { t, i18n } = useTranslation();
  const scope = useScope();
  const can = useCan();
  const refresh = useRefreshMarketing();
  const key = useSubmitKey();
  const id = useId();
  const startLanguage = (campaign?.defaultLanguage ?? i18n.resolvedLanguage ?? 'nl') as Locale;
  const [name, setName] = useState(campaign?.name ?? '');
  const [audienceId, setAudienceId] = useState(campaign?.audienceId ?? '');
  const [defaultLanguage, setDefaultLanguage] = useState<Locale>(startLanguage);
  const [content, setContent] = useState<MarketingContentByLanguage>(
    campaign?.content ?? { [startLanguage]: { ...EMPTY } },
  );
  const [language, setLanguage] = useState<Locale>(startLanguage);
  const [imageAssetId, setImageAssetId] = useState<string | null>(campaign?.imageAssetId ?? null);
  const [cta, setCta] = useState<MarketingCta>(campaign?.cta ?? { kind: 'booking' });
  const [channel, setChannel] = useState<MarketingChannel>(campaign?.channel ?? 'email');
  const [smsSender, setSmsSender] = useState(campaign?.sms?.sender ?? '');
  const [smsContent, setSmsContent] = useState<MarketingSmsContentByLanguage>(
    campaign?.sms?.content ?? { [startLanguage]: { text: '' } },
  );
  const [problem, setProblem] = useState<string | null>(null);
  const audiences = useAudiences();
  const chosen = audiences.data?.items.find((a) => a.id === audienceId);
  const count = useAudienceCount(audiences.isSuccess ? (chosen?.filters ?? {}) : null, channel);
  const sms = channel === 'sms';
  const text = content[language];
  const edit = (patch: Partial<MarketingContent>) =>
    setContent((all) => ({ ...all, [language]: { ...(all[language] ?? EMPTY), ...patch } }));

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
      const body = {
        name: name.trim(),
        channel,
        audienceId: audienceId || null,
        defaultLanguage,
        // An SMS has its own text, no image and no button (the opt-out link is its only link).
        content: sms ? {} : clean,
        imageAssetId: sms ? null : imageAssetId,
        cta: sms ? ({ kind: 'booking' } as const) : cta,
        sms: sms ? { sender: smsSender.trim() || null, content: cleanSms } : null,
      };
      return campaign
        ? api.updateMarketingCampaign(
            scope,
            campaign.id,
            { ...body, version: campaign.version },
            { idempotencyKey: key.current() },
          )
        : api.createMarketingCampaign(scope, body, { idempotencyKey: key.current() });
    },
    onSuccess: (saved) => {
      key.renew();
      setProblem(null);
      onSaved(saved);
    },
    onError: (error) => {
      key.renew();
      setProblem(marketingProblem(error, t));
    },
    onSettled: refresh,
  });

  const main = content[defaultLanguage];
  const ready = sms
    ? name.trim() !== '' && (smsContent[defaultLanguage]?.text.trim() ?? '') !== '' && smsSenderOk(smsSender)
    : name.trim() !== '' &&
      main !== undefined &&
      main.subject.trim() !== '' &&
      main.body.trim() !== '' &&
      main.buttonLabel.trim() !== '' &&
      (cta.kind === 'booking' || cta.id !== '');

  return (
    <form
      style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) key.once(() => save.mutateAsync());
      }}
    >
      <div className="pbody">
        {sms ? null : <SenderWarning />}
        <div className="edsec">
          <h3>{t('mkt.composer.basics')}</h3>
          <div className="field" role="radiogroup" aria-label={t('mkt.channel.label')}>
            <span className="lbl">{t('mkt.channel.label')}</span>
            <div className="rowflex" style={{ gap: 6 }}>
              {(['email', 'sms'] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={channel === c}
                  className={`chip${channel === c ? ' on' : ''}`}
                  onClick={() => setChannel(c)}
                >
                  {t(c === 'email' ? 'mkt.channel.email' : 'mkt.channel.sms')}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <label htmlFor={`${id}-name`}>
              {t('mkt.composer.name')}
              <span className="req">*</span>
            </label>
            <input
              id={`${id}-name`}
              maxLength={MARKETING_LIMITS.name}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <span className="hint">{t('mkt.composer.nameHint')}</span>
          </div>
          <div className="field">
            <label htmlFor={`${id}-audience`}>{t('mkt.composer.audience')}</label>
            <select id={`${id}-audience`} value={audienceId} onChange={(e) => setAudienceId(e.target.value)}>
              <option value="">{t('mkt.composer.everyone')}</option>
              {(audiences.data?.items ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <p className="hint" role="status" aria-live="polite" data-testid="mkt-count">
              {count.data
                ? t(sms ? 'mkt.count.lineSms' : 'mkt.count.line', {
                    reachable: count.data.reachable,
                    matched: count.data.matched,
                    noNumber: count.data.leftOut.noAddress,
                  })
                : t('mkt.count.loading')}
            </p>
          </div>
        </div>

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
            reachable={count.data?.reachable ?? null}
          />
        ) : null}

        {sms ? null : (
          <div className="edsec">
            <h3>{t('mkt.composer.content')}</h3>
            <div className="pivot" role="tablist" aria-label={t('mkt.composer.languages')} style={{ marginBottom: 10 }}>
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
                  <span className="hint">{t('mkt.composer.previewTextHint')}</span>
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
                <div className="rowflex" style={{ gap: 8, flexWrap: 'wrap' }}>
                  {language !== defaultLanguage ? (
                    <>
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
                    </>
                  ) : (
                    <span className="pill neu">{t('mkt.composer.defaultLanguage')}</span>
                  )}
                </div>
              </>
            ) : (
              <div className="empty">
                <b>{t('mkt.composer.noText')}</b>
                {t('mkt.composer.noTextBody')}
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ marginTop: 8 }}
                  onClick={() => setContent((all) => ({ ...all, [language]: { ...(all[defaultLanguage] ?? EMPTY) } }))}
                >
                  {t('mkt.composer.addLanguage')}
                </button>
              </div>
            )}
          </div>
        )}

        {sms ? null : <ImagePicker value={imageAssetId} onChange={setImageAssetId} />}

        {sms ? null : <CtaPicker value={cta} onChange={setCta} canBrowse={can('marketing.edit')} />}

        {problem ? (
          <p className="field-error" role="alert">
            {problem}
          </p>
        ) : null}
      </div>
      <div className="pfoot">
        <button type="submit" className="btn-primary" disabled={!ready || save.isPending}>
          {t(campaign ? 'mkt.composer.save' : 'mkt.composer.create')}
        </button>
      </div>
    </form>
  );
}

/** One image from the location's file storage (FEAT-026 § 4), uploaded and scanned like every image. */
export function ImagePicker({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const { t } = useTranslation();
  const scope = useScope();
  const images = useMarketingImages(true);
  const refresh = useRefreshMarketing();
  const file = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: (blob: Blob) => api.uploadMarketingImage(scope, blob),
    onSuccess: (result) => {
      setProblem(null);
      onChange(result.asset.id);
    },
    onError: (error) => setProblem(marketingProblem(error, t)),
    onSettled: refresh,
  });
  const clean = (images.data?.items ?? []).filter((i) => i.scanStatus === 'clean');
  const src = (assetId: string) =>
    `${API_BASE}/orgs/${encodeURIComponent(scope.organisationId)}/locations/${encodeURIComponent(scope.locationId)}/marketing/images/${encodeURIComponent(assetId)}/content`;
  return (
    <div className="edsec">
      <h3>{t('mkt.image.title')}</h3>
      <p className="sub">{t('mkt.image.sub')}</p>
      <div className="rowflex" role="radiogroup" aria-label={t('mkt.image.title')} style={{ flexWrap: 'wrap', gap: 8 }}>
        <button
          type="button"
          role="radio"
          aria-checked={value === null}
          className={`chip${value === null ? ' on' : ''}`}
          onClick={() => onChange(null)}
        >
          {t('mkt.image.none')}
        </button>
        {clean.map((image, index) => (
          <button
            key={image.id}
            type="button"
            role="radio"
            aria-checked={value === image.id}
            aria-label={t('mkt.image.option', { n: index + 1 })}
            className={`mkt-thumb${value === image.id ? ' on' : ''}`}
            onClick={() => onChange(image.id)}
          >
            <img src={src(image.id)} alt="" width={72} height={48} loading="lazy" />
          </button>
        ))}
      </div>
      <input
        ref={file}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          if (chosen) upload.mutate(chosen);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        className="btn-secondary"
        style={{ marginTop: 8 }}
        disabled={upload.isPending}
        onClick={() => file.current?.click()}
      >
        {t('mkt.image.upload')}
      </button>
      {problem ? (
        <p className="field-error" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/** What the button leads to (FEAT-026 § 4): the booking page, or an offer, experience or gift card (read only). */
export function CtaPicker({
  value,
  onChange,
  canBrowse,
}: {
  value: MarketingCta;
  onChange: (cta: MarketingCta) => void;
  canBrowse: boolean;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const id = useId();
  const kind = value.kind;
  // The lists are read only here; a list the user may not read simply stays empty (the server checks the id).
  const options = useQuery({
    queryKey: ['marketing', scope.locationId, 'cta', kind],
    enabled: canBrowse && kind !== 'booking',
    retry: false,
    queryFn: async (): Promise<{ id: string; name: string }[]> => {
      if (kind === 'offer') return (await api.offers(scope)).items.filter((o) => !o.archived && o.enabledHere);
      if (kind === 'experience')
        return (await api.bookingExperiences(scope)).items.filter((x) => x.status === 'active');
      return (await api.giftCardProducts(scope)).items.filter((p) => p.active);
    },
  });
  return (
    <div className="edsec">
      <h3>{t('mkt.cta.title')}</h3>
      <p className="sub">{t('mkt.cta.sub')}</p>
      <div className="field">
        <label htmlFor={`${id}-kind`}>{t('mkt.cta.kind')}</label>
        <select
          id={`${id}-kind`}
          value={kind}
          onChange={(e) => {
            const next = e.target.value as MarketingCta['kind'];
            onChange(next === 'booking' ? { kind: 'booking' } : { kind: next, id: '' });
          }}
        >
          {(Object.keys(CTA_LABEL) as MarketingCta['kind'][]).map((k) => (
            <option key={k} value={k}>
              {t(CTA_LABEL[k])}
            </option>
          ))}
        </select>
      </div>
      {value.kind !== 'booking' ? (
        <div className="field" style={{ margin: 0 }}>
          <label htmlFor={`${id}-item`}>
            {t('mkt.cta.item')}
            <span className="req">*</span>
          </label>
          <select
            id={`${id}-item`}
            value={value.id}
            onChange={(e) => onChange({ kind: value.kind, id: e.target.value })}
          >
            <option value="">{t('mkt.cta.choose')}</option>
            {(options.data ?? []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
    </div>
  );
}

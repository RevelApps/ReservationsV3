import { type Locale, type WidgetDesign } from '@guestit/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { SettingRow, Switch } from './controls';
import type { useWidgetAssets } from './useWidgetAssets';
import { WidgetImageField } from './WidgetImageField';

const HTTPS = /^https:\/\/[^\s"'<>]+$/;

interface CardProps {
  design: WidgetDesign;
  set: (patch: Partial<WidgetDesign>) => void;
  language: Locale;
  /** Focusing a field shows the e-mail in the preview (prototype `wedMailTab`). */
  onFocus: () => void;
}

/**
 * The confirmation e-mail's own words (FEAT-022 AC-3; FEAT-024 DR-161 ao):
 * the heading and the opening line under it, per language; empty gives the
 * standard. The booking details and the Change and Cancel buttons are always
 * there. Saved with the widget draft and published with it.
 */
export function EmailTextsCard({ design, set, language, onFocus }: CardProps) {
  const { t, i18n } = useTranslation();
  const { location } = useCurrent();
  const standard = i18n.getFixedT(language);
  const email = design.email;
  return (
    <div className="card">
      <h3>{t('settings.wed.email.title')}</h3>
      <p className="sub">{t('settings.wed.email.sub')}</p>
      <label className="field">
        <span>{t('settings.wed.email.heading')}</span>
        <input
          lang={language}
          value={email.heading[language] ?? ''}
          maxLength={60}
          placeholder={standard('settings.widgetEditor.email.standardHeading')}
          onFocus={onFocus}
          onChange={(e) => set({ email: { ...email, heading: { ...email.heading, [language]: e.target.value } } })}
        />
      </label>
      <label className="field">
        <span>{t('settings.wed.email.intro')}</span>
        <textarea
          lang={language}
          rows={3}
          value={email.intro[language] ?? ''}
          maxLength={280}
          placeholder={standard('settings.wed.email.introPlaceholder', { name: location.name })}
          onFocus={onFocus}
          onChange={(e) => set({ email: { ...email, intro: { ...email.intro, [language]: e.target.value } } })}
        />
      </label>
      <p className="sub">
        {t('settings.widgetEditor.email.body')}{' '}
        <Link to={`/l/${location.id}/settings/emails`}>{t('settings.widgetEditor.email.bodyLink')}</Link>
      </p>
    </div>
  );
}

/**
 * The promotion card in the confirmation e-mail (FEAT-022 AC-4): shown only
 * when switched on and complete. The Change and Cancel buttons cannot be
 * switched off.
 */
export function EmailPromotionCard({
  design,
  set,
  language,
  assets,
  onFocus,
}: CardProps & { assets: ReturnType<typeof useWidgetAssets> }) {
  const { t } = useTranslation();
  const email = design.email;
  const promotion = email.promotion;
  const setPromotion = (patch: Partial<typeof promotion>) =>
    set({ email: { ...email, promotion: { ...promotion, ...patch } } });
  const perLanguage = (field: 'title' | 'text' | 'button', value: string) =>
    setPromotion({ [field]: { ...promotion[field], [language]: value } });
  const pick = (values: Partial<Record<Locale, string>>) => values[language]?.trim() || values.nl?.trim() || '';
  const incomplete = promotion.enabled && (!promotion.url || !pick(promotion.title) || !pick(promotion.button));
  return (
    <div className="card">
      <h3>{t('settings.wed.promotion.title')}</h3>
      <p className="sub">{t('settings.wed.promotion.sub')}</p>
      <SettingRow first title={t('settings.widgetEditor.email.promotionOn')}>
        <Switch
          label={t('settings.widgetEditor.email.promotionOn')}
          checked={promotion.enabled}
          onChange={(enabled) => {
            onFocus();
            setPromotion({ enabled });
          }}
        />
      </SettingRow>
      {promotion.enabled ? (
        <>
          <WidgetImageField
            label={t('settings.widgetEditor.email.promotionPhoto')}
            value={promotion.photo}
            assets={assets}
            onChange={(photo) => setPromotion({ photo })}
          />
          <label className="field">
            <span>{t('settings.widgetEditor.email.promotionTitle')}</span>
            <input
              lang={language}
              value={promotion.title[language] ?? ''}
              maxLength={80}
              onFocus={onFocus}
              onChange={(e) => perLanguage('title', e.target.value)}
            />
          </label>
          <label className="field">
            <span>{t('settings.widgetEditor.email.promotionText')}</span>
            <textarea
              lang={language}
              rows={3}
              value={promotion.text[language] ?? ''}
              maxLength={300}
              onFocus={onFocus}
              onChange={(e) => perLanguage('text', e.target.value)}
            />
          </label>
          <label className="field">
            <span>{t('settings.widgetEditor.email.promotionButton')}</span>
            <input
              lang={language}
              value={promotion.button[language] ?? ''}
              maxLength={40}
              onFocus={onFocus}
              onChange={(e) => perLanguage('button', e.target.value)}
            />
          </label>
          <UrlField value={promotion.url} onChange={(url) => setPromotion({ url })} onFocus={onFocus} />
          {incomplete ? (
            <p className="sub" role="note">
              {t('settings.widgetEditor.email.incomplete')}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * The card's address: typed freely, saved only when it is an https address
 * (or empty); anything else is marked and kept out of the draft, as the
 * colour fields do.
 */
function UrlField({
  value,
  onChange,
  onFocus,
}: {
  value: string | null;
  onChange: (url: string | null) => void;
  onFocus: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(value ?? '');
  const trimmed = text.trim();
  const bad = trimmed !== '' && !HTTPS.test(trimmed);
  return (
    <>
      <label className="field">
        <span>{t('settings.widgetEditor.email.promotionUrl')}</span>
        <input
          type="url"
          inputMode="url"
          value={text}
          maxLength={500}
          placeholder="https://"
          onFocus={onFocus}
          aria-invalid={bad || undefined}
          onChange={(e) => {
            setText(e.target.value);
            const next = e.target.value.trim();
            if (next === '') onChange(null);
            else if (HTTPS.test(next)) onChange(next);
          }}
        />
      </label>
      {bad ? (
        <p className="field-error" role="alert">
          {t('settings.widgetEditor.email.urlBad')}
        </p>
      ) : null}
    </>
  );
}

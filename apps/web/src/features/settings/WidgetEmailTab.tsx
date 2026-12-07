import { type Locale, SUPPORTED_LOCALES, type WidgetDesign } from '@guestit/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useCurrent } from '../../app/LocationContext';
import { SettingRow, Switch } from './controls';
import type { useWidgetAssets } from './useWidgetAssets';
import { WidgetImageField } from './WidgetImageField';

const HTTPS = /^https:\/\/[^\s"'<>]+$/;

/**
 * The confirmation e-mail's own settings (FEAT-022; register DR-147,
 * DR-159): its logo apart from the widget's (AC-1), the heading per
 * language (empty = the standard one, AC-3) and the promotion card (shown
 * only when switched on and complete, AC-4). Colours and font are the
 * widget's; the Change and Cancel buttons are always there. Saved with the
 * widget draft and published with it.
 */
export function WidgetEmailTab({
  design,
  set,
  language,
  onLanguage,
  assets,
}: {
  design: WidgetDesign;
  set: (patch: Partial<WidgetDesign>) => void;
  language: Locale;
  onLanguage: (language: Locale) => void;
  assets: ReturnType<typeof useWidgetAssets>;
}) {
  const { t, i18n } = useTranslation();
  const { location } = useCurrent();
  const standard = i18n.getFixedT(language);
  const email = design.email;
  const logo = email.logo;
  const promotion = email.promotion;
  const setEmail = (patch: Partial<WidgetDesign['email']>) => set({ email: { ...email, ...patch } });
  const setLogo = (patch: Partial<typeof logo>) => setEmail({ logo: { ...logo, ...patch } });
  const setPromotion = (patch: Partial<typeof promotion>) => setEmail({ promotion: { ...promotion, ...patch } });
  const perLanguage = (field: 'title' | 'text' | 'button', value: string) =>
    setPromotion({ [field]: { ...promotion[field], [language]: value } });
  const pick = (values: Partial<Record<Locale, string>>) => values[language]?.trim() || values.nl?.trim() || '';
  const incomplete = promotion.enabled && (!promotion.url || !pick(promotion.title) || !pick(promotion.button));

  return (
    <>
      <p className="sub wde-email-note">{t('settings.widgetEditor.email.note')}</p>
      <div className="edsec">
        <h3>{t('settings.widgetEditor.email.logo')}</h3>
        <WidgetImageField
          label={t('settings.widgetEditor.email.logoImage')}
          value={logo.image}
          assets={assets}
          onChange={(image) => setLogo({ image })}
        />
        <SettingRow first title={t('settings.widgetEditor.email.logoHeight')}>
          <span className="wde-range">
            <input
              type="range"
              min={24}
              max={96}
              step={2}
              value={logo.height}
              aria-label={t('settings.widgetEditor.email.logoHeight')}
              onChange={(e) => setLogo({ height: Number(e.target.value) })}
            />
            <output>{logo.height} px</output>
          </span>
        </SettingRow>
        <SettingRow title={t('settings.widgetEditor.email.logoBackground')}>
          <span className="wde-colour">
            <input
              type="color"
              aria-label={t('settings.widgetEditor.email.logoBackground')}
              value={logo.background ?? '#ffffff'}
              onChange={(e) => setLogo({ background: e.target.value.toUpperCase() })}
            />
            {logo.background ? (
              <button type="button" className="btn-quiet" onClick={() => setLogo({ background: null })}>
                {t('settings.widgetEditor.email.noBackground')}
              </button>
            ) : (
              <span className="sub">{t('settings.widgetEditor.email.noBackground')}</span>
            )}
          </span>
        </SettingRow>
        <SettingRow title={t('settings.widgetEditor.logo.bar')}>
          <Switch label={t('settings.widgetEditor.logo.bar')} checked={logo.bar} onChange={(bar) => setLogo({ bar })} />
        </SettingRow>
        <SettingRow title={t('settings.widgetEditor.logo.centred')}>
          <Switch
            label={t('settings.widgetEditor.logo.centred')}
            checked={logo.centred}
            onChange={(centred) => setLogo({ centred })}
          />
        </SettingRow>
      </div>

      <div className="edsec">
        <h3>{t('settings.widgetEditor.email.texts')}</h3>
        <span className="seg" role="group" aria-label={t('settings.widgetEditor.texts.language')}>
          {SUPPORTED_LOCALES.map((locale) => (
            <button key={locale} type="button" aria-pressed={language === locale} onClick={() => onLanguage(locale)}>
              {t(`language.${locale}`)}
            </button>
          ))}
        </span>
        <label className="field">
          <span>{t('settings.widgetEditor.email.heading')}</span>
          <input
            lang={language}
            value={email.heading[language] ?? ''}
            maxLength={80}
            placeholder={standard('settings.widgetEditor.email.standardHeading')}
            onChange={(e) => setEmail({ heading: { ...email.heading, [language]: e.target.value } })}
          />
        </label>
        <p className="sub">
          {t('settings.widgetEditor.email.body')}{' '}
          <Link to={`/l/${location.id}/settings/emails`}>{t('settings.widgetEditor.email.bodyLink')}</Link>
        </p>
      </div>

      <div className="edsec">
        <h3>{t('settings.widgetEditor.email.promotion')}</h3>
        <SettingRow first title={t('settings.widgetEditor.email.promotionOn')}>
          <Switch
            label={t('settings.widgetEditor.email.promotionOn')}
            checked={promotion.enabled}
            onChange={(enabled) => setPromotion({ enabled })}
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
                onChange={(e) => perLanguage('text', e.target.value)}
              />
            </label>
            <label className="field">
              <span>{t('settings.widgetEditor.email.promotionButton')}</span>
              <input
                lang={language}
                value={promotion.button[language] ?? ''}
                maxLength={40}
                onChange={(e) => perLanguage('button', e.target.value)}
              />
            </label>
            <UrlField value={promotion.url} onChange={(url) => setPromotion({ url })} />
            {incomplete ? (
              <p className="sub" role="note">
                {t('settings.widgetEditor.email.incomplete')}
              </p>
            ) : null}
          </>
        ) : null}
      </div>
    </>
  );
}

/**
 * The card's address: typed freely, saved only when it is an https address
 * (or empty); anything else is marked and kept out of the draft, as the
 * colour fields do.
 */
function UrlField({ value, onChange }: { value: string | null; onChange: (url: string | null) => void }) {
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

import { type Locale, SUPPORTED_LOCALES } from '@guestit/contracts';
import { useTranslation } from 'react-i18next';
import { uiLocale } from '../lib/session/browser-memory';

interface Props {
  /** Called after the UI switched; signed-in screens save the choice for the user (PUT /auth/locale). */
  onChange?: (locale: Locale) => void;
  /** Show the language codes (NL · EN · DE · FR) at every width: the guest pages and sign-in (FEAT-019). */
  codes?: boolean;
  /** False in the widget editor's preview (FEAT-021): the choice stays in the preview and is not remembered. */
  remember?: boolean;
}

function useChoose(onChange?: (locale: Locale) => void, remember = true) {
  const { i18n } = useTranslation();
  return (locale: Locale) => {
    if (i18n.resolvedLanguage === locale) return;
    void i18n.changeLanguage(locale);
    if (remember) uiLocale.set(locale);
    onChange?.(locale);
  };
}

/**
 * The four languages as items of the user menu (FEAT-019 item 1): each name in
 * its own language; choosing one re-renders in place, so the screen, an open
 * panel and unsaved input stay.
 */
export function LanguageMenuItems({ onChange }: Pick<Props, 'onChange'>) {
  const { t, i18n } = useTranslation();
  const choose = useChoose(onChange);
  return (
    <>
      <div className="menu-label" role="presentation">
        {t('language.label')}
      </div>
      {SUPPORTED_LOCALES.map((locale) => (
        <button
          key={locale}
          type="button"
          role="menuitemradio"
          lang={locale}
          aria-checked={i18n.resolvedLanguage === locale}
          onClick={() => choose(locale)}
        >
          {t(`language.${locale}`)}
        </button>
      ))}
    </>
  );
}

/**
 * Switches the UI language in place (acceptance 6): only text re-renders;
 * no component is remounted, so unsaved form input stays. In the top
 * bar of a tablet or phone it shows the language code (register DR-70, DR-123).
 */
export function LanguageSwitch({ onChange, codes = false, remember = true }: Props) {
  const { t, i18n } = useTranslation();
  const choose = useChoose(onChange, remember);
  return (
    <div role="group" aria-label={t('language.label')} className={codes ? 'seg lang-codes' : 'seg'}>
      {SUPPORTED_LOCALES.map((locale) => (
        <button
          key={locale}
          type="button"
          lang={locale}
          aria-pressed={i18n.resolvedLanguage === locale}
          aria-label={t(`language.${locale}`)}
          onClick={() => choose(locale)}
        >
          {/* The full name, or the code on a narrow screen (register DR-70); the label stays the full name. */}
          <span className="lang-full" aria-hidden="true">
            {t(`language.${locale}`)}
          </span>
          <span className="lang-short" aria-hidden="true">
            {locale.toUpperCase()}
          </span>
        </button>
      ))}
    </div>
  );
}

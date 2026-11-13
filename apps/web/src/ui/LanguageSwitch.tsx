import { type Locale, SUPPORTED_LOCALES } from '@guestit/contracts';
import { useTranslation } from 'react-i18next';
import { uiLocale } from '../lib/session/browser-memory';

interface Props {
  /** Called after the UI switched; signed-in screens save the choice for the user (PUT /auth/locale). */
  onChange?: (locale: Locale) => void;
}

/**
 * Switches the UI language in place (acceptance 6): only text re-renders;
 * no component is remounted, so unsaved form input stays.
 */
export function LanguageSwitch({ onChange }: Props) {
  const { t, i18n } = useTranslation();
  return (
    <div role="group" aria-label={t('language.label')} className="seg">
      {SUPPORTED_LOCALES.map((locale) => (
        <button
          key={locale}
          type="button"
          lang={locale}
          aria-pressed={i18n.resolvedLanguage === locale}
          onClick={() => {
            if (i18n.resolvedLanguage === locale) return;
            void i18n.changeLanguage(locale);
            uiLocale.set(locale);
            onChange?.(locale);
          }}
        >
          {t(`language.${locale}`)}
        </button>
      ))}
    </div>
  );
}

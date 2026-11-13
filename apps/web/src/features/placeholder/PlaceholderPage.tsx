import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageSwitch } from '../../ui/LanguageSwitch';

/**
 * Public booking placeholder (block B01): proves the locale pipeline of the
 * public entry point. Replaced by the booking flow in block B37.
 */
export function PlaceholderPage() {
  const { t, i18n } = useTranslation();

  useEffect(() => {
    document.title = t('app.documentTitle');
  }, [t, i18n.resolvedLanguage]);

  return (
    <main>
      <p>{t('app.productName')}</p>
      <h1>{t('placeholder.publicTitle')}</h1>
      <p>{t('placeholder.publicBody')}</p>
      <LanguageSwitch />
    </main>
  );
}

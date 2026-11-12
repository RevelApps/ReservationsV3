import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageSwitch } from '../../ui/LanguageSwitch';

interface Props {
  variant: 'staff' | 'public';
}

/**
 * Block B01 placeholder: proves the locale pipeline in both languages.
 * Replaced by the real shell in block B16 (staff) and block B37 (public).
 */
export function PlaceholderPage({ variant }: Props) {
  const { t, i18n } = useTranslation();

  useEffect(() => {
    document.title = t('app.documentTitle');
  }, [t, i18n.resolvedLanguage]);

  return (
    <main>
      <p>{t('app.productName')}</p>
      <h1>{t(variant === 'staff' ? 'placeholder.staffTitle' : 'placeholder.publicTitle')}</h1>
      <p>{t(variant === 'staff' ? 'placeholder.staffBody' : 'placeholder.publicBody')}</p>
      <LanguageSwitch />
    </main>
  );
}

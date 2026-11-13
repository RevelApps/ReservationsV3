import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

/** Unknown page, or a location outside the user's reach (answered the same way, like the API's 404). */
export function NotFoundPage() {
  const { t } = useTranslation();
  useEffect(() => {
    document.title = `${t('notFound.title')} · ${t('app.documentTitle')}`;
  }, [t]);
  return (
    <main className="state" id="main">
      <h1>{t('notFound.title')}</h1>
      <p>{t('notFound.body')}</p>
      <Link className="btn" to="/">
        {t('notFound.home')}
      </Link>
    </main>
  );
}

/** HQ and Guestit Admin areas: signed-in placeholders until their blocks (B25, B26). */
export function AreaPlaceholder({ area }: { area: 'org' | 'admin' }) {
  const { t } = useTranslation();
  useEffect(() => {
    document.title = `${t(`placeholder.${area}Title`)} · ${t('app.documentTitle')}`;
  }, [t, area]);
  return (
    <main className="state" id="main">
      <h1>{t(`placeholder.${area}Title`)}</h1>
      <p>{t(`placeholder.${area}Body`)}</p>
      <Link className="btn" to="/">
        {t('notFound.home')}
      </Link>
    </main>
  );
}

import { useMutation } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { ApiError } from '../../lib/api/client';
import { uiLocale } from '../../lib/session/browser-memory';
import { LoadingState } from '../../ui/States';
import { publicApi } from './api';
import { PublicShell } from './PublicShell';

/**
 * The unsubscribe page, /unsubscribe/<token> (FEAT-026 § 7; DR-166): the
 * link in every campaign e-mail. One click is enough: the page unsubscribes
 * as it opens (the same POST mail clients send for the one-click header,
 * RFC 8058) and says so. It stops the marketing e-mail of the whole
 * organisation; booking e-mails keep coming. Repeating it changes nothing.
 * An unknown link reads as not found.
 */
export function UnsubscribePage() {
  const { t, i18n } = useTranslation();
  const { token = '' } = useParams();
  const unsubscribe = useMutation({ mutationFn: () => publicApi.unsubscribe(token), retry: false });
  const { mutate } = unsubscribe;
  useEffect(() => {
    mutate();
  }, [mutate]);
  const language = unsubscribe.data?.language;
  useEffect(() => {
    if (language && !uiLocale.get() && i18n.resolvedLanguage !== language) void i18n.changeLanguage(language);
  }, [language, i18n]);
  useEffect(() => {
    document.title = t('pub.unsubscribe.documentTitle');
  }, [t]);

  if (unsubscribe.isError) {
    const missing = unsubscribe.error instanceof ApiError && unsubscribe.error.status === 404;
    return (
      <PublicShell>
        <div className="pub-state" role={missing ? undefined : 'alert'}>
          {missing ? (
            <>
              <h1>{t('pub.unsubscribe.invalid.title')}</h1>
              <p>{t('pub.unsubscribe.invalid.body')}</p>
            </>
          ) : (
            <>
              <h1>{t('pub.loadFailed')}</h1>
              <button type="button" className="pub-cta" onClick={() => unsubscribe.mutate()}>
                {t('pub.retry')}
              </button>
            </>
          )}
        </div>
      </PublicShell>
    );
  }
  if (!unsubscribe.data)
    return (
      <PublicShell>
        <LoadingState label={t('pub.unsubscribe.working')} />
      </PublicShell>
    );
  const { restaurant } = unsubscribe.data;
  return (
    <PublicShell location={{ name: restaurant, town: '' }}>
      <div className="pub-flow pub-unsubscribe" data-state="unsubscribed">
        <h1>{t('pub.unsubscribe.title')}</h1>
        <p role="status">{t('pub.unsubscribe.body', { restaurant })}</p>
        <p className="pub-hint">{t('pub.unsubscribe.bookings')}</p>
        <p className="pub-hint">{t('pub.unsubscribe.again', { restaurant })}</p>
      </div>
    </PublicShell>
  );
}

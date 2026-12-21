import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { ApiError } from '../../lib/api/client';
import { uiLocale } from '../../lib/session/browser-memory';
import { LoadingState } from '../../ui/States';
import { publicApi } from './api';
import { PublicShell } from './PublicShell';

/**
 * The unsubscribe page, /unsubscribe/<token> (FEAT-026 § 7; DR-166; DR-175 i,
 * changed 2026-12-12): the link in every campaign message. Opening the page
 * only shows it — the restaurant, the masked address and a confirm button —
 * because link scanners in mail filters open every link by themselves. The
 * button sends the same POST mail clients send for the one-click header
 * (RFC 8058). It stops the marketing messages of the whole organisation;
 * booking messages keep coming. Repeating it changes nothing. An unknown link
 * reads as not found. FEAT-026 P2 (DR-176): the short link /u/<token> of a
 * campaign SMS opens the same page. Product owner decision 2026-12-12 (DR-176
 * question 2): it withdraws marketing SMS only, so the page says that text
 * messages about the guest's own reservations keep coming (a STOP reply, by
 * contrast, stops every SMS from the shared number).
 */
export function UnsubscribePage() {
  const { t, i18n } = useTranslation();
  const { token = '' } = useParams();
  const state = useQuery({
    queryKey: ['public', 'unsubscribe', token],
    queryFn: () => publicApi.unsubscribeState(token),
    retry: false,
  });
  const unsubscribe = useMutation({ mutationFn: () => publicApi.unsubscribe(token), retry: false });
  const language = unsubscribe.data?.language ?? state.data?.language;
  useEffect(() => {
    if (language && !uiLocale.get() && i18n.resolvedLanguage !== language) void i18n.changeLanguage(language);
  }, [language, i18n]);
  useEffect(() => {
    document.title = t('pub.unsubscribe.documentTitle');
  }, [t]);

  const failure = state.error ?? unsubscribe.error;
  if (failure) {
    const missing = failure instanceof ApiError && failure.status === 404;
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
              <button
                type="button"
                className="pub-cta"
                onClick={() => (state.error ? void state.refetch() : unsubscribe.mutate())}
              >
                {t('pub.retry')}
              </button>
            </>
          )}
        </div>
      </PublicShell>
    );
  }
  if (!state.data)
    return (
      <PublicShell>
        <LoadingState label={t('pub.unsubscribe.loading')} />
      </PublicShell>
    );
  const page = unsubscribe.data ?? state.data;
  const { restaurant, addressMasked } = page;
  const sms = page.channel === 'sms';
  if (page.state === 'unsubscribed') {
    return (
      <PublicShell location={{ name: restaurant, town: '' }}>
        <div className="pub-flow pub-unsubscribe" data-state="unsubscribed">
          <h1>{t('pub.unsubscribe.title')}</h1>
          <p role="status">{t(sms ? 'pub.unsubscribe.sms.body' : 'pub.unsubscribe.body', { restaurant })}</p>
          <p className="pub-hint">{t(sms ? 'pub.unsubscribe.sms.bookings' : 'pub.unsubscribe.bookings')}</p>
          <p className="pub-hint">{t('pub.unsubscribe.again', { restaurant })}</p>
        </div>
      </PublicShell>
    );
  }
  return (
    <PublicShell location={{ name: restaurant, town: '' }}>
      <div className="pub-flow pub-unsubscribe" data-state="subscribed">
        <h1>{t(sms ? 'pub.unsubscribe.sms.confirmTitle' : 'pub.unsubscribe.confirm.title')}</h1>
        <p>{t(sms ? 'pub.unsubscribe.sms.confirmBody' : 'pub.unsubscribe.confirm.body', { restaurant })}</p>
        <p className="pub-hint">
          {addressMasked
            ? t('pub.unsubscribe.confirm.address', { address: addressMasked })
            : t(sms ? 'pub.unsubscribe.confirm.yourPhone' : 'pub.unsubscribe.confirm.yourEmail')}
        </p>
        <button type="button" className="pub-cta" disabled={unsubscribe.isPending} onClick={() => unsubscribe.mutate()}>
          {unsubscribe.isPending ? t('pub.unsubscribe.working') : t('pub.unsubscribe.confirm.button')}
        </button>
        <p className="pub-hint">{t(sms ? 'pub.unsubscribe.sms.bookings' : 'pub.unsubscribe.bookings')}</p>
      </div>
    </PublicShell>
  );
}

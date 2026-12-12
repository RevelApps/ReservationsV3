import { buttonTextColour, giftCardTerms, type Locale, type WidgetDesign } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { API_BASE, ApiError } from '../../lib/api/client';
import { formatBusinessDate, formatMoney } from '../../lib/i18n';
import { uiLocale } from '../../lib/session/browser-memory';
import { LoadingState } from '../../ui/States';
import { publicApi } from './api';
import { GiftCardTerms } from './GiftCardTerms';
import { PublicShell } from './PublicShell';

/**
 * The public voucher page, /bon/<token> (FEAT-025 § 4; slice 2 API, slice 3c
 * page): the restaurant, the amount or package, the balance left, the last
 * day and a button to the booking page, with the QR to show at the visit.
 * Never the code itself, the buyer or the history; the token in the path is
 * the only key and is not stored by the page. A cancelled or unknown card
 * reads as not found. Below, the terms generated for the card's product and
 * the selling location's own text (DR-174 e).
 */
export function VoucherPage() {
  const { t, i18n } = useTranslation();
  const { token = '' } = useParams();
  const query = useQuery({
    queryKey: ['pub', 'voucher', token],
    queryFn: () => publicApi.voucher(token),
    retry: false,
  });
  const voucherLanguage = query.data?.language;
  useEffect(() => {
    if (voucherLanguage && !uiLocale.get() && i18n.resolvedLanguage !== voucherLanguage) {
      void i18n.changeLanguage(voucherLanguage);
    }
  }, [voucherLanguage, i18n]);
  useEffect(() => {
    document.title = t('pub.voucher.documentTitle');
  }, [t]);

  if (query.isPending)
    return (
      <PublicShell>
        <LoadingState label={t('pub.voucher.loading')} />
      </PublicShell>
    );
  if (query.isError || !query.data) {
    const missing = query.error instanceof ApiError && query.error.status === 404;
    return (
      <PublicShell>
        <div className="pub-state" role={missing ? undefined : 'alert'}>
          {missing ? (
            <>
              <h1>{t('pub.voucher.invalid.title')}</h1>
              <p>{t('pub.voucher.invalid.body')}</p>
            </>
          ) : (
            <>
              <h1>{t('pub.loadFailed')}</h1>
              <button type="button" className="pub-cta" onClick={() => void query.refetch()}>
                {t('pub.retry')}
              </button>
            </>
          )}
        </div>
      </PublicShell>
    );
  }
  const v = query.data;
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const money = (cents: number) => formatMoney(cents, v.currency, locale);
  const usable = v.status === 'active';
  return (
    <PublicShell location={{ name: v.restaurant, town: '' }}>
      <div className="pub-flow pub-voucher" data-status={v.status}>
        <h1>{t('pub.voucher.title', { restaurant: v.restaurant })}</h1>
        <p className="pub-hint">{t('pub.voucher.sub')}</p>
        <div
          className="pub-voucher-card"
          // The product's colour (DR-171 e), with white or black text, whichever reads better.
          style={
            v.designColour
              ? {
                  background: v.designColour,
                  color: buttonTextColour({
                    buttonText: 'auto',
                    palette: { button: v.designColour } as WidgetDesign['palette'],
                  }),
                }
              : undefined
          }
        >
          {v.hasImage ? (
            <img
              className="pub-voucher-image"
              src={`${API_BASE}/public/vouchers/${encodeURIComponent(token)}/image`}
              alt={t('pub.voucher.image', { restaurant: v.restaurant })}
            />
          ) : null}
          <p className="pub-voucher-kind">{t(v.kind === 'package' ? 'pub.voucher.package' : 'pub.voucher.giftCard')}</p>
          <p className="pub-voucher-amount">{v.kind === 'package' ? v.productName : money(v.balanceCents)}</p>
          {v.kind === 'package' ? (
            <p>
              {t('pub.voucher.guests', { count: v.packageGuests ?? 0 })}
              {v.packageIncludes ? ` · ${v.packageIncludes}` : ''}
            </p>
          ) : v.balanceCents !== v.initialCents ? (
            <p>{t('pub.voucher.of', { amount: money(v.initialCents) })}</p>
          ) : null}
          {v.recipientName ? <p>{t('pub.voucher.for', { name: v.recipientName })}</p> : null}
          {v.message ? <p className="pub-voucher-message">{v.message}</p> : null}
        </div>
        <dl className="pub-sum">
          <div>
            <dt>{t('pub.voucher.status')}</dt>
            <dd>{t(`pub.voucher.statuses.${v.status}`)}</dd>
          </div>
          <div>
            <dt>{t('pub.voucher.until')}</dt>
            <dd>{formatBusinessDate(v.expiresOn, locale)}</dd>
          </div>
        </dl>
        {usable ? (
          <>
            <img
              className="pub-voucher-qr"
              src={`${API_BASE}/public/vouchers/${encodeURIComponent(token)}/qr.png`}
              alt={t('pub.voucher.qr')}
              width={180}
              height={180}
            />
            <p className="pub-hint">{t('pub.voucher.show')}</p>
            {v.bookingUrl ? (
              <a className="pub-cta pub-voucher-book" href={v.bookingUrl}>
                {t('pub.voucher.book')}
              </a>
            ) : null}
            {v.kind === 'package' && v.bookingUrl ? <p className="pub-hint">{t('pub.voucher.bookHint')}</p> : null}
          </>
        ) : (
          <p className="pub-note pub-warn">{t(`pub.voucher.notUsable.${v.status}`)}</p>
        )}
        <GiftCardTerms
          className="pub-terms"
          extra={v.termsExtra}
          lines={giftCardTerms({
            products: [
              {
                kind: v.kind,
                name: v.productName,
                validityMonths: v.validityMonths,
                guests: v.packageGuests,
                shared: v.shared,
              },
            ],
            restaurant: v.restaurant,
            online: v.paidOnline,
          })}
        />
      </div>
    </PublicShell>
  );
}

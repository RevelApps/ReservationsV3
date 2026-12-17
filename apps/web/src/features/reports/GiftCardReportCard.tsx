import { type GiftCardReport, type Locale, localeTag } from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useCurrent } from '../../app/LocationContext';
import { api } from '../../lib/api/endpoints';
import { formatBusinessDate, formatMoney } from '../../lib/i18n';
import { useCan, useHqCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { useScope } from '../reservations/queries';

/**
 * Gift cards in the reports (FEAT-025 handover item 12; § 3.5, § 4; register
 * DR-171 g): sold, redeemed, expired and outstanding in the report's period,
 * the outstanding liability reconciled as issued − redeemed + reversed −
 * expired − cancelled, each product, twelve months and the packages booked
 * with a code; at organisation scope also each location. Shown with
 * giftcard.read (the page itself needs report.read), and only once the
 * location (or organisation) has sold a card. VAT is not computed (§ 3.6).
 */
export function GiftCardReportCard({
  from,
  to,
  locale,
  organisation = false,
}: {
  from: string;
  to: string;
  locale: Locale;
  organisation?: boolean;
}) {
  const can = useCan();
  const hqCan = useHqCan();
  const scope = useScope();
  const { location } = useCurrent();
  const allowed = organisation ? hqCan('giftcard.read') : can('giftcard.read');
  const query = useQuery({
    queryKey: organisation
      ? ['reports', 'organisation', location.organisationId, 'gift-cards', from, to]
      : ['reports', scope.locationId, 'gift-cards', from, to],
    queryFn: () =>
      organisation
        ? api.organisationGiftCardReport(location.organisationId, from, to)
        : api.giftCardReport(scope, from, to),
    enabled: allowed,
  });
  if (!allowed || !query.data) return null;
  // Nothing sold yet (up to the period's end): the section stays out of the way.
  if (query.data.liability.issuedCents === 0 && query.data.locations.length === 0) return null;
  return <GiftCardReportView report={query.data} locale={locale} />;
}

function GiftCardReportView({ report, locale }: { report: GiftCardReport; locale: Locale }) {
  const { t } = useTranslation();
  const money = (cents: number) => formatMoney(cents, report.currency, locale);
  const p = report.period;
  const l = report.liability;
  const sold = p.soldGiftCards.cents + p.soldPackages.cents;
  const tiles = [
    {
      key: 'sold',
      value: money(sold),
      detail: t('reports.gc.soldDetail', { cards: p.soldGiftCards.count, packages: p.soldPackages.count }),
    },
    {
      key: 'redeemed',
      value: money(p.redeemedCents - p.reversedCents),
      detail: p.reversedCents
        ? t('reports.gc.redeemedReversed', { amount: money(p.reversedCents) })
        : t('reports.gc.redeemedDetail'),
    },
    {
      key: 'expired',
      value: money(p.expiredCents),
      detail: p.cancelledCents
        ? t('reports.gc.cancelledDetail', { amount: money(p.cancelledCents) })
        : t('reports.gc.expiredDetail'),
    },
    { key: 'outstanding', value: money(l.outstandingCents), detail: t('reports.gc.outstandingDetail') },
  ];
  return (
    <section className="card reportcard" aria-labelledby="rep-gc">
      <div className="spread">
        <h2 id="rep-gc">{t('reports.gc.title')}</h2>
        <button type="button" className="btn-secondary" onClick={() => exportGiftCards(report, t)}>
          <Icon name="upload" /> {t('reports.export')}
        </button>
      </div>
      <p className="t-sm ink3">{t('reports.gc.sub')}</p>
      <div className="reportgrid" role="list" aria-label={t('reports.gc.figures')}>
        {tiles.map((tile) => (
          <div key={tile.key} className="card tile" role="listitem" data-gc={tile.key}>
            <span className="tl">{t(`reports.gc.tile.${tile.key}`)}</span>
            <div className="tv mono">{tile.value}</div>
            <span className="pill neu">{tile.detail}</span>
          </div>
        ))}
      </div>

      <h3>{t('reports.gc.liabilityTitle')}</h3>
      <div className="reporttable">
        <table className="tbl" aria-label={t('reports.gc.liabilityTitle')} data-gc="liability">
          <tbody>
            <tr>
              <td>{t('reports.gc.line.issued')}</td>
              <td className="mono">{money(l.issuedCents)}</td>
            </tr>
            <tr>
              <td>− {t('reports.gc.line.redeemed')}</td>
              <td className="mono">{money(l.redeemedCents)}</td>
            </tr>
            <tr>
              <td>+ {t('reports.gc.line.reversed')}</td>
              <td className="mono">{money(l.reversedCents)}</td>
            </tr>
            <tr>
              <td>− {t('reports.gc.line.expired')}</td>
              <td className="mono">{money(l.expiredCents)}</td>
            </tr>
            <tr>
              <td>− {t('reports.gc.line.cancelled')}</td>
              <td className="mono">{money(l.cancelledCents)}</td>
            </tr>
            <tr className="total">
              <td>
                <b>{t('reports.gc.line.outstanding', { date: formatBusinessDate(l.asOf, locale) })}</b>
              </td>
              <td className="mono">
                <b>{money(l.outstandingCents)}</b>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {report.locations.length ? (
        <>
          <h3>{t('reports.gc.locationsTitle')}</h3>
          <div className="reporttable">
            <table className="tbl" aria-label={t('reports.gc.locationsTitle')}>
              <thead>
                <tr>
                  <th scope="col">{t('reports.col.location')}</th>
                  <th scope="col">{t('reports.gc.col.sold')}</th>
                  <th scope="col">{t('reports.gc.col.redeemed')}</th>
                  <th scope="col">{t('reports.gc.col.outstanding')}</th>
                </tr>
              </thead>
              <tbody>
                {report.locations.map((line) => (
                  <tr key={line.locationId}>
                    <td>{line.name}</td>
                    <td className="mono">{money(line.period.soldGiftCards.cents + line.period.soldPackages.cents)}</td>
                    <td className="mono">{money(line.period.redeemedCents - line.period.reversedCents)}</td>
                    <td className="mono">{money(line.liability.outstandingCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      {report.products.length ? (
        <>
          <h3>{t('reports.gc.productsTitle')}</h3>
          <div className="reporttable">
            <table className="tbl" aria-label={t('reports.gc.productsTitle')}>
              <thead>
                <tr>
                  <th scope="col">{t('reports.gc.col.product')}</th>
                  <th scope="col">{t('reports.gc.col.count')}</th>
                  <th scope="col">{t('reports.gc.col.sold')}</th>
                  <th scope="col">{t('reports.gc.col.redeemed')}</th>
                  <th scope="col">{t('reports.gc.col.outstanding')}</th>
                  <th scope="col">{t('reports.gc.col.expired')}</th>
                </tr>
              </thead>
              <tbody>
                {report.products.map((product) => (
                  <tr key={product.productId}>
                    <td>
                      <b>{product.name}</b>
                      <span className="ink3">
                        {' · '}
                        {t(`gc.kind.${product.kind}`)}
                        {product.shared ? ` · ${t('reports.gc.shared')}` : ''}
                      </span>
                    </td>
                    <td className="mono">{product.sold.count}</td>
                    <td className="mono">{money(product.sold.cents)}</td>
                    <td className="mono">{money(product.redeemedCents)}</td>
                    <td className="mono">{money(product.outstandingCents)}</td>
                    <td className="mono">{money(product.expiredCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      {/* The liability before the expiry column: on a phone the first columns are the ones in view. */}
      <h3>{t('reports.gc.monthsTitle')}</h3>
      <div className="reporttable">
        <table className="tbl" aria-label={t('reports.gc.monthsTitle')}>
          <thead>
            <tr>
              <th scope="col">{t('reports.gc.col.month')}</th>
              <th scope="col">{t('reports.gc.col.sold')}</th>
              <th scope="col">{t('reports.gc.col.redeemed')}</th>
              <th scope="col">{t('reports.gc.col.outstanding')}</th>
              <th scope="col">{t('reports.gc.col.expired')}</th>
            </tr>
          </thead>
          <tbody>
            {[...report.months].reverse().map((m) => (
              <tr key={m.month}>
                <td>{monthName(m.month, locale)}</td>
                <td className="mono">{money(m.soldCents)}</td>
                <td className="mono">{money(m.redeemedCents - m.reversedCents)}</td>
                <td className="mono">{money(m.outstandingCents)}</td>
                <td className="mono">{money(m.expiredCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="t-sm" data-gc="packages">
        {t('reports.gc.packages', { booked: report.packages.booked, redeemed: report.packages.redeemed })}
      </p>
      <div className="secguide" role="note">
        {t('reports.gc.vat')}
      </div>
    </section>
  );
}

function monthName(month: string, locale: Locale): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat(localeTag(locale), { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    Date.UTC(y, m - 1, 1),
  );
}

/** The figures as a CSV file of what the section shows (as the report's own export); amounts in euros. */
function exportGiftCards(report: GiftCardReport, t: TFunction) {
  const euros = (cents: number) => (cents / 100).toFixed(2);
  const cell = (value: string | number) => {
    const text = String(value);
    return /[";\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const p = report.period;
  const l = report.liability;
  const lines: (string | number)[][] = [
    [t('reports.csv.period'), `${report.from} – ${report.to}`],
    [t('reports.gc.csv.currency'), report.currency],
    [t('reports.gc.csv.soldCards'), p.soldGiftCards.count, euros(p.soldGiftCards.cents)],
    [t('reports.gc.csv.soldPackages'), p.soldPackages.count, euros(p.soldPackages.cents)],
    [t('reports.gc.line.redeemed'), '', euros(p.redeemedCents)],
    [t('reports.gc.line.reversed'), '', euros(p.reversedCents)],
    [t('reports.gc.line.expired'), '', euros(p.expiredCents)],
    [t('reports.gc.line.cancelled'), '', euros(p.cancelledCents)],
    [],
    [t('reports.gc.liabilityTitle'), l.asOf],
    [t('reports.gc.line.issued'), euros(l.issuedCents)],
    [t('reports.gc.line.redeemed'), euros(l.redeemedCents)],
    [t('reports.gc.line.reversed'), euros(l.reversedCents)],
    [t('reports.gc.line.expired'), euros(l.expiredCents)],
    [t('reports.gc.line.cancelled'), euros(l.cancelledCents)],
    [t('reports.gc.tile.outstanding'), euros(l.outstandingCents)],
    [],
    [
      t('reports.gc.col.product'),
      t('reports.gc.col.count'),
      t('reports.gc.col.sold'),
      t('reports.gc.col.redeemed'),
      t('reports.gc.col.expired'),
      t('reports.gc.col.outstanding'),
    ],
    ...report.products.map((x) => [
      x.name,
      x.sold.count,
      euros(x.sold.cents),
      euros(x.redeemedCents),
      euros(x.expiredCents),
      euros(x.outstandingCents),
    ]),
    [],
    [
      t('reports.gc.col.month'),
      t('reports.gc.col.sold'),
      t('reports.gc.col.redeemed'),
      t('reports.gc.col.expired'),
      t('reports.gc.col.outstanding'),
    ],
    ...report.months.map((m) => [
      m.month,
      euros(m.soldCents),
      euros(m.redeemedCents - m.reversedCents),
      euros(m.expiredCents),
      euros(m.outstandingCents),
    ]),
    ...(report.locations.length
      ? [
          [],
          [
            t('reports.col.location'),
            t('reports.gc.col.sold'),
            t('reports.gc.col.redeemed'),
            t('reports.gc.col.outstanding'),
          ],
          ...report.locations.map((x) => [
            x.name,
            euros(x.period.soldGiftCards.cents + x.period.soldPackages.cents),
            euros(x.period.redeemedCents - x.period.reversedCents),
            euros(x.liability.outstandingCents),
          ]),
        ]
      : []),
    [],
    [t('reports.gc.vat')],
  ];
  const csv = '﻿' + lines.map((line) => line.map(cell).join(';')).join('\r\n') + '\r\n';
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${t('reports.gc.csv.file')}-${report.from}-${report.to}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

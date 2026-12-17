import {
  type GiftCard,
  type GiftCardKind,
  GiftCardKind as Kinds,
  type GiftCardStatus,
  GiftCardStatus as Statuses,
  type Locale,
} from '@guestit/contracts';
import { useDeferredValue, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatBusinessDate } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { EmptyState, ErrorState, LoadingState } from '../../ui/States';
import { NotFoundPage } from '../system/NotFoundPage';
import { GiftCardPanel } from './GiftCardPanel';
import { RedeemPanel } from './RedeemPanel';
import { SellPanel } from './SellPanel';
import { STATUS_PILL, useGiftCardProducts, useGiftCards, useMoney } from './queries';

type Open = { kind: 'card'; id: string } | { kind: 'sell' } | { kind: 'redeem' } | null;

/**
 * `/l/:locationId/gift-cards` (FEAT-025 § 4; P1 slice 3b): the sold cards of
 * the location with the month's totals, two tabs — gift cards and packages
 * (DR-164) — a search on the last four of the code or a name, a product and a
 * status filter, and *Bon verkopen* and *Inwisselen*. The totals stay those of
 * the whole location, whatever the tab or filter. A card
 * opens in the side panel. The server decides every permission and amount.
 */
export function GiftCardsPage() {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const can = useCan();
  const money = useMoney();
  const [q, setQ] = useState('');
  const search = useDeferredValue(q.trim());
  const [status, setStatus] = useState<GiftCardStatus | undefined>(undefined);
  // DR-164: one menu item with two tabs, gift cards and packages; § 4: a product filter.
  const [kind, setKind] = useState<GiftCardKind>('gift_card');
  const [productId, setProductId] = useState('');
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [open, setOpen] = useState<Open>(null);
  const list = useGiftCards({
    kind,
    ...(productId ? { productId } : {}),
    ...(search ? { q: search } : {}),
    ...(status ? { status } : {}),
    ...(cursor ? { cursor } : {}),
  });
  const products = useGiftCardProducts(can('giftcard.read'));
  useEffect(() => {
    document.title = `${t('gc.title')} · ${t('app.documentTitle')}`;
  }, [t]);

  if (!can('giftcard.read')) return <NotFoundPage />;
  const totals = list.data?.totals;
  const items = list.data?.items ?? [];
  const filtered = Boolean(search || status || productId);
  const ofKind = (products.data?.items ?? []).filter((p) => p.kind === kind);
  const close = () => setOpen(null);
  return (
    <div className="resscreen giftcards">
      <div className="screenhead">
        <div>
          <h1>{t('gc.title')}</h1>
          <p className="sub">{t('gc.sub')}</p>
        </div>
        <div className="rowflex">
          {can('giftcard.redeem') ? (
            <button type="button" className="btn-secondary" onClick={() => setOpen({ kind: 'redeem' })}>
              <Icon name="check" /> {t('gc.redeem.open')}
            </button>
          ) : null}
          {can('giftcard.sell') ? (
            <button type="button" className="btn-primary" onClick={() => setOpen({ kind: 'sell' })}>
              {t('gc.sell.open')} <Icon name="plus" />
            </button>
          ) : null}
        </div>
      </div>

      {totals ? (
        <div className="reportgrid" style={{ marginBottom: 14 }}>
          <div className="card tile" data-total="sold">
            <div className="tl">{t('gc.totals.sold')}</div>
            <div className="tv mono">{money(totals.soldMonthCents, totals.currency)}</div>
          </div>
          <div className="card tile" data-total="redeemed">
            <div className="tl">{t('gc.totals.redeemed')}</div>
            <div className="tv mono">{money(totals.redeemedMonthCents, totals.currency)}</div>
          </div>
          <div className="card tile" data-total="outstanding">
            <div className="tl">{t('gc.totals.outstanding')}</div>
            <div className="tv mono">{money(totals.outstandingCents, totals.currency)}</div>
            <div className="t-sm ink3">{t('gc.totals.outstandingHint')}</div>
          </div>
        </div>
      ) : null}

      <div className="pivot" role="tablist" aria-label={t('gc.tabs.label')} style={{ marginBottom: 10 }}>
        {Kinds.options.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={kind === k}
            className={kind === k ? 'on' : undefined}
            onClick={() => {
              setKind(k);
              setProductId('');
              setCursor(undefined);
            }}
          >
            {t(`gc.tabs.${k}`)}
          </button>
        ))}
      </div>

      <div className="rowflex" style={{ flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
        <div className="srch" style={{ flex: '1 1 240px' }}>
          <Icon name="search" />
          <input
            type="search"
            aria-label={t('gc.search.label')}
            placeholder={t('gc.search.placeholder')}
            maxLength={80}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setCursor(undefined);
            }}
          />
        </div>
        <select
          aria-label={t('gc.filter.product')}
          value={productId}
          onChange={(e) => {
            setProductId(e.target.value);
            setCursor(undefined);
          }}
        >
          <option value="">{t('gc.filter.allProducts')}</option>
          {ofKind.map((p) => (
            <option key={p.id} value={p.id}>
              {p.shared ? `${p.name} · ${t('gc.products.shared')}` : p.name}
            </option>
          ))}
        </select>
        <div className="rowflex" role="group" aria-label={t('gc.filter.label')} style={{ flexWrap: 'wrap', gap: 6 }}>
          <button
            type="button"
            className={`chip${status ? '' : ' on'}`}
            aria-pressed={!status}
            onClick={() => {
              setStatus(undefined);
              setCursor(undefined);
            }}
          >
            {t('gc.filter.all')}
          </button>
          {Statuses.options.map((s) => (
            <button
              key={s}
              type="button"
              className={`chip${status === s ? ' on' : ''}`}
              aria-pressed={status === s}
              onClick={() => {
                setStatus(s);
                setCursor(undefined);
              }}
            >
              {t(`gc.status.${s}`)}
            </button>
          ))}
        </div>
      </div>

      {list.isPending ? (
        <LoadingState />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title={t(filtered ? 'gc.empty.searchTitle' : 'gc.empty.title')} icon={<Icon name="gift" />}>
          {t(filtered ? 'gc.empty.searchBody' : 'gc.empty.body')}
        </EmptyState>
      ) : (
        <>
          <div className="card flush listscroll">
            <table className="tbl">
              <caption className="sr-only">{t('gc.title')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('gc.col.card')}</th>
                  <th scope="col">{t('gc.col.buyer')}</th>
                  <th scope="col">{t('gc.col.balance')}</th>
                  <th scope="col">{t('gc.col.expires')}</th>
                  <th scope="col">{t('gc.col.status')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((card) => (
                  <Row
                    key={card.id}
                    card={card}
                    locale={locale}
                    on={open?.kind === 'card' && open.id === card.id}
                    onOpen={() => setOpen({ kind: 'card', id: card.id })}
                  />
                ))}
              </tbody>
            </table>
          </div>
          {list.data?.nextCursor ? (
            <button
              type="button"
              className="btn-secondary"
              style={{ marginTop: 10 }}
              onClick={() => setCursor(list.data?.nextCursor ?? undefined)}
            >
              {t('gc.more')}
            </button>
          ) : null}
        </>
      )}

      {open?.kind === 'card' ? (
        <SlideOver label={t('gc.detail.label')} onClose={close} light>
          <GiftCardPanel id={open.id} onClose={close} />
        </SlideOver>
      ) : null}
      {open?.kind === 'sell' ? (
        <SlideOver label={t('gc.sell.title')} onClose={close}>
          <SellPanel onClose={close} onOpenCard={(id) => setOpen({ kind: 'card', id })} />
        </SlideOver>
      ) : null}
      {open?.kind === 'redeem' ? (
        <SlideOver label={t('gc.redeem.title')} onClose={close}>
          <RedeemPanel onClose={close} />
        </SlideOver>
      ) : null}
    </div>
  );
}

function Row({ card, locale, on, onOpen }: { card: GiftCard; locale: Locale; on: boolean; onOpen: () => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  return (
    <tr className={on ? 'on' : undefined} data-card={card.id}>
      <td>
        <button type="button" className="rowlink" aria-pressed={on} onClick={onOpen}>
          <b>{card.productName}</b>
        </button>
        <div className="t-sm ink3 mono">
          {t(`gc.kind.${card.kind}`)} · •••• {card.codeLast4}
        </div>
      </td>
      <td onClick={onOpen}>
        {card.buyerName}
        {card.recipientName ? <div className="t-sm ink3">{t('gc.for', { name: card.recipientName })}</div> : null}
      </td>
      <td className="mono" onClick={onOpen}>
        {money(card.balanceCents, card.currency)}
        <div className="t-sm ink3">{t('gc.of', { amount: money(card.initialCents, card.currency) })}</div>
      </td>
      <td className="ink2" onClick={onOpen}>
        {formatBusinessDate(card.expiresOn, locale)}
      </td>
      <td onClick={onOpen}>
        <span className={`pill ${STATUS_PILL[card.status]}`}>{t(`gc.status.${card.status}`)}</span>
      </td>
    </tr>
  );
}

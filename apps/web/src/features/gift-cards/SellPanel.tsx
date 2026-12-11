import {
  type GiftCardPaymentMethod,
  GiftCardPaymentMethod as Methods,
  type GiftCardProduct,
  type Locale,
  SUPPORTED_LOCALES,
  type SoldGiftCard,
} from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { useSubmitKey } from '../../lib/api/submit-key';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { useScope } from '../reservations/queries';
import { giftCardProblem, parseCents, useGiftCardProducts, useMoney, useRefreshGiftCards } from './queries';

/**
 * *Bon verkopen* (FEAT-025 § 3.3): product and amount, the buyer, an optional
 * recipient and message, and how the restaurant was paid — a label only, no
 * money moves through Guestit (decision B19). The answer shows the code once;
 * the voucher e-mail goes to the buyer when an address is given.
 */
export function SellPanel({ onClose, onOpenCard }: { onClose: () => void; onOpenCard: (id: string) => void }) {
  const { t } = useTranslation();
  const products = useGiftCardProducts();
  const [sold, setSold] = useState<SoldGiftCard | null>(null);
  return (
    <div className="edcard">
      <div className="edbar">
        <span className="saved">{t('gc.sell.title')}</span>
        <button
          type="button"
          className="icbtn"
          aria-label={t('common.close')}
          title={t('common.close')}
          onClick={onClose}
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="edtitle">
        <h2>{t('gc.sell.title')}</h2>
        <p className="meta">{t('gc.sell.sub')}</p>
      </div>
      {sold ? (
        <Sold sold={sold} onClose={onClose} onOpenCard={onOpenCard} />
      ) : products.isPending ? (
        <LoadingState />
      ) : products.error || !products.data ? (
        <ErrorState error={products.error} onRetry={() => void products.refetch()} />
      ) : (
        <SellForm products={products.data.items.filter((p) => p.active)} onSold={setSold} />
      )}
    </div>
  );
}

function SellForm({ products, onSold }: { products: GiftCardProduct[]; onSold: (sold: SoldGiftCard) => void }) {
  const { t } = useTranslation();
  const money = useMoney();
  const scope = useScope();
  const refresh = useRefreshGiftCards();
  const key = useSubmitKey();
  const id = useId();
  const [productId, setProductId] = useState(products[0]?.id ?? '');
  const [fixed, setFixed] = useState<number | null>(products[0]?.amountsCents[0] ?? null);
  const [free, setFree] = useState('');
  const [buyerName, setBuyerName] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [message, setMessage] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<GiftCardPaymentMethod>('till');
  const [language, setLanguage] = useState<Locale | ''>('');
  const [problem, setProblem] = useState<string | null>(null);
  const product = products.find((p) => p.id === productId);
  const messageAllowed = product?.messageEnabled ?? true;
  const freeCents = parseCents(free);
  const amountCents = product?.kind === 'gift_card' ? (free.trim() ? freeCents : fixed) : null;
  const freeOutOfRange =
    product?.kind === 'gift_card' &&
    free.trim() !== '' &&
    (freeCents === null ||
      product.customMinCents === null ||
      freeCents < product.customMinCents ||
      freeCents > (product.customMaxCents ?? 0));
  const sell = useMutation({
    mutationFn: () =>
      api.sellGiftCard(
        scope,
        {
          productId,
          ...(amountCents !== null ? { amountCents } : {}),
          buyerName: buyerName.trim(),
          buyerEmail: buyerEmail.trim() || null,
          recipientName: recipientName.trim() || null,
          message: messageAllowed ? message.trim() || null : null,
          paymentMethod,
          ...(language ? { language } : {}),
        },
        { idempotencyKey: key.current() },
      ),
    onSuccess: (result) => {
      key.renew();
      onSold(result);
    },
    onError: (error) => {
      key.renew();
      setProblem(giftCardProblem(error, t));
    },
    onSettled: refresh,
  });
  if (products.length === 0)
    return (
      <div className="pbody">
        <div className="empty">
          <b>{t('gc.sell.noProducts')}</b>
          {t('gc.sell.noProductsBody')}
        </div>
      </div>
    );
  const ready =
    Boolean(product) &&
    buyerName.trim() !== '' &&
    !freeOutOfRange &&
    (product?.kind === 'package' || (amountCents !== null && amountCents > 0));
  const choose = (next: string) => {
    const p = products.find((x) => x.id === next);
    setProductId(next);
    setFixed(p?.amountsCents[0] ?? null);
    setFree('');
  };
  return (
    <form
      // The form passes the card's column on, so the body scrolls and the footer with Sell stays in view,
      // as in the card panel, where .pbody and .pfoot are the card's own children.
      style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) key.once(() => sell.mutateAsync());
      }}
    >
      <div className="pbody">
        <div className="edsec">
          <h3>{t('gc.sell.what')}</h3>
          <div className="field">
            <label htmlFor={`${id}-product`}>{t('gc.sell.product')}</label>
            <select id={`${id}-product`} value={productId} onChange={(e) => choose(e.target.value)}>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {t(`gc.kind.${p.kind}`)}
                </option>
              ))}
            </select>
          </div>
          {product?.kind === 'gift_card' ? (
            <>
              {product.amountsCents.length ? (
                <div
                  className="rowflex"
                  role="group"
                  aria-label={t('gc.sell.amount')}
                  style={{ flexWrap: 'wrap', gap: 6 }}
                >
                  {product.amountsCents.map((cents) => (
                    <button
                      key={cents}
                      type="button"
                      className={`chip${!free.trim() && fixed === cents ? ' on' : ''}`}
                      aria-pressed={!free.trim() && fixed === cents}
                      onClick={() => {
                        setFixed(cents);
                        setFree('');
                      }}
                    >
                      {money(cents, product.currency)}
                    </button>
                  ))}
                </div>
              ) : null}
              {product.customMinCents !== null ? (
                <div className="field" style={{ marginTop: 10 }}>
                  <label htmlFor={`${id}-free`}>{t('gc.sell.free')}</label>
                  <input
                    id={`${id}-free`}
                    inputMode="decimal"
                    autoComplete="off"
                    value={free}
                    className={freeOutOfRange ? 'bad' : undefined}
                    onChange={(e) => setFree(e.target.value)}
                  />
                  <span className="hint">
                    {t('gc.sell.freeHint', {
                      min: money(product.customMinCents, product.currency),
                      max: money(product.customMaxCents ?? 0, product.currency),
                    })}
                  </span>
                </div>
              ) : null}
            </>
          ) : product ? (
            <p className="sub">
              {t('gc.sell.packageLine', {
                price: money(product.priceCents ?? 0, product.currency),
                count: product.guests ?? 0,
              })}
              {product.includes ? <span className="t-sm ink2"> {product.includes}</span> : null}
            </p>
          ) : null}
        </div>

        <div className="edsec">
          <h3>{t('gc.sell.buyer')}</h3>
          <div className="field">
            <label htmlFor={`${id}-buyer`}>
              {t('gc.sell.buyerName')}
              <span className="req">*</span>
            </label>
            <input
              id={`${id}-buyer`}
              maxLength={120}
              autoComplete="off"
              value={buyerName}
              onChange={(e) => setBuyerName(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-email`}>{t('gc.sell.buyerEmail')}</label>
            <input
              id={`${id}-email`}
              type="email"
              maxLength={254}
              autoComplete="off"
              value={buyerEmail}
              onChange={(e) => setBuyerEmail(e.target.value)}
            />
            <span className="hint">{t('gc.sell.buyerEmailHint')}</span>
          </div>
          <div className="field">
            <label htmlFor={`${id}-recipient`}>{t('gc.sell.recipient')}</label>
            <input
              id={`${id}-recipient`}
              maxLength={120}
              autoComplete="off"
              value={recipientName}
              onChange={(e) => setRecipientName(e.target.value)}
            />
          </div>
          {/* DR-171 e: a product without the message field takes no message (the server refuses one too). */}
          {messageAllowed ? (
            <div className="field">
              <label htmlFor={`${id}-message`}>{t('gc.sell.message')}</label>
              <textarea
                id={`${id}-message`}
                maxLength={500}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            </div>
          ) : null}
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor={`${id}-language`}>{t('gc.sell.language')}</label>
            <select id={`${id}-language`} value={language} onChange={(e) => setLanguage(e.target.value as Locale | '')}>
              <option value="">{t('gc.sell.languageDefault')}</option>
              {SUPPORTED_LOCALES.map((l) => (
                <option key={l} value={l}>
                  {t(`language.${l}`)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="edsec">
          <h3>{t('gc.sell.paid')}</h3>
          <p className="sub">{t('gc.sell.paidSub')}</p>
          <div role="radiogroup" aria-label={t('gc.sell.paid')}>
            {Methods.options.map((m) => (
              <label className="radio" key={m}>
                <input
                  type="radio"
                  name={`${id}-paid`}
                  value={m}
                  checked={paymentMethod === m}
                  onChange={() => setPaymentMethod(m)}
                />{' '}
                {t(`gc.payment.${m}`)}
              </label>
            ))}
          </div>
        </div>
        {problem ? (
          <p className="field-error" role="alert">
            {problem}
          </p>
        ) : null}
      </div>
      <div className="pfoot">
        <button type="submit" className="btn-primary" disabled={!ready || sell.isPending}>
          {t('gc.sell.submit')}
          {product
            ? ` · ${money(product.kind === 'package' ? (product.priceCents ?? 0) : (amountCents ?? 0), product.currency)}`
            : ''}
        </button>
      </div>
    </form>
  );
}

function Sold({
  sold,
  onClose,
  onOpenCard,
}: {
  sold: SoldGiftCard;
  onClose: () => void;
  onOpenCard: (id: string) => void;
}) {
  const { t } = useTranslation();
  const money = useMoney();
  const card = sold.card;
  return (
    <>
      <div className="pbody">
        <div className="secguide" role="status">
          <p>
            <b>{t('gc.sold.title', { amount: money(card.initialCents, card.currency) })}</b>{' '}
            {card.buyerEmail ? t('gc.sold.mailed', { email: card.buyerEmail }) : t('gc.sold.noMail')}
          </p>
        </div>
        {sold.code ? (
          <div className="edsec">
            <h3>{t('gc.sold.code')}</h3>
            <p
              className="mono"
              data-testid="gc-code"
              style={{ fontSize: 24, fontWeight: 700, letterSpacing: '0.06em' }}
            >
              {sold.code}
            </p>
            <p className="hint">{t('gc.sold.codeOnce')}</p>
          </div>
        ) : (
          <p className="sub">{t('gc.sold.codeShown')}</p>
        )}
      </div>
      <div className="pfoot">
        <button type="button" className="btn-secondary" onClick={() => onOpenCard(card.id)}>
          {t('gc.sold.open')}
        </button>
        <button type="button" className="btn-primary" onClick={onClose}>
          {t('gc.sold.done')}
        </button>
      </div>
    </>
  );
}

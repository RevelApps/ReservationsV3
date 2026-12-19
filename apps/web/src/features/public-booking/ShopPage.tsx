import {
  type CaptchaSettings,
  type CreateGiftCardOrderRequest,
  giftCardTerms,
  type Locale,
  type PublicShop,
  type ShopProduct,
  SUPPORTED_LOCALES,
} from '@guestit/contracts';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { ApiError, NetworkError } from '../../lib/api/client';
import { keepsSubmitKey, useSubmitKey } from '../../lib/api/submit-key';
import { challengeWaits, refusedAnswers } from '../../lib/captcha/Turnstile';
import { formatMoney } from '../../lib/i18n';
import { guestLanguage } from '../../public/language';
import { TextField } from '../../ui/Field';
import { LoadingState } from '../../ui/States';
import { publicApi } from './api';
import { PublicNotFound } from './BookingPage';
import { CaptchaChallenge } from './CaptchaChallenge';
import { GiftCardTerms } from './GiftCardTerms';
import { PublicShell } from './PublicShell';
import { publicImageUrl, WidgetImages } from './widget-images';

/** Leaves the page for the payment provider's checkout (a seam for the tests: jsdom cannot navigate). */
export const checkout = { go: (url: string) => window.location.assign(url) };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
type Field = 'product' | 'amount' | 'name' | 'email' | 'terms';
/** Answers the page explains in words; anything else is the general "did not work". */
const EXPLAINED = new Set([
  'GIFT_CARD_SHOP_CLOSED',
  'GIFT_CARD_AMOUNT_NOT_OFFERED',
  'GIFT_CARD_PRODUCT_INACTIVE',
  'GIFT_CARD_MESSAGE_OFF',
  'PAYMENT_PROVIDER_UNAVAILABLE',
  'RATE_LIMITED',
  'NOT_FOUND',
]);

/** Euros as typed ("12,50" or "12.50") → cents; null when it is not an amount. */
function cents(text: string): number | null {
  const clean = text.trim().replace(/\s|€/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

/**
 * The online shop of one location, /shop/<slug> (FEAT-025 P2; DR-164,
 * DR-171 b; ADR 0020, Proposed): the gift cards (an amount, or a free amount
 * within the product's range) and packages on sale, the buyer, an optional
 * recipient and message, the voucher's language and the terms with the
 * withdrawal period. "Pay" creates the order and sends the guest to the
 * payment provider's page. The page never sends a price: a gift card names
 * its amount, a package nothing — the server computes what is paid. The
 * location's widget design applies, as on the booking page.
 */
export function ShopPage() {
  const { slug = '' } = useParams();
  const images = useMemo(() => ({ url: publicImageUrl(slug) }), [slug]);
  return (
    <WidgetImages value={images}>
      <ShopPageBody slug={slug} />
    </WidgetImages>
  );
}

function ShopPageBody({ slug }: { slug: string }) {
  const { t, i18n } = useTranslation();
  const shop = useQuery({ queryKey: ['pub', 'shop', slug], queryFn: () => publicApi.shop(slug), retry: false });
  // The booking page's design and captcha settings; the shop works without it.
  const location = useQuery({
    queryKey: ['pub', 'location', slug],
    queryFn: () => publicApi.location(slug),
    retry: false,
  });
  const name = shop.data?.restaurant;
  const language = shop.data?.language;
  // As on the booking page (FEAT-019 item 2): without a language of the guest's own, the location's.
  useEffect(() => {
    if (!language || guestLanguage.source() !== 'location') return;
    guestLanguage.set('memory');
    if (i18n.resolvedLanguage !== language) void i18n.changeLanguage(language);
  }, [language, i18n]);
  useEffect(() => {
    document.title = name ? t('pub.shop.documentTitle', { name }) : t('app.documentTitle');
  }, [t, name]);

  if (shop.isPending || location.isPending) {
    return (
      <PublicShell>
        <LoadingState label={t('pub.shop.loading')} />
      </PublicShell>
    );
  }
  if (shop.isError) {
    if (shop.error instanceof ApiError && shop.error.status === 404) return <PublicNotFound />;
    return (
      <PublicShell>
        <div role="alert" className="pub-state">
          <h1>{t('pub.loadFailed')}</h1>
          <button type="button" className="pub-cta" onClick={() => void shop.refetch()}>
            {t('pub.retry')}
          </button>
        </div>
      </PublicShell>
    );
  }
  const data = shop.data;
  const loc = location.data ?? { name: data.restaurant, town: '' };
  if (!data.open || data.products.length === 0) {
    return (
      <PublicShell location={loc}>
        <div className="pub-state">
          <h1>{t('pub.shop.closed.title')}</h1>
          <p>{t('pub.shop.closed.body', { name: data.restaurant })}</p>
          <a className="pub-secondary" href={`/book/${encodeURIComponent(slug)}`}>
            {t('pub.shop.closed.book')}
          </a>
        </div>
      </PublicShell>
    );
  }
  return (
    <PublicShell location={loc}>
      <ShopForm
        slug={slug}
        shop={data}
        captcha={location.data?.captcha ?? { provider: 'unconfigured' }}
        phone={location.data?.phone ?? null}
      />
    </PublicShell>
  );
}

function ShopForm({
  slug,
  shop,
  captcha,
  phone,
}: {
  slug: string;
  shop: PublicShop;
  captcha: CaptchaSettings;
  phone: string | null;
}) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const money = (value: number) => formatMoney(value, shop.currency, locale);
  const key = useSubmitKey();
  const [productId, setProductId] = useState(shop.products.length === 1 ? shop.products[0]!.id : '');
  // A fixed amount in cents, or 'other' for the free amount.
  const [choice, setChoice] = useState<number | 'other' | null>(null);
  const [other, setOther] = useState('');
  const [values, setValues] = useState({ name: '', email: '', recipient: '', message: '' });
  const [language, setLanguage] = useState<Locale>(shop.language);
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [challenge, setChallenge] = useState<((token: string) => void) | null>(null);
  // Every challenge mounts a fresh captcha widget: a Turnstile token verifies once (DR-77 a).
  const [challengeRound, setChallengeRound] = useState(0);
  // DR-77: answers the server refused in a row; after one automatic retry the guest starts the widget.
  const refused = useRef(0);
  const [waits, setWaits] = useState(false);
  const product = shop.products.find((p) => p.id === productId) ?? null;
  const free = product?.customMinCents != null && product.customMaxCents != null;
  const otherCents = choice === 'other' ? cents(other) : null;
  const amount = product?.kind === 'package' ? product.priceCents : choice === 'other' ? otherCents : choice;
  // The terms (DR-174 e): generated from the chosen product, or from every product before one is chosen.
  const termLines = useMemo(
    () => giftCardTerms({ products: product ? [product] : shop.products, restaurant: shop.restaurant, online: true }),
    [product, shop.products, shop.restaurant],
  );

  const validate = (next = { values, terms, choice, other }): Partial<Record<Field, string>> => {
    const found: Partial<Record<Field, string>> = {};
    if (!product) found.product = t('pub.shop.productRequired');
    else if (product.kind === 'gift_card') {
      if (next.choice === null) found.amount = t('pub.shop.amountRequired');
      else if (next.choice === 'other') {
        const typed = cents(next.other);
        if (typed === null || typed < product.customMinCents! || typed > product.customMaxCents!)
          found.amount = t('pub.shop.amountRange', {
            min: money(product.customMinCents!),
            max: money(product.customMaxCents!),
          });
      }
    }
    if (!next.values.name.trim()) found.name = t('pub.details.required');
    if (!next.values.email.trim()) found.email = t('pub.details.required');
    else if (!EMAIL.test(next.values.email.trim())) found.email = t('pub.details.invalidEmail');
    if (!next.terms) found.terms = t('pub.shop.termsRequired');
    return found;
  };
  const recheck = (next: Parameters<typeof validate>[0]) => {
    if (!attempted) return;
    const found = validate(next);
    setErrors(found);
    if (!Object.keys(found).length) setFormError(null);
  };
  const set = (field: keyof typeof values) => (event: { target: { value: string } }) => {
    const next = { ...values, [field]: event.target.value };
    setValues(next);
    recheck({ values: next, terms, choice, other });
  };

  const body = (): CreateGiftCardOrderRequest => ({
    productId: product!.id,
    // A gift card names the chosen amount; a package sends none. Never a price: the server computes it.
    ...(product!.kind === 'gift_card' ? { amountCents: (choice === 'other' ? otherCents : choice)! } : {}),
    buyerName: values.name.trim(),
    buyerEmail: values.email.trim(),
    recipientName: values.recipient.trim() || null,
    message: product!.messageEnabled ? values.message.trim() || null : null,
    language,
    termsAccepted: true,
  });

  const pay = (captchaToken?: string) =>
    key.once(async () => {
      setBusy(true);
      setFormError(null);
      try {
        const answer = await publicApi.createShopOrder(slug, body(), {
          idempotencyKey: key.current(),
          ...(captchaToken ? { captchaToken } : {}),
        });
        // Busy until the browser has left for the provider's page.
        checkout.go(answer.redirectUrl);
      } catch (error) {
        // DR-77 (review round 3): the challenge's answer repeats this order with the same key.
        if (!keepsSubmitKey(error)) key.renew();
        setBusy(false);
        handle(error, captchaToken);
      }
    });

  const handle = (error: unknown, captchaToken?: string) => {
    if (error instanceof NetworkError) return setFormError(t('pub.shop.errors.NETWORK'));
    if (!(error instanceof ApiError)) return setFormError(t('pub.shop.errors.failed'));
    if (error.code === 'CAPTCHA_REQUIRED') {
      refused.current = refusedAnswers(refused.current, captchaToken !== undefined);
      setWaits(challengeWaits(refused.current));
      setChallengeRound((round) => round + 1);
      return setChallenge(() => (token: string) => {
        setChallenge(null);
        pay(token);
      });
    }
    if (EXPLAINED.has(error.code)) return setFormError(t(`pub.shop.errors.${error.code}`));
    if (error.status === 422) return setFormError(t('pub.shop.errors.fixFields'));
    setFormError(t('pub.shop.errors.failed'));
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setAttempted(true);
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length) {
      setFormError(t('pub.shop.errors.fixFields'));
      return;
    }
    pay();
  };

  const pick = (next: ShopProduct) => {
    setProductId(next.id);
    setChoice(null);
    setOther('');
    if (attempted) setErrors((prev) => ({ ...prev, product: undefined, amount: undefined }));
  };

  return (
    <form className="pub-form pub-shop" noValidate onSubmit={onSubmit}>
      <h1>{t('pub.shop.title', { name: shop.restaurant })}</h1>
      {shop.simulated ? (
        <p className="pub-note pub-warn" role="note">
          {t('pub.shop.simulated')}
        </p>
      ) : null}
      <p className="pub-hint">{t('pub.shop.sub')}</p>

      {/* Locked while a challenge is open (DR-77): its answer repeats exactly the order the guest sent. */}
      <fieldset className="pub-shop-fields" disabled={challenge !== null}>
        <h2 className="pub-h" id="pub-shop-products">
          {t('pub.shop.products')}
        </h2>
        <div className="pub-pkgs" role="radiogroup" aria-labelledby="pub-shop-products" aria-required="true">
          {shop.products.map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              className="pub-pkg"
              aria-checked={productId === p.id}
              data-product={p.id}
              onClick={() => pick(p)}
            >
              <span className="pub-dot" aria-hidden="true" />
              <span className="pub-pkg-body">
                <span className="pub-pkg-name">{p.name}</span>
                <span className="pub-pkg-desc">
                  {t(p.kind === 'package' ? 'pub.shop.package' : 'pub.shop.giftCard')}
                  {' · '}
                  {t('pub.shop.validity', { count: p.validityMonths })}
                </span>
                {p.description ? <span className="pub-pkg-desc">{p.description}</span> : null}
                {p.kind === 'package' ? (
                  <>
                    <span className="pub-pkg-price">
                      {t('pub.shop.packageLine', { count: p.guests ?? 0, price: money(p.priceCents ?? 0) })}
                    </span>
                    {p.includes ? <span className="pub-pkg-desc">{p.includes}</span> : null}
                  </>
                ) : p.amountsCents.length || p.customMinCents != null ? (
                  <span className="pub-pkg-price">
                    {t('pub.shop.from', { amount: money(Math.min(...p.amountsCents, p.customMinCents ?? Infinity)) })}
                  </span>
                ) : null}
                {p.shared ? <span className="pub-pkg-desc">{t('pub.shop.shared')}</span> : null}
              </span>
            </button>
          ))}
        </div>
        {errors.product ? (
          <p className="pub-hint pub-shop-error" role="alert">
            {errors.product}
          </p>
        ) : null}

        {product?.kind === 'gift_card' ? (
          <>
            <h2 className="pub-h" id="pub-shop-amount">
              {t('pub.shop.amount')}
            </h2>
            <div className="pub-times pub-amounts" role="group" aria-labelledby="pub-shop-amount">
              {product.amountsCents.map((value) => (
                <button
                  key={value}
                  type="button"
                  className="pub-time"
                  aria-pressed={choice === value}
                  onClick={() => {
                    setChoice(value);
                    recheck({ values, terms, choice: value, other });
                  }}
                >
                  {money(value)}
                </button>
              ))}
              {free ? (
                <button
                  type="button"
                  className="pub-time pub-amount-other"
                  aria-pressed={choice === 'other'}
                  onClick={() => {
                    setChoice('other');
                    recheck({ values, terms, choice: 'other', other });
                  }}
                >
                  {t('pub.shop.other')}
                </button>
              ) : null}
            </div>
            {choice === 'other' && free ? (
              <TextField
                label={t('pub.shop.otherLabel')}
                inputMode="decimal"
                autoComplete="off"
                value={other}
                onChange={(event) => {
                  setOther(event.target.value);
                  recheck({ values, terms, choice, other: event.target.value });
                }}
                hint={t('pub.shop.otherHint', {
                  min: money(product.customMinCents!),
                  max: money(product.customMaxCents!),
                })}
                errors={errors.amount ? [errors.amount] : []}
              />
            ) : errors.amount ? (
              <p className="pub-hint pub-shop-error" role="alert">
                {errors.amount}
              </p>
            ) : null}
          </>
        ) : null}

        <h2 className="pub-h">{t('pub.shop.details')}</h2>
        <TextField
          label={t('pub.shop.buyerName')}
          autoComplete="name"
          required
          maxLength={120}
          value={values.name}
          onChange={set('name')}
          errors={errors.name ? [errors.name] : []}
        />
        <TextField
          label={t('pub.shop.buyerEmail')}
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          value={values.email}
          onChange={set('email')}
          hint={t('pub.shop.buyerEmailHint')}
          errors={errors.email ? [errors.email] : []}
        />
        <TextField
          label={t('pub.shop.recipient')}
          maxLength={120}
          value={values.recipient}
          onChange={set('recipient')}
        />
        {product?.messageEnabled ? (
          <div className="field">
            <label htmlFor="pub-shop-message">{t('pub.shop.message')}</label>
            <textarea
              id="pub-shop-message"
              className="pub-textarea"
              rows={3}
              maxLength={500}
              value={values.message}
              aria-describedby="pub-shop-message-hint"
              onChange={set('message')}
            />
            <p id="pub-shop-message-hint" className="field-hint">
              {t('pub.shop.messageHint')}
            </p>
          </div>
        ) : null}
        <div className="field">
          <label htmlFor="pub-shop-language">{t('pub.shop.language')}</label>
          <span className="pub-sel">
            <select id="pub-shop-language" value={language} onChange={(e) => setLanguage(e.target.value as Locale)}>
              {SUPPORTED_LOCALES.map((l) => (
                <option key={l} value={l}>
                  {t(`language.${l}`)}
                </option>
              ))}
            </select>
          </span>
        </div>

        {amount != null && product ? (
          <div className="pub-sam pub-shop-total">
            <span>{t('pub.shop.total')}</span>
            <b>{money(amount)}</b>
          </div>
        ) : null}
        <GiftCardTerms lines={termLines} extra={shop.termsExtra} className="pub-terms" />
        <label className="pub-check">
          <input
            type="checkbox"
            checked={terms}
            aria-invalid={errors.terms ? true : undefined}
            onChange={(event) => {
              setTerms(event.target.checked);
              recheck({ values, terms: event.target.checked, choice, other });
            }}
          />
          <span>{t('pub.shop.terms')}</span>
        </label>
        {errors.terms ? (
          <p className="pub-hint pub-shop-error" role="alert">
            {errors.terms}
          </p>
        ) : null}
        <p className="pub-hint">{t('pub.shop.mailNote')}</p>
      </fieldset>

      {formError ? (
        <p className="pub-note pub-warn" role="alert">
          {formError}
        </p>
      ) : null}
      {challenge ? (
        <CaptchaChallenge
          key={challengeRound}
          captcha={captcha}
          phone={phone}
          onSolved={challenge}
          onBack={() => setChallenge(null)}
          waits={waits}
        />
      ) : (
        <button type="submit" className="pub-cta" disabled={busy} aria-disabled={busy}>
          {busy ? t('pub.shop.busy') : t('pub.shop.pay')}
        </button>
      )}
    </form>
  );
}

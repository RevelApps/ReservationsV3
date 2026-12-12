import {
  GIFT_CARD_LIMITS,
  GIFT_CARD_SHOP,
  type GiftCardKind,
  type GiftCardProduct,
  type GiftCardShopSettings,
  giftCardTerms,
} from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { useSubmitKey } from '../../lib/api/submit-key';
import { Icon } from '../../ui/Icon';
import { SlideOver } from '../../ui/SlideOver';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { GiftCardTerms } from '../public-booking/GiftCardTerms';
import { useScope } from '../reservations/queries';
import { SettingRow, Switch } from '../settings/controls';
import { useReservationTypes } from '../settings/queries';
import { useWidgetAssets } from '../settings/useWidgetAssets';
import { WidgetImageField } from '../settings/WidgetImageField';
import {
  centsText,
  giftCardProblem,
  parseCents,
  useGiftCardProducts,
  useGiftCardProductTypeLink,
  useGiftCardShop,
  useGiftCardsKey,
  useMoney,
  useRefreshGiftCards,
  useRefreshSharedGiftCards,
  useSharedGiftCardProducts,
} from './queries';

type Editing = { kind: GiftCardKind; product: GiftCardProduct | null } | null;

/** Whose products: one location's (with head office's shown read only), or head office's shared ones (DR-171 d). */
export type ProductTarget = 'location' | 'hq';

/**
 * Settings → Gift cards & packages (FEAT-025 § 4; P1 slice 3b): what the
 * location sells — gift card amounts (fixed and/or free), packages with a
 * price, guests, contents and the reservation type they are booked with,
 * the validity and the reminder switch. A product is archived, never
 * deleted: sold cards keep it. Products made by head office are shown, not
 * changed here. With `target="hq"` the same list and editor manage head
 * office's shared products, which have no reservation type (types belong to
 * one location). The server checks every rule again (giftcard.manage).
 */
export function ProductsPanel({ readOnly, target = 'location' }: { readOnly: boolean; target?: ProductTarget }) {
  const { t } = useTranslation();
  const money = useMoney();
  const hq = target === 'hq';
  const own = useGiftCardProducts(!hq);
  const shared = useSharedGiftCardProducts(hq);
  const query = hq ? shared : own;
  const [editing, setEditing] = useState<Editing>(null);
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const products = query.data.items;
  const full = products.length >= (hq ? GIFT_CARD_LIMITS.sharedProducts : GIFT_CARD_LIMITS.productsPerLocation);
  const price = (p: GiftCardProduct) =>
    p.kind === 'package'
      ? money(p.priceCents ?? 0, p.currency)
      : [
          ...p.amountsCents.map((c) => money(c, p.currency)),
          ...(p.customMinCents !== null
            ? [
                t('gc.products.freeRange', {
                  min: money(p.customMinCents, p.currency),
                  max: money(p.customMaxCents ?? 0, p.currency),
                }),
              ]
            : []),
        ].join(' · ');
  return (
    <>
      {hq ? null : <div className="secguide">{t('gc.products.guide')}</div>}
      {readOnly ? null : (
        <div className="rowflex" style={{ gap: 8, marginBottom: 12 }}>
          <button
            type="button"
            className="btn-primary"
            disabled={full}
            onClick={() => setEditing({ kind: 'gift_card', product: null })}
          >
            {t('gc.products.addGiftCard')} <Icon name="plus" />
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={full}
            onClick={() => setEditing({ kind: 'package', product: null })}
          >
            {t('gc.products.addPackage')} <Icon name="plus" />
          </button>
        </div>
      )}
      <div className="card flush listscroll">
        <table className="tbl">
          <caption className="sr-only">{t('settings.nav.gcards')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('gc.products.col.name')}</th>
              <th scope="col">{t('gc.products.col.price')}</th>
              <th scope="col">{t('gc.products.col.validity')}</th>
              <th scope="col">{t('gc.products.col.status')}</th>
            </tr>
          </thead>
          <tbody>
            {products.length === 0 ? (
              <tr>
                <td colSpan={4}>
                  <div className="empty">
                    <b>{t('gc.products.none')}</b>
                    {t('gc.products.noneBody')}
                  </div>
                </td>
              </tr>
            ) : (
              products.map((p) => (
                <tr key={p.id} data-product={p.id}>
                  <td>
                    <button type="button" className="rowlink" onClick={() => setEditing({ kind: p.kind, product: p })}>
                      <b>{p.name}</b>
                    </button>
                    <div className="t-sm ink3">
                      {t(`gc.kind.${p.kind}`)}
                      {p.shared && !hq ? ` · ${t('gc.products.shared')}` : ''}
                    </div>
                  </td>
                  <td className="mono ink2 t-sm">{price(p)}</td>
                  <td className="ink2">{t('gc.products.months', { count: p.validityMonths })}</td>
                  <td>
                    <span className={`pill ${p.active ? 'pos' : 'neu'}`}>
                      {t(p.active ? 'gc.products.active' : 'gc.products.inactive')}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {hq ? null : <WebshopCard readOnly={readOnly} products={products} />}
      {editing ? (
        <SlideOver
          label={
            editing.product?.name ??
            t(editing.kind === 'package' ? 'gc.products.addPackage' : 'gc.products.addGiftCard')
          }
          onClose={() => setEditing(null)}
        >
          <ProductEditor
            key={editing.product?.id ?? editing.kind}
            kind={editing.kind}
            product={editing.product}
            // A location shows head office's products; only head office changes them.
            readOnly={readOnly || (!hq && Boolean(editing.product?.shared))}
            // DR-174 h: but a location may link its own reservation type to a shared package.
            canLinkType={!readOnly}
            target={target}
            onClose={() => setEditing(null)}
          />
        </SlideOver>
      ) : null}
    </>
  );
}

/**
 * The location's online shop (FEAT-025 P2; ADR 0020, Proposed): the switch
 * (version-checked, giftcard.manage), which payment provider takes the money
 * — or the simulated one, which never does — why the shop cannot open when the
 * platform is not ready, and the shop's public link to share.
 */
function WebshopCard({ readOnly, products }: { readOnly: boolean; products: GiftCardProduct[] }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const queryClient = useQueryClient();
  const shopKey = useGiftCardsKey('shop');
  const query = useGiftCardShop();
  const save = useMutation({
    mutationFn: (enabled: boolean) => api.updateGiftCardShop(scope, { enabled, version: query.data!.version }),
    onSuccess: (after) => {
      queryClient.setQueryData(shopKey, after);
      toast.show(t(after.enabled ? 'gc.shop.savedOn' : 'gc.shop.savedOff'));
    },
    onError: (error) => {
      toast.show(giftCardProblem(error, t));
      void query.refetch();
    },
  });
  const copy = (link: string) =>
    void navigator.clipboard?.writeText(link).then(
      () => toast.show(t('gc.shop.copied')),
      () => toast.show(t('gc.shop.copyFailed')),
    );
  return (
    <div className="card" data-testid="gc-webshop" style={{ marginTop: 16 }}>
      <h3 className="t-h3">{t('gc.shop.title')}</h3>
      <p className="t-sm ink3" style={{ margin: '3px 0 12px' }}>
        {t('gc.shop.sub')}
      </p>
      {query.isPending ? (
        <LoadingState />
      ) : query.error || !query.data ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <>
          <SettingRow first title={t('gc.shop.switch')} hint={t(query.data.enabled ? 'gc.shop.on' : 'gc.shop.off')}>
            <Switch
              checked={query.data.enabled}
              label={t('gc.shop.switch')}
              disabled={readOnly || save.isPending}
              onChange={(next) => save.mutate(next)}
            />
          </SettingRow>
          <p className="t-sm" data-testid="gc-webshop-status" style={{ margin: '10px 0 0' }}>
            {query.data.provider
              ? t('gc.shop.provider', { provider: t(`gc.shop.providers.${query.data.provider}`) })
              : t('gc.shop.noProvider')}
          </p>
          {query.data.provider === 'paynl' ? (
            // DR-171 j: set by Guestit (it decides where the money goes), shown read-only.
            <p className="t-sm" data-testid="gc-webshop-sales-location" style={{ margin: '4px 0 0' }}>
              {query.data.paynlServiceId
                ? t('gc.shop.salesLocation', { code: query.data.paynlServiceId })
                : t(query.data.paynlUsesDefault ? 'gc.shop.salesLocationDefault' : 'gc.shop.salesLocationNone')}
            </p>
          ) : null}
          {query.data.simulated ? (
            <p className="t-sm ink3" style={{ margin: '4px 0 0' }}>
              {t('gc.shop.simulatedNote')}
            </p>
          ) : null}
          {query.data.testMode ? (
            <p className="t-sm ink3" data-testid="gc-webshop-test-mode" style={{ margin: '4px 0 0' }}>
              {t('gc.shop.testModeNote')}
            </p>
          ) : null}
          {query.data.available ? null : (
            <p className="field-error" role="note" style={{ margin: '8px 0 0' }}>
              {t(
                !query.data.provider
                  ? 'gc.shop.unavailable.noProvider'
                  : query.data.provider === 'paynl' && !query.data.paynlServiceId && !query.data.paynlUsesDefault
                    ? 'gc.shop.unavailable.noSalesLocation'
                    : 'gc.shop.unavailable.other',
              )}
            </p>
          )}
          <div className="rowflex" style={{ marginTop: 10, flexWrap: 'wrap', gap: 8 }}>
            {query.data.shopUrl ? (
              <>
                <span className="pill neu" aria-label={t('gc.shop.link')}>
                  {query.data.shopUrl.replace(/^https?:\/\//, '')}
                </span>
                <button type="button" className="btn-text" onClick={() => copy(query.data.shopUrl!)}>
                  <Icon name="copy" /> {t('gc.shop.copy')}
                </button>
              </>
            ) : (
              <span className="t-sm ink3">{t('gc.shop.noLink')}</span>
            )}
          </div>
          <ShopTerms settings={query.data} products={products} readOnly={readOnly} />
        </>
      )}
    </div>
  );
}

/**
 * The shop's terms (DR-174 e): the location's own text, added after the
 * terms the system generates from the products on sale, with a live preview
 * of the whole as guests see it. Saved with the version read (the same PUT as
 * the switch); the generated part cannot be removed.
 */
function ShopTerms({
  settings,
  products,
  readOnly,
}: {
  settings: GiftCardShopSettings;
  products: GiftCardProduct[];
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const id = useId();
  const queryClient = useQueryClient();
  const shopKey = useGiftCardsKey('shop');
  const [extra, setExtra] = useState(settings.termsExtra ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const locations = useQuery({
    queryKey: ['locations', scope.organisationId],
    queryFn: () => api.locations(scope.organisationId),
    staleTime: 60_000,
  });
  const restaurant = locations.data?.items.find((l) => l.id === scope.locationId)?.name ?? '';
  const lines = useMemo(
    () => giftCardTerms({ products: products.filter((p) => p.active), restaurant, online: true }),
    [products, restaurant],
  );
  const text = extra.trim() === '' ? null : extra.trim();
  const save = useMutation({
    mutationFn: () =>
      api.updateGiftCardShop(scope, { enabled: settings.enabled, version: settings.version, termsExtra: text }),
    onSuccess: (after) => {
      setProblem(null);
      queryClient.setQueryData(shopKey, after);
      toast.show(t('gc.shop.terms.saved'));
    },
    onError: (error) => {
      setProblem(giftCardProblem(error, t));
      void queryClient.invalidateQueries({ queryKey: shopKey });
    },
  });
  return (
    <div className="edsec" data-testid="gc-shop-terms" style={{ marginTop: 14 }}>
      <div className="field">
        <label htmlFor={`${id}-extra`}>{t('gc.shop.terms.extra')}</label>
        <textarea
          id={`${id}-extra`}
          rows={4}
          maxLength={GIFT_CARD_SHOP.termsExtraMax}
          value={extra}
          disabled={readOnly}
          aria-describedby={`${id}-hint`}
          onChange={(e) => setExtra(e.target.value)}
        />
        <span id={`${id}-hint`} className="hint">
          {t('gc.shop.terms.hint', { max: GIFT_CARD_SHOP.termsExtraMax })}
        </span>
      </div>
      <p className="t-sm ink3" style={{ margin: '8px 0 0' }}>
        {t('gc.shop.terms.preview')}
      </p>
      <GiftCardTerms lines={lines} extra={text} className="gc-terms-preview" />
      {problem ? (
        <p className="field-error" role="alert">
          {problem}
        </p>
      ) : null}
      {readOnly ? null : (
        <div className="rowflex" style={{ marginTop: 10 }}>
          <button
            type="button"
            className="btn-secondary"
            disabled={save.isPending || text === (settings.termsExtra ?? null)}
            onClick={() => save.mutate()}
          >
            {t('gc.shop.terms.save')}
          </button>
        </div>
      )}
    </div>
  );
}

export function ProductEditor({
  kind,
  product,
  readOnly,
  canLinkType = false,
  target = 'location',
  onClose,
}: {
  kind: GiftCardKind;
  product: GiftCardProduct | null;
  readOnly: boolean;
  /** DR-174 h: the location may link its own reservation type to a shared package (giftcard.manage). */
  canLinkType?: boolean;
  target?: ProductTarget;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage ?? 'nl';
  const scope = useScope();
  const toast = useToast();
  const hq = target === 'hq';
  const refreshOwn = useRefreshGiftCards();
  const refreshShared = useRefreshSharedGiftCards();
  const refresh = hq ? refreshShared : refreshOwn;
  // A shared package has no reservation type: types belong to one location.
  const types = useReservationTypes(!hq);
  const key = useSubmitKey();
  const id = useId();
  const [name, setName] = useState(product?.name ?? '');
  const [description, setDescription] = useState(product?.description ?? '');
  const [amounts, setAmounts] = useState((product?.amountsCents ?? []).map((c) => centsText(c, lang)).join('; '));
  const [freeOn, setFreeOn] = useState(product ? product.customMinCents !== null : false);
  const [min, setMin] = useState(centsText(product?.customMinCents, lang));
  const [max, setMax] = useState(centsText(product?.customMaxCents, lang));
  const [price, setPrice] = useState(centsText(product?.priceCents, lang));
  const [guests, setGuests] = useState(String(product?.guests ?? 2));
  const [includes, setIncludes] = useState(product?.includes ?? '');
  const [months, setMonths] = useState(product ? String(product.validityMonths) : '');
  const [typeId, setTypeId] = useState(product?.reservationTypeId ?? '');
  // DR-174 h: head office lets each location link one of its own types to a shared package.
  const [linkOn, setLinkOn] = useState(product?.locationsMayLinkType ?? false);
  const [reminder, setReminder] = useState(product?.expiryReminder ?? true);
  const [active, setActive] = useState(product?.active ?? true);
  // The voucher design (DR-171 e): no colour follows the widget accent; head office has no images.
  const [ownColour, setOwnColour] = useState(product?.designColour !== null && product?.designColour !== undefined);
  const [colour, setColour] = useState(product?.designColour ?? '#7D7B57');
  const [imageId, setImageId] = useState<string | null>(product?.designImageId ?? null);
  const [messageOn, setMessageOn] = useState(product?.messageEnabled ?? true);
  const [problem, setProblem] = useState<string | null>(null);

  const amountList = amounts
    .split(/[;\n]/)
    .map((a) => a.trim())
    .filter(Boolean)
    .map(parseCents);
  const body = {
    kind,
    name: name.trim(),
    description: description.trim() || null,
    amountsCents: kind === 'gift_card' ? amountList.filter((c): c is number => c !== null) : [],
    customMinCents: kind === 'gift_card' && freeOn ? parseCents(min) : null,
    customMaxCents: kind === 'gift_card' && freeOn ? parseCents(max) : null,
    priceCents: kind === 'package' ? parseCents(price) : null,
    guests: kind === 'package' ? Number.parseInt(guests, 10) || null : null,
    includes: kind === 'package' ? includes.trim() || null : null,
    validityMonths: Number.parseInt(months, 10) || 0,
    active,
    reservationTypeId: kind === 'package' && !hq ? typeId || null : null,
    expiryReminder: reminder,
    designColour: ownColour ? colour.toUpperCase() : null,
    designImageId: hq ? null : imageId,
    messageEnabled: messageOn,
    locationsMayLinkType: hq && kind === 'package' ? linkOn : false,
  };
  const ready =
    body.name !== '' &&
    body.validityMonths >= 1 &&
    body.validityMonths <= GIFT_CARD_LIMITS.maxValidityMonths &&
    !amountList.includes(null) &&
    (kind === 'package'
      ? body.priceCents !== null && body.guests !== null
      : (body.amountsCents.length > 0 || freeOn) &&
        (!freeOn || (body.customMinCents !== null && body.customMaxCents !== null)));

  const save = useMutation({
    mutationFn: () => {
      const keyed = { idempotencyKey: key.current() };
      if (hq) {
        return product
          ? api.updateSharedGiftCardProduct(
              scope.organisationId,
              product.id,
              { ...body, version: product.version },
              keyed,
            )
          : api.createSharedGiftCardProduct(scope.organisationId, body, keyed);
      }
      return product
        ? api.updateGiftCardProduct(scope, product.id, { ...body, version: product.version }, keyed)
        : api.createGiftCardProduct(scope, body, keyed);
    },
    onSuccess: (saved) => {
      key.renew();
      toast.show(t('gc.products.saved', { name: saved.name }));
      onClose();
    },
    onError: (error) => {
      key.renew();
      setProblem(giftCardProblem(error, t));
    },
    onSettled: refresh,
  });
  const archive = useMutation({
    mutationFn: () =>
      hq
        ? api.archiveSharedGiftCardProduct(scope.organisationId, product!.id, product!.version)
        : api.archiveGiftCardProduct(scope, product!.id, product!.version),
    onSuccess: (saved) => {
      toast.show(t('gc.products.archived', { name: saved.name }));
      onClose();
    },
    onError: (error) => setProblem(giftCardProblem(error, t)),
    onSettled: refresh,
  });
  const field = (
    suffix: string,
    label: string,
    value: string,
    set: (v: string) => void,
    extra: { hint?: string; required?: boolean; decimal?: boolean; area?: boolean; max?: number } = {},
  ) => (
    <div className="field">
      <label htmlFor={`${id}-${suffix}`}>
        {label}
        {extra.required ? <span className="req">*</span> : null}
      </label>
      {extra.area ? (
        <textarea
          id={`${id}-${suffix}`}
          maxLength={extra.max ?? 500}
          value={value}
          disabled={readOnly}
          onChange={(e) => set(e.target.value)}
        />
      ) : (
        <input
          id={`${id}-${suffix}`}
          maxLength={extra.max ?? 80}
          inputMode={extra.decimal ? 'decimal' : undefined}
          autoComplete="off"
          value={value}
          disabled={readOnly}
          onChange={(e) => set(e.target.value)}
        />
      )}
      {extra.hint ? <span className="hint">{extra.hint}</span> : null}
    </div>
  );
  return (
    <form
      className="edcard"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !readOnly) key.once(() => save.mutateAsync());
      }}
    >
      <div className="edbar">
        <span className="saved">{t(`gc.kind.${kind}`)}</span>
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
        <h2>{product?.name ?? t(kind === 'package' ? 'gc.products.newPackage' : 'gc.products.newGiftCard')}</h2>
        {hq ? (
          <p className="meta">{t('gc.hq.editorHint')}</p>
        ) : product?.shared ? (
          <p className="meta">{t('gc.products.sharedHint')}</p>
        ) : null}
      </div>
      <div className="pbody">
        <div className="edsec">
          {field('name', t('gc.products.name'), name, setName, { required: true })}
          {field('desc', t('gc.products.description'), description, setDescription, { area: true })}
        </div>
        {kind === 'gift_card' ? (
          <div className="edsec">
            <h3>{t('gc.products.amounts')}</h3>
            {field('amounts', t('gc.products.fixed'), amounts, setAmounts, {
              hint: t('gc.products.fixedHint', { count: GIFT_CARD_LIMITS.fixedAmounts }),
              max: 200,
            })}
            <div className="linkrow" style={{ borderTop: 'none' }}>
              <span className="tx">
                <b>{t('gc.products.free')}</b>
                <span>{t('gc.products.freeHint')}</span>
              </span>
              <Switch label={t('gc.products.free')} checked={freeOn} disabled={readOnly} onChange={setFreeOn} />
            </div>
            {freeOn ? (
              <div className="rowflex" style={{ gap: 8 }}>
                {field('min', t('gc.products.min'), min, setMin, { decimal: true, max: 12 })}
                {field('max', t('gc.products.max'), max, setMax, { decimal: true, max: 12 })}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="edsec">
            <h3>{t('gc.products.package')}</h3>
            <div className="rowflex" style={{ gap: 8 }}>
              {field('price', t('gc.products.price'), price, setPrice, { required: true, decimal: true, max: 12 })}
              {field('guests', t('gc.products.guests'), guests, setGuests, { required: true, max: 3 })}
            </div>
            {field('includes', t('gc.products.includes'), includes, setIncludes, { area: true })}
            {hq ? (
              <>
                <p className="hint">{t('gc.hq.noType')}</p>
                <div className="linkrow" data-testid="gc-hq-link-type">
                  <span className="tx">
                    <b>{t('gc.hq.linkType')}</b>
                    <span>{t('gc.hq.linkTypeHint')}</span>
                  </span>
                  <Switch label={t('gc.hq.linkType')} checked={linkOn} disabled={readOnly} onChange={setLinkOn} />
                </div>
              </>
            ) : product?.shared ? (
              <SharedPackageTypeLink productId={product.id} readOnly={!canLinkType} />
            ) : (
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor={`${id}-type`}>{t('gc.products.type')}</label>
                <select
                  id={`${id}-type`}
                  value={typeId}
                  disabled={readOnly}
                  onChange={(e) => setTypeId(e.target.value)}
                >
                  <option value="">{t('gc.products.typeNone')}</option>
                  {(types.data?.items ?? [])
                    .filter((type) => type.active || type.id === typeId)
                    .map((type) => (
                      <option key={type.id} value={type.id}>
                        {type.name}
                      </option>
                    ))}
                </select>
                <span className="hint">{t('gc.products.typeHint')}</span>
              </div>
            )}
          </div>
        )}
        <div className="edsec">
          <h3>{t('gc.products.validity')}</h3>
          {field('months', t('gc.products.validityMonths'), months, setMonths, {
            required: true,
            max: 3,
            hint: t('gc.products.validityHint'),
          })}
          <div className="linkrow">
            <span className="tx">
              <b>{t('gc.products.reminder')}</b>
              <span>{t('gc.products.reminderHint')}</span>
            </span>
            <Switch label={t('gc.products.reminder')} checked={reminder} disabled={readOnly} onChange={setReminder} />
          </div>
          <div className="linkrow">
            <span className="tx">
              <b>{t('gc.products.onSale')}</b>
              <span>{t('gc.products.onSaleHint')}</span>
            </span>
            <Switch label={t('gc.products.onSale')} checked={active} disabled={readOnly} onChange={setActive} />
          </div>
        </div>
        <div className="edsec" data-section="design">
          <h3>{t('gc.products.design')}</h3>
          <p className="hint">{t('gc.products.designHint')}</p>
          <div className="linkrow" style={{ borderTop: 'none' }}>
            <span className="tx">
              <b>{t('gc.products.colourWidget')}</b>
              <span>{t('gc.products.colourWidgetHint')}</span>
            </span>
            <Switch
              label={t('gc.products.colourWidget')}
              checked={!ownColour}
              disabled={readOnly}
              onChange={(on) => setOwnColour(!on)}
            />
          </div>
          {ownColour ? (
            <div className="field">
              <label htmlFor={`${id}-colour`}>{t('gc.products.colour')}</label>
              <span className="rowflex" style={{ gap: 8, alignItems: 'center' }}>
                <input
                  id={`${id}-colour`}
                  type="color"
                  value={colour.toLowerCase()}
                  disabled={readOnly}
                  onChange={(e) => setColour(e.target.value)}
                  style={{ width: 56, height: 40, padding: 2 }}
                />
                <span className="mono ink2 t-sm">{colour.toUpperCase()}</span>
              </span>
            </div>
          ) : null}
          {hq ? (
            <p className="hint">{t('gc.hq.noImage')}</p>
          ) : (
            <ProductImageField value={imageId} onChange={setImageId} disabled={readOnly} />
          )}
          <div className="linkrow">
            <span className="tx">
              <b>{t('gc.products.message')}</b>
              <span>{t('gc.products.messageHint')}</span>
            </span>
            <Switch label={t('gc.products.message')} checked={messageOn} disabled={readOnly} onChange={setMessageOn} />
          </div>
        </div>
        {problem ? (
          <p className="field-error" role="alert">
            {problem}
          </p>
        ) : null}
      </div>
      {readOnly ? null : (
        <div className="pfoot">
          <button type="submit" className="btn-primary" disabled={!ready || save.isPending}>
            {t('gc.products.save')}
          </button>
          {product?.active ? (
            <button
              type="button"
              className="btn-secondary"
              disabled={archive.isPending}
              onClick={() => archive.mutate()}
            >
              {t('gc.products.archive')}
            </button>
          ) : null}
        </div>
      )}
    </form>
  );
}

/**
 * DR-174 h: on a shared (head office) package, the reservation type of this
 * location — one of its own active types, or none (a normal table) — so a
 * guest booking here with the package's code sees that type's times. Only
 * while head office allows it; otherwise a short note, and a link made before
 * is shown as not applying (it may still be removed). Saved on its own route
 * with the version read; the server checks every rule again.
 */
function SharedPackageTypeLink({ productId, readOnly }: { productId: string; readOnly: boolean }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const id = useId();
  const queryClient = useQueryClient();
  const linkKey = useGiftCardsKey('type-link', productId);
  const query = useGiftCardProductTypeLink(productId);
  const types = useReservationTypes();
  const [choice, setChoice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (reservationTypeId: string | null) =>
      api.updateGiftCardProductTypeLink(scope, productId, { reservationTypeId, version: query.data!.version }),
    onSuccess: (after) => {
      setProblem(null);
      setChoice(null);
      queryClient.setQueryData(linkKey, after);
      toast.show(t('gc.link.saved'));
    },
    onError: (error) => {
      setProblem(giftCardProblem(error, t));
      void query.refetch();
    },
  });
  if (query.isPending) return <LoadingState />;
  if (query.error || !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const link = query.data;
  const all = types.data?.items ?? [];
  const linkedName = all.find((type) => type.id === link.reservationTypeId)?.name ?? '';
  const value = choice ?? link.reservationTypeId ?? '';
  return (
    <div className="field" style={{ margin: 0 }} data-testid="gc-type-link">
      {link.allowed ? (
        <>
          <label htmlFor={`${id}-link`}>{t('gc.link.title')}</label>
          <select
            id={`${id}-link`}
            value={value}
            disabled={readOnly || save.isPending}
            aria-describedby={`${id}-link-hint`}
            onChange={(e) => setChoice(e.target.value)}
          >
            <option value="">{t('gc.link.none')}</option>
            {all
              .filter((type) => type.active || type.id === link.reservationTypeId)
              .map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                </option>
              ))}
          </select>
          <span id={`${id}-link-hint`} className="hint">
            {t('gc.link.hint')}
          </span>
          {readOnly ? null : (
            <div className="rowflex" style={{ marginTop: 8 }}>
              <button
                type="button"
                className="btn-secondary"
                disabled={save.isPending || value === (link.reservationTypeId ?? '')}
                onClick={() => save.mutate(value || null)}
              >
                {t('gc.link.save')}
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <span className="lbl">{t('gc.link.title')}</span>
          <p className="hint" role="note">
            {t('gc.link.hqDecides')}
          </p>
          {link.reservationTypeId ? (
            <>
              <p className="hint">{t('gc.link.kept', { name: linkedName })}</p>
              {readOnly ? null : (
                <button type="button" className="btn-text" disabled={save.isPending} onClick={() => save.mutate(null)}>
                  {t('gc.link.clear')}
                </button>
              )}
            </>
          ) : null}
        </>
      )}
      {problem ? (
        <p className="field-error" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The voucher image (DR-171 e): one of the location's widget images, or a new
 * upload through the same flow as the widget editor (scanned before guests
 * see it). Only for a location's own products; head office has no images.
 * Read and uploaded through the gift card image routes, so `giftcard.manage`
 * is enough — no `settings.modify` (DR-174 a).
 */
function ProductImageField({
  value,
  onChange,
  disabled,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const assets = useWidgetAssets('giftCard');
  const choices = (assets.query.data?.items ?? []).filter((a) => a.scanStatus === 'clean' && a.id !== value);
  return (
    <>
      <WidgetImageField
        label={t('gc.products.image')}
        value={value}
        onChange={onChange}
        disabled={disabled}
        assets={assets}
      />
      {choices.length ? (
        <div className="field" style={{ marginTop: 8 }}>
          <span className="lbl">{t('gc.products.imageChoose')}</span>
          <div
            className="rowflex"
            role="group"
            aria-label={t('gc.products.imageChoose')}
            style={{ flexWrap: 'wrap', gap: 6 }}
          >
            {choices.map((asset, index) => (
              <button
                key={asset.id}
                type="button"
                className="wde-image-thumb"
                data-asset={asset.id}
                aria-label={t('gc.products.imagePick', { n: index + 1 })}
                disabled={disabled}
                onClick={() => onChange(asset.id)}
              >
                <img src={assets.url(asset.id) ?? undefined} alt="" />
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}

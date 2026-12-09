import type {
  AgreementDiscountKind,
  AgreementProductGroup,
  CreateAgreementRequest,
  Reservation,
  ReservationAgreement,
} from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { useToast } from '../../ui/Toast';
import { useSubmitKey } from '../../lib/api/submit-key';
import { describeProblem } from './labels';
import { useScope } from './queries';

/**
 * FEAT-024 P5 part 3 (register DR-161 o; prototype `voordelenSectie`):
 * "Agreements and benefits" — a discount, a free product or another agreement
 * with the guest of this reservation. Nothing is charged or sent to a POS;
 * staff register the use ("Used"). The server checks every rule.
 */
const GROUPS: AgreementProductGroup[] = [
  'welcome',
  'soft_drinks',
  'beer',
  'wine',
  'coffee',
  'starters',
  'mains',
  'desserts',
];
const DISCOUNTS: AgreementDiscountKind[] = ['pct_bill', 'eur_bill', 'pct_group'];

interface Draft {
  kind: 'product' | 'discount' | 'other';
  productGroup: AgreementProductGroup;
  productName: string;
  quantity: number;
  per: 'person' | 'reservation';
  discountKind: AgreementDiscountKind;
  value: number;
  discountGroup: AgreementProductGroup;
  text: string;
  conditions: string;
}

// The prototype's starting point (vdLeeg): a dessert, 10% off the bill.
const EMPTY: Draft = {
  kind: 'product',
  productGroup: 'desserts',
  productName: '',
  quantity: 1,
  per: 'reservation',
  discountKind: 'pct_bill',
  value: 10,
  discountGroup: 'desserts',
  text: '',
  conditions: '',
};

type LabelInput = Pick<ReservationAgreement, 'kind' | 'productGroup' | 'productName' | 'discountKind' | 'value'> & {
  discountGroup: AgreementProductGroup | null;
  text: string | null;
};

/** What the agreement is, as staff read it: "free cava", "10% off the bill", "Own cake". */
export function agreementLabel(t: TFunction, a: LabelInput): string {
  if (a.kind === 'other') return (a.text ?? '').trim();
  if (a.kind === 'discount') {
    return t(`agreement.label.${a.discountKind}`, {
      value: a.value ?? 0,
      group: a.discountGroup ? t(`agreement.group.${a.discountGroup}`).toLowerCase() : '',
    });
  }
  const name = a.productName?.trim() || (a.productGroup ? t(`agreement.group.${a.productGroup}`) : '');
  return t('agreement.freeLabel', { name: name.toLowerCase() });
}

function statusText(t: TFunction, a: ReservationAgreement): string {
  if (a.kind === 'other') return t('agreement.statusOther');
  if (a.used === 0)
    return a.kind === 'discount' ? t('agreement.notApplied') : t('agreement.available', { count: a.total });
  if (a.used < a.total) return t('agreement.partly', { used: a.used, total: a.total });
  return a.kind === 'discount' ? t('agreement.applied') : t('agreement.usedAll');
}

function requestOf(d: Draft): CreateAgreementRequest {
  const conditions = d.conditions.trim() || null;
  if (d.kind === 'product') {
    return {
      kind: 'product',
      productGroup: d.productGroup,
      productName: d.productName.trim() || null,
      quantity: d.quantity,
      per: d.per,
      conditions,
    };
  }
  if (d.kind === 'discount') {
    return {
      kind: 'discount',
      discountKind: d.discountKind,
      value: d.value,
      discountGroup: d.discountKind === 'pct_group' ? d.discountGroup : null,
      conditions,
    };
  }
  return { kind: 'other', text: d.text.trim(), conditions };
}

export function AgreementsSection({ reservation }: { reservation: Reservation }) {
  const { t } = useTranslation();
  const scope = useScope();
  const can = useCan();
  const toast = useToast();
  const queryClient = useQueryClient();
  const submitKey = useSubmitKey();
  const id = useId();
  const key = ['agreements', scope.locationId, reservation.id];
  const query = useQuery({ queryKey: key, queryFn: () => api.agreements(scope, reservation.id) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const mayAdd = can('reservation.modify');
  const mayUse = can('reservation.service') || can('reservation.modify');
  const live = reservation.bookingStatus === 'confirmed' || reservation.bookingStatus === 'request';
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const fail = (error: unknown) => toast.show(describeProblem(error, t).messages.join(' '));

  const add = useMutation({
    mutationFn: (d: Draft) =>
      api.addAgreement(scope, reservation.id, requestOf(d), { idempotencyKey: submitKey.current() }),
    onSuccess: () => {
      submitKey.renew();
      setDraft(null);
      toast.show(t('agreement.added'));
    },
    onError: (error) => {
      submitKey.renew();
      fail(error);
    },
    onSettled: refresh,
  });
  const use = useMutation({
    mutationFn: (a: ReservationAgreement) => api.useAgreement(scope, reservation.id, a.id, a.version),
    onSuccess: (a) => toast.show(t('agreement.registered', { label: agreementLabel(t, a) })),
    onError: fail,
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (a: ReservationAgreement) => api.removeAgreement(scope, reservation.id, a.id, a.version),
    onSuccess: () => toast.show(t('agreement.removed')),
    onError: fail,
    onSettled: refresh,
  });

  const items = query.data?.items ?? [];
  if (!items.length && !draft) {
    // Nothing agreed: one quiet line, so the reservation itself stays on top; without the right, nothing.
    if (!mayAdd || !live) return null;
    return (
      <div className="edsec vd-leeg" id="edVoordelen">
        <span className="tx">
          <b>{t('agreement.title')}</b>
          <span>{t('agreement.none')}</span>
        </span>
        <button type="button" className="btn-secondary" onClick={() => setDraft(EMPTY)}>
          <Icon name="plus" /> {t('agreement.add')}
        </button>
      </div>
    );
  }

  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const chip = (on: boolean, label: string, onClick: () => void) => (
    <button key={label} type="button" className={`chip${on ? ' on' : ''}`} aria-pressed={on} onClick={onClick}>
      {label}
    </button>
  );
  const preview = draft
    ? agreementLabel(t, {
        kind: draft.kind,
        productGroup: draft.productGroup,
        productName: draft.productName,
        discountKind: draft.discountKind,
        value: draft.value,
        discountGroup: draft.discountKind === 'pct_group' ? draft.discountGroup : null,
        text: draft.text,
      })
    : '';

  return (
    <div className="edsec" id="edVoordelen">
      <h3>
        {t('agreement.title')} <span className="pill neu">{items.length}</span>
      </h3>
      <p className="sub">{t('agreement.sub')}</p>
      {items.map((a) => {
        const label = agreementLabel(t, a);
        const facts = [
          statusText(t, a),
          a.kind === 'product' && a.per === 'person'
            ? t('agreement.perPersonSuffix', { count: a.quantity ?? 1 })
            : null,
          a.conditions,
          a.usedBy ?? null,
        ].filter(Boolean);
        return (
          <div className="linkrow" key={a.id}>
            <span className="tx">
              <b>
                <Icon name={a.kind === 'discount' ? 'pct' : a.kind === 'other' ? 'chat' : 'gift'} /> {label}
              </b>
              <span>{facts.join(' · ')}</span>
            </span>
            <span className="rowflex" style={{ gap: 6 }}>
              {a.total > a.used && mayUse && live ? (
                <button type="button" className="btn-secondary" disabled={use.isPending} onClick={() => use.mutate(a)}>
                  {t('agreement.use')}
                </button>
              ) : null}
              {mayAdd && a.used === 0 ? (
                <button
                  type="button"
                  className="btn-quiet"
                  aria-label={t('agreement.remove', { label })}
                  title={t('agreement.remove', { label })}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(a)}
                >
                  <Icon name="trash" />
                </button>
              ) : null}
            </span>
          </div>
        );
      })}
      {draft ? (
        <div className="card pad14 vd-form">
          <div className="field">
            <span className="label" id={`${id}-kind`}>
              {t('agreement.kind')}
            </span>
            <div className="rowflex chips" role="group" aria-labelledby={`${id}-kind`}>
              {chip(draft.kind === 'product', t('agreement.kindProduct'), () => set({ kind: 'product' }))}
              {chip(draft.kind === 'discount', t('agreement.kindDiscount'), () => set({ kind: 'discount' }))}
              {chip(draft.kind === 'other', t('agreement.kindOther'), () => set({ kind: 'other' }))}
            </div>
          </div>
          {draft.kind === 'product' ? (
            <>
              <div className="field">
                <span className="label" id={`${id}-group`}>
                  {t('agreement.groupLabel')}
                </span>
                <div className="rowflex chips" role="group" aria-labelledby={`${id}-group`}>
                  {GROUPS.map((g) =>
                    chip(draft.productGroup === g, t(`agreement.group.${g}`), () => set({ productGroup: g })),
                  )}
                </div>
              </div>
              <div className="fgrid2">
                <div className="field">
                  <label htmlFor={`${id}-product`}>{t('agreement.product')}</label>
                  <input
                    id={`${id}-product`}
                    type="text"
                    maxLength={80}
                    value={draft.productName}
                    placeholder={t('agreement.productPlaceholder')}
                    onChange={(e) => set({ productName: e.target.value })}
                  />
                </div>
                <div className="field">
                  <span className="label">{t('agreement.quantity')}</span>
                  <div className="stepper">
                    <button
                      type="button"
                      aria-label={t('agreement.less')}
                      onClick={() => set({ quantity: Math.max(1, draft.quantity - 1) })}
                    >
                      −
                    </button>
                    <span className="val">{draft.quantity}</span>
                    <button
                      type="button"
                      aria-label={t('agreement.more')}
                      onClick={() => set({ quantity: Math.min(20, draft.quantity + 1) })}
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>
              <div className="field">
                <span className="label" id={`${id}-per`}>
                  {t('agreement.applies')}
                </span>
                <div className="rowflex chips" role="group" aria-labelledby={`${id}-per`}>
                  {chip(draft.per === 'person', t('agreement.perPerson'), () => set({ per: 'person' }))}
                  {chip(draft.per !== 'person', t('agreement.perReservation'), () => set({ per: 'reservation' }))}
                </div>
              </div>
            </>
          ) : draft.kind === 'discount' ? (
            <>
              <div className="field">
                <span className="label" id={`${id}-dk`}>
                  {t('agreement.kindDiscount')}
                </span>
                <div className="rowflex chips" role="group" aria-labelledby={`${id}-dk`}>
                  {DISCOUNTS.map((k) =>
                    chip(draft.discountKind === k, t(`agreement.dk.${k}`), () => set({ discountKind: k })),
                  )}
                </div>
              </div>
              <div className="field">
                <label htmlFor={`${id}-value`}>
                  {draft.discountKind === 'eur_bill' ? t('agreement.amount') : t('agreement.percentage')}
                </label>
                <input
                  id={`${id}-value`}
                  type="number"
                  inputMode="decimal"
                  min={1}
                  max={draft.discountKind === 'eur_bill' ? 500 : 100}
                  step={1}
                  value={draft.value}
                  onChange={(e) => set({ value: Number(e.target.value) || 0 })}
                />
              </div>
              {draft.discountKind === 'pct_group' ? (
                <div className="field">
                  <span className="label" id={`${id}-dgroup`}>
                    {t('agreement.groupLabel')}
                  </span>
                  <div className="rowflex chips" role="group" aria-labelledby={`${id}-dgroup`}>
                    {GROUPS.map((g) =>
                      chip(draft.discountGroup === g, t(`agreement.group.${g}`), () => set({ discountGroup: g })),
                    )}
                  </div>
                </div>
              ) : null}
            </>
          ) : (
            <div className="field">
              <label htmlFor={`${id}-text`}>{t('agreement.text')}</label>
              <input
                id={`${id}-text`}
                type="text"
                maxLength={80}
                value={draft.text}
                placeholder={t('agreement.textPlaceholder')}
                onChange={(e) => set({ text: e.target.value })}
              />
            </div>
          )}
          <div className="field">
            <label htmlFor={`${id}-cond`}>{t('agreement.conditions')}</label>
            <input
              id={`${id}-cond`}
              type="text"
              maxLength={160}
              value={draft.conditions}
              placeholder={t('agreement.optional')}
              onChange={(e) => set({ conditions: e.target.value })}
            />
          </div>
          <p className="t-sm ink2 vd-becomes">
            {t('agreement.becomes')} <b>{preview || '—'}</b>
          </p>
          <div className="rowflex" style={{ gap: 8 }}>
            <button
              type="button"
              className="btn-primary"
              disabled={!preview || add.isPending}
              onClick={() => add.mutate(draft)}
            >
              <Icon name="check" /> {t('agreement.save')}
            </button>
            <button type="button" className="btn-text" onClick={() => setDraft(null)}>
              {t('common.cancel')}
            </button>
          </div>
        </div>
      ) : mayAdd && live ? (
        <button type="button" className="btn-secondary vd-add" onClick={() => setDraft(EMPTY)}>
          <Icon name="plus" /> {t('agreement.add')}
        </button>
      ) : null}
    </div>
  );
}

import { GIFT_CARD_SHOP, type GiftCardDetail, type GiftCardEntry, type Locale } from '@guestit/contracts';
import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { useSubmitKey } from '../../lib/api/submit-key';
import { formatBusinessDate, formatDateTime } from '../../lib/i18n';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { ErrorState, LoadingState } from '../../ui/States';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import {
  STATUS_PILL,
  centsText,
  giftCardProblem,
  parseCents,
  useGiftCard,
  useMoney,
  useRefreshGiftCards,
} from './queries';

/**
 * The card in the side panel (FEAT-025 § 4): what was sold, the balance, how
 * to redeem it, the reservations it is reserved for, every entry with who and
 * when, and the voucher (resend, PDF). Corrections: undo a redemption with a
 * reason (the same business day with giftcard.redeem, later giftcard.adjust —
 * the server decides), extend and cancel (giftcard.adjust).
 */
export function GiftCardPanel({
  id,
  onClose,
  reservationId = null,
}: {
  id: string;
  onClose: () => void;
  /** Opened for a reservation: a redemption is linked to it. */
  reservationId?: string | null;
}) {
  const { t } = useTranslation();
  const query = useGiftCard(id);
  return (
    <div className="edcard giftcard">
      <div className="edbar">
        <span className="saved">{t('gc.detail.label')}</span>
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
      {query.isPending ? (
        <LoadingState />
      ) : query.error || !query.data ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <CardBody card={query.data} reservationId={reservationId} />
      )}
    </div>
  );
}

function CardBody({ card, reservationId }: { card: GiftCardDetail; reservationId: string | null }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const can = useCan();
  const money = useMoney();
  const scope = useScope();
  const toast = useToast();
  const refresh = useRefreshGiftCards();
  const onError = (error: unknown) => toast.show(giftCardProblem(error, t));
  const resend = useMutation({
    mutationFn: () => api.resendGiftCardVoucher(scope, card.id),
    onSuccess: ({ toMasked }) => toast.show(t('gc.detail.resent', { to: toMasked })),
    onError,
  });
  const pdf = useMutation({
    mutationFn: () => api.giftCardVoucherPdf(scope, card.id),
    onSuccess: ({ blob, filename }) => {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    },
    onError,
  });
  const release = useMutation({
    mutationFn: (claimId: string) => api.releaseGiftCardClaim(scope, card.id, claimId, card.version),
    onSuccess: () => toast.show(t('gc.claims.released')),
    onError,
    onSettled: refresh,
  });
  const active = card.status === 'active';
  return (
    <>
      <div className="edtitle">
        <div className="spread">
          <div style={{ minWidth: 0 }}>
            <h2>{card.productName}</h2>
            <p className="meta mono">
              {t(`gc.kind.${card.kind}`)} · •••• {card.codeLast4}
            </p>
          </div>
          <span className={`pill ${STATUS_PILL[card.status]}`}>{t(`gc.status.${card.status}`)}</span>
        </div>
      </div>
      <div className="pbody">
        <div className="edsec">
          <dl className="bxdl">
            <div>
              <dt>{t('gc.detail.balance')}</dt>
              <dd>
                <b className="mono" data-testid="gc-balance">
                  {money(card.balanceCents, card.currency)}
                </b>{' '}
                <span className="ink3">{t('gc.of', { amount: money(card.initialCents, card.currency) })}</span>
              </dd>
            </div>
            {card.kind === 'package' ? (
              <div>
                <dt>{t('gc.detail.package')}</dt>
                <dd>
                  {t('gc.detail.guests', { count: card.packageGuests ?? 0 })}
                  {card.packageIncludes ? <div className="t-sm ink2">{card.packageIncludes}</div> : null}
                </dd>
              </div>
            ) : null}
            <div>
              <dt>{t('gc.detail.expires')}</dt>
              <dd>{formatBusinessDate(card.expiresOn, locale)}</dd>
            </div>
            <div>
              <dt>{t('gc.detail.buyer')}</dt>
              <dd>
                {card.buyerName}
                {card.buyerEmail ? <div className="t-sm ink3">{card.buyerEmail}</div> : null}
              </dd>
            </div>
            {card.recipientName ? (
              <div>
                <dt>{t('gc.detail.recipient')}</dt>
                <dd>{card.recipientName}</dd>
              </div>
            ) : null}
            {card.message ? (
              <div>
                <dt>{t('gc.detail.message')}</dt>
                <dd style={{ whiteSpace: 'pre-line' }}>{card.message}</dd>
              </div>
            ) : null}
            <div>
              <dt>{t('gc.detail.sold')}</dt>
              <dd>
                {t('gc.detail.soldLine', {
                  date: formatBusinessDate(card.issuedOn, locale),
                  method: t(`gc.payment.${card.paymentMethod}`),
                })}
              </dd>
            </div>
          </dl>
        </div>

        {active && can('giftcard.redeem') ? (
          <div className="edsec">
            <h3>{t('gc.redeem.section')}</h3>
            <RedeemForm card={card} reservationId={reservationId} />
          </div>
        ) : null}

        {card.claims.length ? (
          <div className="edsec">
            <h3>{t('gc.claims.title')}</h3>
            <p className="sub">{t('gc.claims.sub')}</p>
            {card.claims.map((claim) => (
              <div className="linkrow" key={claim.id} data-claim={claim.status}>
                <span className="tx">
                  <b>{t(`gc.claims.status.${claim.status}`)}</b>
                  <span>{t('gc.claims.since', { at: formatDateTime(claim.createdAt, locale) })}</span>
                </span>
                {claim.status === 'reserved' && can('giftcard.redeem') ? (
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={release.isPending}
                    onClick={() => release.mutate(claim.id)}
                  >
                    {t('gc.claims.release')}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}

        <div className="edsec">
          <h3>{t('gc.entries.title')}</h3>
          <ol className="gcentries" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {[...card.entries].reverse().map((entry) => (
              <EntryRow key={entry.id} card={card} entry={entry} />
            ))}
          </ol>
        </div>

        {can('giftcard.adjust') ? <Corrections card={card} /> : null}
      </div>
      <div className="pfoot">
        <button type="button" className="btn-secondary" disabled={pdf.isPending} onClick={() => pdf.mutate()}>
          <Icon name="file" /> {t('gc.detail.pdf')}
        </button>
        {can('giftcard.sell') && card.buyerEmail ? (
          <button type="button" className="btn-secondary" disabled={resend.isPending} onClick={() => resend.mutate()}>
            <Icon name="inbox" /> {t('gc.detail.resend')}
          </button>
        ) : null}
      </div>
    </>
  );
}

/** Redeem: an amount off a gift card (at most the balance), or the package whole. */
export function RedeemForm({
  card,
  reservationId,
  onDone,
}: {
  card: GiftCardDetail;
  reservationId: string | null;
  onDone?: (card: GiftCardDetail) => void;
}) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const scope = useScope();
  const toast = useToast();
  const refresh = useRefreshGiftCards();
  const key = useSubmitKey();
  const id = useId();
  const [amount, setAmount] = useState(centsText(card.balanceCents, i18n.resolvedLanguage ?? 'nl'));
  const [problem, setProblem] = useState<string | null>(null);
  const cents = card.kind === 'package' ? null : parseCents(amount);
  const redeem = useMutation({
    mutationFn: () =>
      api.redeemGiftCard(
        scope,
        card.id,
        {
          ...(card.kind === 'gift_card' ? { amountCents: cents! } : {}),
          reservationId,
          version: card.version,
        },
        { idempotencyKey: key.current() },
      ),
    onSuccess: (after) => {
      key.renew();
      setProblem(null);
      toast.show(
        card.kind === 'package'
          ? t('gc.redeem.donePackage')
          : t('gc.redeem.done', {
              amount: money(cents!, card.currency),
              left: money(after.balanceCents, after.currency),
            }),
      );
      onDone?.(after);
    },
    onError: (error) => {
      key.renew();
      setProblem(giftCardProblem(error, t));
    },
    onSettled: refresh,
  });
  const tooMuch = cents !== null && cents > card.balanceCents;
  const invalid = card.kind === 'gift_card' && (cents === null || cents < 1 || tooMuch);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!invalid) key.once(() => redeem.mutateAsync());
      }}
    >
      {card.kind === 'gift_card' ? (
        <div className="field">
          <label htmlFor={`${id}-amount`}>{t('gc.redeem.amount')}</label>
          <input
            id={`${id}-amount`}
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            className={invalid && amount ? 'bad' : undefined}
            aria-describedby={`${id}-hint`}
            onChange={(e) => setAmount(e.target.value)}
          />
          <span className="hint" id={`${id}-hint`}>
            {tooMuch
              ? t('gc.redeem.tooMuch', { balance: money(card.balanceCents, card.currency) })
              : t('gc.redeem.amountHint', { balance: money(card.balanceCents, card.currency) })}
          </span>
        </div>
      ) : (
        <p className="sub">{t('gc.redeem.packageHint', { count: card.packageGuests ?? 0 })}</p>
      )}
      {problem ? (
        <p className="field-error" role="alert">
          {problem}
        </p>
      ) : null}
      <button type="submit" className="btn-primary" disabled={invalid || redeem.isPending}>
        <Icon name="check" /> {t(card.kind === 'package' ? 'gc.redeem.submitPackage' : 'gc.redeem.submit')}
      </button>
    </form>
  );
}

function EntryRow({ card, entry }: { card: GiftCardDetail; entry: GiftCardEntry }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  const can = useCan();
  const money = useMoney();
  const scope = useScope();
  const toast = useToast();
  const refresh = useRefreshGiftCards();
  const key = useSubmitKey();
  const id = useId();
  const [undoing, setUndoing] = useState(false);
  const [reason, setReason] = useState('');
  const reverse = useMutation({
    mutationFn: () =>
      api.reverseGiftCardEntry(
        scope,
        card.id,
        { entryId: entry.id, reason: reason.trim(), version: card.version },
        { idempotencyKey: key.current() },
      ),
    onSuccess: () => {
      key.renew();
      setUndoing(false);
      setReason('');
      toast.show(t('gc.entries.reversed'));
    },
    onError: (error) => {
      key.renew();
      toast.show(giftCardProblem(error, t));
    },
    onSettled: refresh,
  });
  const reversible =
    entry.kind === 'redeem' && !entry.reversedByEntryId && card.status !== 'cancelled' && can('giftcard.redeem');
  return (
    <li className="linkrow" data-entry={entry.kind}>
      <span className="tx">
        <b>
          {t(`gc.entries.kind.${entry.kind}`)}
          {entry.amountCents ? <span className="mono"> {money(entry.amountCents, card.currency)}</span> : null}
          {entry.reversedByEntryId ? <span className="pill neu"> {t('gc.entries.undone')}</span> : null}
        </b>
        <span>
          {formatDateTime(entry.occurredAt, locale)}
          {entry.actorName ? ` · ${entry.actorName}` : entry.actorUserId ? '' : ` · ${t('gc.entries.system')}`}
          {entry.kind === 'extend' && entry.expiresOn
            ? ` · ${t('gc.entries.until', { date: formatBusinessDate(entry.expiresOn, locale) })}`
            : ''}
          {entry.reason ? ` · ${entry.reason}` : ''}
        </span>
        {undoing ? (
          <form
            className="rowflex"
            style={{ gap: 6, marginTop: 6 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (reason.trim()) key.once(() => reverse.mutateAsync());
            }}
          >
            <label className="sr-only" htmlFor={`${id}-reason`}>
              {t('gc.entries.reason')}
            </label>
            <input
              id={`${id}-reason`}
              maxLength={300}
              placeholder={t('gc.entries.reason')}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <button type="submit" className="btn-secondary" disabled={!reason.trim() || reverse.isPending}>
              {t('gc.entries.confirmUndo')}
            </button>
          </form>
        ) : null}
      </span>
      <span className="mono ink3 t-sm">{money(entry.balanceAfterCents, card.currency)}</span>
      {reversible && !undoing ? (
        <button type="button" className="btn-text" onClick={() => setUndoing(true)}>
          {t('gc.entries.undo')}
        </button>
      ) : null}
    </li>
  );
}

/**
 * P2 (ADR 0020, Proposed): refund a card bought online (giftcard.adjust) with a
 * reason. The server checks everything — unused, within the withdrawal
 * period, sold here — and asks the payment provider; on success the card is
 * cancelled. Each refusal is explained in words; when the provider cannot
 * refund through the API, the answer says to refund in its admin and then
 * cancel the card below.
 */
function RefundForm({ card }: { card: GiftCardDetail }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const refresh = useRefreshGiftCards();
  const key = useSubmitKey();
  const id = useId();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const refund = useMutation({
    mutationFn: () =>
      api.refundGiftCard(
        scope,
        card.id,
        { reason: reason.trim(), version: card.version },
        { idempotencyKey: key.current() },
      ),
    onSuccess: () => {
      key.renew();
      setReason('');
      setProblem(null);
      toast.show(t('gc.refund.done'));
    },
    onError: (error) => {
      key.renew();
      setProblem(giftCardProblem(error, t));
    },
    onSettled: refresh,
  });
  return (
    <form
      className="field"
      data-testid="gc-refund"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim()) key.once(() => refund.mutateAsync());
      }}
    >
      <h3>{t('gc.refund.title')}</h3>
      <p className="sub">{t('gc.refund.hint', { days: GIFT_CARD_SHOP.withdrawalDays })}</p>
      <label htmlFor={`${id}-refund`}>{t('gc.refund.reason')}</label>
      <div className="rowflex" style={{ gap: 6 }}>
        <input id={`${id}-refund`} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        <button type="submit" className="btn-danger" disabled={!reason.trim() || refund.isPending}>
          {t('gc.refund.submit')}
        </button>
      </div>
      {problem ? (
        <p className="field-error" role="alert">
          {problem}
        </p>
      ) : null}
    </form>
  );
}

function Corrections({ card }: { card: GiftCardDetail }) {
  const { t } = useTranslation();
  const scope = useScope();
  const toast = useToast();
  const refresh = useRefreshGiftCards();
  const extendKey = useSubmitKey();
  const cancelKey = useSubmitKey();
  const id = useId();
  const [expiresOn, setExpiresOn] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const extend = useMutation({
    mutationFn: () =>
      api.extendGiftCard(scope, card.id, { expiresOn, version: card.version }, { idempotencyKey: extendKey.current() }),
    onSuccess: () => {
      extendKey.renew();
      setExpiresOn('');
      toast.show(t('gc.adjust.extended'));
    },
    onError: (error) => {
      extendKey.renew();
      toast.show(giftCardProblem(error, t));
    },
    onSettled: refresh,
  });
  const cancel = useMutation({
    mutationFn: () =>
      api.cancelGiftCard(
        scope,
        card.id,
        { reason: cancelReason.trim(), version: card.version },
        { idempotencyKey: cancelKey.current() },
      ),
    onSuccess: () => {
      cancelKey.renew();
      setCancelReason('');
      toast.show(t('gc.adjust.cancelled'));
    },
    onError: (error) => {
      cancelKey.renew();
      toast.show(giftCardProblem(error, t));
    },
    onSettled: refresh,
  });
  if (card.status === 'cancelled' || card.status === 'used') return null;
  return (
    <div className="edsec">
      {card.paymentMethod === 'online' && card.status === 'active' ? <RefundForm card={card} /> : null}
      <h3>{t('gc.adjust.title')}</h3>
      <form
        className="field"
        onSubmit={(e) => {
          e.preventDefault();
          if (expiresOn > card.expiresOn) extendKey.once(() => extend.mutateAsync());
        }}
      >
        <label htmlFor={`${id}-extend`}>{t('gc.adjust.extend')}</label>
        <div className="rowflex" style={{ gap: 6 }}>
          <input
            id={`${id}-extend`}
            type="date"
            min={card.expiresOn}
            value={expiresOn}
            onChange={(e) => setExpiresOn(e.target.value)}
          />
          <button type="submit" className="btn-secondary" disabled={!(expiresOn > card.expiresOn) || extend.isPending}>
            {t('gc.adjust.extendSubmit')}
          </button>
        </div>
        <span className="hint">{t('gc.adjust.extendHint')}</span>
      </form>
      {card.status === 'active' ? (
        <form
          className="field"
          style={{ margin: 0 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (cancelReason.trim()) cancelKey.once(() => cancel.mutateAsync());
          }}
        >
          <label htmlFor={`${id}-cancel`}>{t('gc.adjust.cancel')}</label>
          <div className="rowflex" style={{ gap: 6 }}>
            <input
              id={`${id}-cancel`}
              maxLength={300}
              placeholder={t('gc.adjust.cancelReason')}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
            <button type="submit" className="btn-danger" disabled={!cancelReason.trim() || cancel.isPending}>
              {t('gc.adjust.cancelSubmit')}
            </button>
          </div>
          <span className="hint">{t('gc.adjust.cancelHint')}</span>
        </form>
      ) : null}
    </div>
  );
}

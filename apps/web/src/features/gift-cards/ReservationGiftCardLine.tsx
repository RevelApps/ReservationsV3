import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api/endpoints';
import { useCan } from '../../lib/session/permissions';
import { Icon } from '../../ui/Icon';
import { useToast } from '../../ui/Toast';
import { useScope } from '../reservations/queries';
import { RedeemForm } from './GiftCardPanel';
import { STATUS_PILL, giftCardProblem, useMoney, useRefreshGiftCards, useReservationGiftCard } from './queries';

/**
 * The reservation editor's line "Cadeaubon/arrangement" (FEAT-025 § 4; P1
 * slice 3b, DR-170): a package reserved through the booking page, or a gift
 * card the guest said they would bring (nothing deducted before the visit).
 * Staff redeem it here, linked to this reservation, or release a reserved
 * package — after a no-show, for example. Shown with giftcard.read only.
 */
export function ReservationGiftCardLine({ reservationId }: { reservationId: string }) {
  const { t } = useTranslation();
  const can = useCan();
  const money = useMoney();
  const scope = useScope();
  const toast = useToast();
  const refresh = useRefreshGiftCards();
  const query = useReservationGiftCard(reservationId, can('giftcard.read'));
  const release = useMutation({
    mutationFn: (v: { cardId: string; claimId: string; version: number }) =>
      api.releaseGiftCardClaim(scope, v.cardId, v.claimId, v.version),
    onSuccess: () => toast.show(t('gc.claims.released')),
    onError: (error) => toast.show(giftCardProblem(error, t)),
    onSettled: refresh,
  });
  const detail = useMutation({ mutationFn: (id: string) => api.giftCard(scope, id) });
  const line = query.data?.line;
  if (!line) return null;
  const { claim, card } = line;
  const open = card.status === 'active' && (claim.status === 'reserved' || claim.status === 'noted');
  return (
    <div className="edsec bxpanel" data-info="gift-card" data-claim={claim.status}>
      <h3>
        <Icon name="gift" /> {t(claim.kind === 'package' ? 'gc.line.package' : 'gc.line.giftCard')}
      </h3>
      <p className="sub">
        {card.productName} · <span className="mono">•••• {card.codeLast4}</span>
      </p>
      <dl className="bxdl">
        <div>
          <dt>{t('gc.line.state')}</dt>
          <dd>
            <span className={`pill ${claim.status === 'released' ? 'neu' : STATUS_PILL[card.status]}`}>
              {t(`gc.line.status.${claim.status}`)}
            </span>
          </dd>
        </div>
        {claim.kind === 'gift_card' ? (
          <div>
            <dt>{t('gc.detail.balance')}</dt>
            <dd className="mono">{money(card.balanceCents, card.currency)}</dd>
          </div>
        ) : null}
      </dl>
      {open && can('giftcard.redeem') ? (
        detail.data ? (
          <RedeemForm card={detail.data} reservationId={reservationId} onDone={() => detail.reset()} />
        ) : (
          <div className="rowflex" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-secondary"
              disabled={detail.isPending}
              onClick={() => detail.mutate(card.id)}
            >
              <Icon name="check" /> {t('gc.line.redeem')}
            </button>
            {claim.status === 'reserved' ? (
              <button
                type="button"
                className="btn-text"
                disabled={release.isPending}
                onClick={() => release.mutate({ cardId: card.id, claimId: claim.id, version: card.version })}
              >
                {t('gc.claims.release')}
              </button>
            ) : null}
          </div>
        )
      ) : null}
    </div>
  );
}

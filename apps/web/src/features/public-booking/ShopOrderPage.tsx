import type { Locale, PublicGiftCardOrder } from '@guestit/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api/client';
import { useSubmitKey } from '../../lib/api/submit-key';
import { formatMoney } from '../../lib/i18n';
import { LoadingState } from '../../ui/States';
import { publicApi } from './api';
import { PublicShell } from './PublicShell';
import { publicImageUrl, WidgetImages } from './widget-images';

/** How often the page asks while the payment or the voucher is on its way, and for how long. */
export const ORDER_POLL = { everyMs: 2_000, forMs: 120_000 };
const WAITING = new Set<PublicGiftCardOrder['status']>(['open', 'paid']);

/**
 * The return page of an online order, /shop/<slug>/order/<token> (FEAT-025
 * P2; ADR 0020, Proposed): where the payment provider sends the guest back.
 * It asks the order's status every two seconds while the payment or the
 * voucher is on its way (each ask also re-checks the order with the
 * provider), and stops when the voucher is sent, the order ended, or after two
 * minutes. Never the code: the voucher goes by e-mail.
 *
 * The simulated provider (development and tests only; it never takes money)
 * sends the guest here with `?simulated=1`: the page then shows a test
 * checkout where the guest chooses "paid" or "cancelled", and continues as
 * after a real payment.
 */
export function ShopOrderPage() {
  const { slug = '' } = useParams();
  const images = useMemo(() => ({ url: publicImageUrl(slug) }), [slug]);
  return (
    <WidgetImages value={images}>
      <ShopOrderBody slug={slug} />
    </WidgetImages>
  );
}

function ShopOrderBody({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const { token = '' } = useParams();
  const [search] = useSearchParams();
  const testCheckout = search.get('simulated') === '1';
  // After two minutes of waiting the page stops asking and offers a button to ask again.
  const [round, setRound] = useState(0);
  const [slowRound, setSlowRound] = useState<number | null>(null);
  const slow = slowRound === round;
  useEffect(() => {
    const timer = window.setTimeout(() => setSlowRound(round), ORDER_POLL.forMs);
    return () => window.clearTimeout(timer);
  }, [round]);
  const location = useQuery({
    queryKey: ['pub', 'location', slug],
    queryFn: () => publicApi.location(slug),
    retry: false,
  });
  const order = useQuery({
    queryKey: ['pub', 'shop-order', slug, token],
    queryFn: () => publicApi.shopOrder(slug, token),
    retry: false,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      // On the test checkout nothing happens until the guest chooses.
      if (slow || !status || !WAITING.has(status) || (testCheckout && status === 'open')) return false;
      return ORDER_POLL.everyMs;
    },
  });
  useEffect(() => {
    document.title = t('pub.shop.order.documentTitle');
  }, [t]);

  const shell = location.data ?? undefined;
  if (order.isPending || location.isPending) {
    return (
      <PublicShell>
        <LoadingState label={t('pub.shop.order.loading')} />
      </PublicShell>
    );
  }
  if (order.isError || !order.data) {
    const missing = order.error instanceof ApiError && order.error.status === 404;
    return (
      <PublicShell location={shell}>
        <div className="pub-state" role={missing ? undefined : 'alert'}>
          {missing ? (
            <>
              <h1>{t('pub.shop.order.notFound.title')}</h1>
              <p>{t('pub.shop.order.notFound.body')}</p>
            </>
          ) : (
            <>
              <h1>{t('pub.loadFailed')}</h1>
              <button type="button" className="pub-cta" onClick={() => void order.refetch()}>
                {t('pub.retry')}
              </button>
            </>
          )}
        </div>
      </PublicShell>
    );
  }
  const data = order.data;
  return (
    <PublicShell location={shell}>
      {testCheckout && data.simulated && data.status === 'open' ? (
        <TestCheckout slug={slug} token={token} order={data} onDone={() => setRound((n) => n + 1)} />
      ) : (
        <OrderStatus
          slug={slug}
          order={data}
          slow={slow}
          onCheck={() => {
            setRound((n) => n + 1);
            void order.refetch();
          }}
        />
      )}
    </PublicShell>
  );
}

function Summary({ order }: { order: PublicGiftCardOrder }) {
  const { t, i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  return (
    <dl className="pub-sum">
      <div>
        <dt>{t('pub.shop.order.product')}</dt>
        <dd>{order.productName}</dd>
      </div>
      <div>
        <dt>{t('pub.shop.order.amount')}</dt>
        <dd>{formatMoney(order.amountCents, order.currency, locale)}</dd>
      </div>
      {order.recipientName ? (
        <div>
          <dt>{t('pub.shop.order.recipient')}</dt>
          <dd>{order.recipientName}</dd>
        </div>
      ) : null}
    </dl>
  );
}

function OrderStatus({
  slug,
  order,
  slow,
  onCheck,
}: {
  slug: string;
  order: PublicGiftCardOrder;
  slow: boolean;
  onCheck: () => void;
}) {
  const { t } = useTranslation();
  const waiting = WAITING.has(order.status);
  const ended = order.status === 'cancelled' || order.status === 'expired' || order.status === 'failed';
  return (
    <div className="pub-flow pub-shop-order" data-status={order.status}>
      {order.simulated ? (
        <p className="pub-note pub-warn" role="note">
          {t('pub.shop.simulated')}
        </p>
      ) : null}
      <div className="pub-shop-status" aria-live="polite">
        <h1>{t(`pub.shop.order.status.${order.status}.title`)}</h1>
        <p>{t(`pub.shop.order.status.${order.status}.body`, { email: order.emailMasked })}</p>
      </div>
      <Summary order={order} />
      {waiting && !slow ? <LoadingState /> : null}
      {waiting && slow ? (
        <>
          <p className="pub-note">{t('pub.shop.order.slow')}</p>
          <button type="button" className="pub-secondary pub-shop-check" onClick={onCheck}>
            {t('pub.shop.order.check')}
          </button>
        </>
      ) : null}
      {ended ? (
        <a className="pub-cta pub-shop-again" href={`/shop/${encodeURIComponent(slug)}`}>
          {t('pub.shop.order.retry')}
        </a>
      ) : null}
    </div>
  );
}

function TestCheckout({
  slug,
  token,
  order,
  onDone,
}: {
  slug: string;
  token: string;
  order: PublicGiftCardOrder;
  /** The waiting starts now: the two minutes count from the guest's choice. */
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const key = useSubmitKey();
  const simulate = useMutation({
    mutationFn: (outcome: 'paid' | 'cancelled') => publicApi.simulateShopPayment(slug, token, outcome, key.current()),
    onSuccess: (after) => {
      queryClient.setQueryData(['pub', 'shop-order', slug, token], after);
      onDone();
      // On to the return page, as the provider's checkout would send the guest.
      void navigate(`/shop/${encodeURIComponent(slug)}/order/${encodeURIComponent(token)}`, { replace: true });
    },
    onError: () => key.renew(),
  });
  const choose = (outcome: 'paid' | 'cancelled') => key.once(() => simulate.mutateAsync(outcome));
  return (
    <div className="pub-flow pub-shop-test" data-status="test-checkout">
      <p className="pub-note pub-warn" role="note">
        {t('pub.shop.simulated')}
      </p>
      <h1>{t('pub.shop.order.simulate.title')}</h1>
      <p>{t('pub.shop.order.simulate.body')}</p>
      <Summary order={order} />
      {simulate.isError ? (
        <p className="pub-note pub-warn" role="alert">
          {t('pub.shop.order.simulate.failed')}
        </p>
      ) : null}
      <button type="button" className="pub-cta" disabled={simulate.isPending} onClick={() => choose('paid')}>
        {t('pub.shop.order.simulate.paid')}
      </button>
      <button type="button" className="pub-back" disabled={simulate.isPending} onClick={() => choose('cancelled')}>
        {t('pub.shop.order.simulate.cancel')}
      </button>
    </div>
  );
}

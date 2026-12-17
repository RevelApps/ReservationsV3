import type { GiftCardListQuery, GiftCardStatus, Locale } from '@guestit/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api/client';
import { api } from '../../lib/api/endpoints';
import { formatMoney } from '../../lib/i18n';
import { describeProblem } from '../reservations/labels';
import { useScope } from '../reservations/queries';

/**
 * Data of the gift card screens (FEAT-025 P1 slice 3b). Every key starts with
 * ['gift-cards', locationId]; a sale, redemption or correction refreshes the
 * list, the totals, the open card and the reservation's line together.
 */
export function useGiftCardsKey(...rest: unknown[]) {
  const scope = useScope();
  return ['gift-cards', scope.locationId, ...rest];
}

export function useRefreshGiftCards() {
  const queryClient = useQueryClient();
  const scope = useScope();
  return useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['gift-cards', scope.locationId] }),
    [queryClient, scope.locationId],
  );
}

export function useGiftCardProducts(enabled = true) {
  const scope = useScope();
  return useQuery({
    queryKey: useGiftCardsKey('products'),
    queryFn: () => api.giftCardProducts(scope),
    enabled,
    staleTime: 60_000,
  });
}

/** DR-171 (d): HQ's shared products, made for every location of the organisation. */
export function sharedProductsKey(organisationId: string) {
  return ['settings', 'org', organisationId, 'gift-card-products'];
}

export function useSharedGiftCardProducts(enabled = true) {
  const scope = useScope();
  return useQuery({
    queryKey: sharedProductsKey(scope.organisationId),
    queryFn: () => api.sharedGiftCardProducts(scope.organisationId),
    enabled,
  });
}

/** After a change by HQ: its own list, and every location list that shows the shared products. */
export function useRefreshSharedGiftCards() {
  const queryClient = useQueryClient();
  const scope = useScope();
  return useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: sharedProductsKey(scope.organisationId) }),
        queryClient.invalidateQueries({ queryKey: ['gift-cards'] }),
      ]),
    [queryClient, scope.organisationId],
  );
}

export function useGiftCards(params: GiftCardListQuery) {
  const scope = useScope();
  return useQuery({
    queryKey: useGiftCardsKey('list', params),
    queryFn: () => api.giftCards(scope, params),
    placeholderData: (previous) => previous,
  });
}

export function useGiftCard(id: string | null) {
  const scope = useScope();
  return useQuery({
    queryKey: useGiftCardsKey('card', id),
    queryFn: () => api.giftCard(scope, id!),
    enabled: Boolean(id),
  });
}

/** DR-174 (h): the reservation type this location linked to a shared package, and whether HQ allows it. */
export function useGiftCardProductTypeLink(productId: string, enabled = true) {
  const scope = useScope();
  return useQuery({
    queryKey: useGiftCardsKey('type-link', productId),
    queryFn: () => api.giftCardProductTypeLink(scope, productId),
    enabled,
  });
}

/** P2 (ADR 0020, Proposed): the location's online shop switch. */
export function useGiftCardShop(enabled = true) {
  const scope = useScope();
  return useQuery({
    queryKey: useGiftCardsKey('shop'),
    queryFn: () => api.giftCardShop(scope),
    enabled,
  });
}

export function useReservationGiftCard(reservationId: string | undefined, enabled: boolean) {
  const scope = useScope();
  return useQuery({
    queryKey: useGiftCardsKey('reservation', reservationId),
    queryFn: () => api.reservationGiftCard(scope, reservationId!),
    enabled: enabled && Boolean(reservationId),
  });
}

/** The gift card answers in words (`gc.errors.<CODE>`); anything else as every other screen says it. */
export function giftCardProblem(error: unknown, t: TFunction): string {
  if (
    error instanceof ApiError &&
    (error.code.startsWith('GIFT_CARD_') ||
      error.code === 'WIDGET_IMAGE_UNKNOWN' ||
      // P2: a refund with no payment provider configured.
      error.code === 'PAYMENTS_UNAVAILABLE')
  ) {
    const text = t(`gc.errors.${error.code}`, { defaultValue: '' });
    if (text) return text;
  }
  return describeProblem(error, t).messages.join(' ');
}

export function useMoney() {
  const { i18n } = useTranslation();
  const locale = (i18n.resolvedLanguage ?? 'nl') as Locale;
  return useCallback((cents: number, currency: string) => formatMoney(cents, currency, locale), [locale]);
}

/** Euros as typed ("12,50" or "12.50") → cents; null when it is not an amount. */
export function parseCents(text: string): number | null {
  const clean = text.trim().replace(/\s|€/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

/** Cents → the amount as typed in a field ("12,50" in Dutch, "12.50" in English). */
export function centsText(cents: number | null | undefined, locale: string): string {
  if (cents === null || cents === undefined) return '';
  const whole = cents % 100 === 0;
  const value = (cents / 100).toFixed(whole ? 0 : 2);
  return locale === 'en' ? value : value.replace('.', ',');
}

/** The colour of a card's status pill. */
export const STATUS_PILL: Record<GiftCardStatus, string> = {
  active: 'pos',
  used: 'neu',
  expired: 'cau',
  cancelled: 'neg',
};

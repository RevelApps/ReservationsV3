import { HttpStatus } from '@nestjs/common';
import { ApiError } from '../../common/api-error';

/**
 * Small pure rules of gift cards (FEAT-025 P1), kept apart so they are unit
 * tested without a database.
 */

/** Voucher design (DR-171 e): a sale carries a message only when the product allows one (else 422 on `message`). */
export function checkSaleMessage(messageEnabled: boolean, message: string | null | undefined): void {
  if (messageEnabled || !message) return;
  throw new ApiError(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'validation',
    'GIFT_CARD_MESSAGE_OFF',
    'This gift card or package does not take a personal message.',
    [{ field: 'message', code: 'GIFT_CARD_MESSAGE_OFF' }],
  );
}

/** What the value of a sale depends on: the product's kind, amounts, free range and package price. */
export interface SaleProduct {
  kind: 'gift_card' | 'package';
  amountsCents: number[];
  customMinCents: number | null;
  customMaxCents: number | null;
  priceCents: number | null;
}

/**
 * The value of a sale, computed by the server from the product (FEAT-025;
 * the online shop, P2, never trusts a price from the browser): a gift card
 * amount on offer — fixed or within the free range — or the package price. A
 * package takes no amount, or exactly its price.
 */
export function saleValue(product: SaleProduct, amount: number | undefined): number {
  const notOffered = () =>
    new ApiError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'validation',
      'GIFT_CARD_AMOUNT_NOT_OFFERED',
      'This amount is not offered for this gift card.',
      [{ field: 'amountCents', code: 'GIFT_CARD_AMOUNT_NOT_OFFERED' }],
    );
  if (product.kind === 'package') {
    if (amount !== undefined && amount !== product.priceCents) throw notOffered();
    return product.priceCents!;
  }
  if (amount === undefined) throw ApiError.validation([{ field: 'amountCents', code: 'required' }]);
  const fixed = product.amountsCents.includes(amount);
  const free =
    product.customMinCents !== null &&
    product.customMaxCents !== null &&
    amount >= product.customMinCents &&
    amount <= product.customMaxCents;
  if (!fixed && !free) throw notOffered();
  return amount;
}

/** Voucher design (DR-171 e): HQ has no image store, so a shared product (no location) has no image. */
export function checkSharedImage(locationId: string | null, designImageId: string | null | undefined): void {
  if (locationId !== null || !designImageId) return;
  throw new ApiError(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'validation',
    'GIFT_CARD_SHARED_NO_IMAGE',
    'A gift card or package for all locations cannot have an image; images belong to one location.',
    [{ field: 'designImageId', code: 'GIFT_CARD_SHARED_NO_IMAGE' }],
  );
}

/**
 * A local date plus whole months. A day that the target month lacks becomes
 * its last day: 31 January + 1 month = 28 (or 29) February.
 */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(Math.min(d, lastDay)).padStart(2, '0')}`;
}

/** The first and last date of the calendar month of a local date. */
export function monthOf(date: string): { first: string; last: string } {
  const [y, m] = date.split('-').map(Number) as [number, number];
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const prefix = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
  return { first: `${prefix}-01`, last: `${prefix}-${String(lastDay).padStart(2, '0')}` };
}

/** A LIKE pattern that finds the text anywhere; %, _ and \ in it match only themselves. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export interface GiftCardCursor {
  createdAt: string;
  id: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function encodeCursor(cursor: GiftCardCursor): string {
  return Buffer.from(JSON.stringify([cursor.createdAt, cursor.id]), 'utf8').toString('base64url');
}

/** The cursor, or null when it is not one this service made. */
export function decodeCursor(value: string): GiftCardCursor | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [createdAt, id] = parsed as unknown[];
    if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) return null;
    if (typeof id !== 'string' || !UUID.test(id)) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

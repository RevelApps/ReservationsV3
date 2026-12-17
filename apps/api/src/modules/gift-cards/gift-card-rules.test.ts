import {
  formatGiftCardCode,
  GIFT_CARD_CODE_ALPHABET,
  LookupGiftCardRequest,
  normaliseGiftCardCode,
  CreateGiftCardProductRequest,
} from '@guestit/contracts';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ApiError } from '../../common/api-error';
import { GiftCardCodes, voucherTokenHash } from './gift-card-codes';
import {
  addMonths,
  checkSaleMessage,
  checkSharedImage,
  checkTypeLinkSwitch,
  decodeCursor,
  encodeCursor,
  likePattern,
  monthOf,
  packageReservationType,
} from './gift-card-rules';

describe('gift card dates (FEAT-025 § 3.5)', () => {
  it('adds months to a local date and clamps to the last day of a short month', () => {
    expect(addMonths('2026-12-10', 12)).toBe('2027-12-10');
    expect(addMonths('2026-12-10', 1)).toBe('2027-01-10');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-08-31', 120)).toBe('2036-08-31');
  });

  it('gives the first and last day of the month', () => {
    expect(monthOf('2026-12-10')).toEqual({ first: '2026-12-01', last: '2026-12-31' });
    expect(monthOf('2028-02-03')).toEqual({ first: '2028-02-01', last: '2028-02-29' });
  });
});

describe('gift card codes (FEAT-025 § 3.2)', () => {
  const key = randomBytes(32);
  const codes = new GiftCardCodes('a-test-key-that-is-long-enough-for-hmac', key);

  it('draws 16 characters from the unambiguous alphabet, never 0, O, 1 or I', () => {
    for (let i = 0; i < 200; i++) {
      const code = codes.newCode();
      expect(code).toHaveLength(16);
      for (const c of code) expect(GIFT_CARD_CODE_ALPHABET).toContain(c);
      expect(code).not.toMatch(/[01OI]/);
    }
  });

  it('keys the lookup value: the same code gives the same HMAC, another key another one', () => {
    const code = codes.newCode();
    expect(codes.hmac(code).equals(codes.hmac(code))).toBe(true);
    expect(codes.hmac(code)).toHaveLength(32);
    const other = new GiftCardCodes('another-test-key-that-is-long-enough!!', key);
    expect(other.hmac(code).equals(codes.hmac(code))).toBe(false);
  });

  it('refuses a short key', () => {
    expect(() => new GiftCardCodes('short', key)).toThrow(/at least 32/);
    expect(() => new GiftCardCodes('a-test-key-that-is-long-enough-for-hmac', randomBytes(16))).toThrow(/32 bytes/);
  });

  it('seals the code for its own card only, never in clear (DR-168)', () => {
    const code = codes.newCode();
    const card = '0193c2a4-0000-7000-8000-000000000001';
    const sealed = codes.seal(card, code);
    expect(sealed).toMatch(/^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(sealed).not.toContain(code);
    expect(codes.open(card, sealed)).toBe(code);
    // Another card, another key or a changed byte does not open it.
    expect(codes.open('0193c2a4-0000-7000-8000-000000000002', sealed)).toBeNull();
    expect(new GiftCardCodes('a-test-key-that-is-long-enough-for-hmac', randomBytes(32)).open(card, sealed)).toBeNull();
    const parts = sealed.split('.');
    parts[3] = `${parts[3]!.startsWith('A') ? 'B' : 'A'}${parts[3]!.slice(1)}`;
    expect(codes.open(card, parts.join('.'))).toBeNull();
    // Two seals of the same code differ (a fresh IV each time).
    expect(codes.seal(card, code)).not.toBe(sealed);
  });

  it('reads a typed code in any case, with spaces or dashes, and prints it in groups of four', () => {
    expect(normaliseGiftCardCode(' abcd-efgh jkLM-npqr ')).toBe('ABCDEFGHJKLMNPQR');
    expect(formatGiftCardCode('ABCDEFGHJKLMNPQR')).toBe('ABCD-EFGH-JKLM-NPQR');
    expect(LookupGiftCardRequest.parse({ code: 'abcd efgh jklm npqr' })).toEqual({ code: 'ABCDEFGHJKLMNPQR' });
    expect(LookupGiftCardRequest.safeParse({ code: 'ABCD-EFGH-JKLM-NPQ0' }).success).toBe(false);
    expect(LookupGiftCardRequest.safeParse({ code: 'ABCD' }).success).toBe(false);
  });

  it('looks up by exactly one of the code or the voucher link token (DR-171 f)', () => {
    const { token } = codes.newToken();
    expect(LookupGiftCardRequest.parse({ token })).toEqual({ token });
    // Both, neither, or a token of the wrong length or alphabet: refused.
    expect(LookupGiftCardRequest.safeParse({ token, code: 'ABCDEFGHJKLMNPQR' }).success).toBe(false);
    expect(LookupGiftCardRequest.safeParse({}).success).toBe(false);
    expect(LookupGiftCardRequest.safeParse({ token: token.slice(1) }).success).toBe(false);
    expect(LookupGiftCardRequest.safeParse({ token: `${token.slice(1)}=` }).success).toBe(false);
    expect(LookupGiftCardRequest.safeParse({ token: `https://book.example/bon/${token}` }).success).toBe(false);
  });

  it('finds a card by the token the same way the public page does: the SHA-256 stored at the sale', () => {
    const { token, hash } = codes.newToken();
    expect(voucherTokenHash(token).equals(hash)).toBe(true);
    expect(voucherTokenHash(token)).toHaveLength(32);
    expect(voucherTokenHash(codes.newToken().token).equals(hash)).toBe(false);
  });
});

describe('product shape (the database check, with a field to point at)', () => {
  const base = {
    name: 'Bon',
    description: null,
    amountsCents: [],
    customMinCents: null,
    customMaxCents: null,
    priceCents: null,
    guests: null,
    includes: null,
    validityMonths: 12,
  };

  it('a gift card needs an amount or a free range, and no package fields', () => {
    expect(CreateGiftCardProductRequest.safeParse({ ...base, kind: 'gift_card', amountsCents: [2500] }).success).toBe(
      true,
    );
    expect(
      CreateGiftCardProductRequest.safeParse({ ...base, kind: 'gift_card', customMinCents: 1000, customMaxCents: 5000 })
        .success,
    ).toBe(true);
    expect(CreateGiftCardProductRequest.safeParse({ ...base, kind: 'gift_card' }).success).toBe(false);
    expect(
      CreateGiftCardProductRequest.safeParse({ ...base, kind: 'gift_card', amountsCents: [2500], priceCents: 100 })
        .success,
    ).toBe(false);
    expect(
      CreateGiftCardProductRequest.safeParse({ ...base, kind: 'gift_card', customMinCents: 5000, customMaxCents: 1000 })
        .success,
    ).toBe(false);
  });

  it('a package needs a price and guests, and no amounts', () => {
    expect(
      CreateGiftCardProductRequest.safeParse({ ...base, kind: 'package', priceCents: 9900, guests: 2 }).success,
    ).toBe(true);
    expect(CreateGiftCardProductRequest.safeParse({ ...base, kind: 'package', priceCents: 9900 }).success).toBe(false);
    expect(
      CreateGiftCardProductRequest.safeParse({
        ...base,
        kind: 'package',
        priceCents: 9900,
        guests: 2,
        amountsCents: [1],
      }).success,
    ).toBe(false);
  });

  it('the validity is required: there is no preset (DR-164, O3)', () => {
    const { validityMonths: _, ...withoutValidity } = base;
    expect(
      CreateGiftCardProductRequest.safeParse({ ...withoutValidity, kind: 'gift_card', amountsCents: [2500] }).success,
    ).toBe(false);
  });
});

describe('voucher design (DR-171 e)', () => {
  const IMAGE = '0193c2a4-0000-7000-8000-0000000000aa';
  const problem = (run: () => void) => {
    try {
      run();
      return null;
    } catch (error) {
      const e = error as ApiError;
      return { status: e.status, code: e.code, field: e.details?.[0]?.field };
    }
  };

  it('a sale takes a message only when the product allows one', () => {
    expect(problem(() => checkSaleMessage(true, 'Gefeliciteerd!'))).toBeNull();
    expect(problem(() => checkSaleMessage(false, null))).toBeNull();
    expect(problem(() => checkSaleMessage(false, undefined))).toBeNull();
    expect(problem(() => checkSaleMessage(false, 'Gefeliciteerd!'))).toEqual({
      status: 422,
      code: 'GIFT_CARD_MESSAGE_OFF',
      field: 'message',
    });
  });

  it('a shared product (HQ, no location) cannot have an image; a location product can', () => {
    expect(problem(() => checkSharedImage(null, IMAGE))).toEqual({
      status: 422,
      code: 'GIFT_CARD_SHARED_NO_IMAGE',
      field: 'designImageId',
    });
    expect(problem(() => checkSharedImage(null, null))).toBeNull();
    expect(problem(() => checkSharedImage(null, undefined))).toBeNull();
    expect(problem(() => checkSharedImage('0193c2a4-0000-7000-8000-000000000001', IMAGE))).toBeNull();
  });
});

describe('the reservation type a package books with (DR-170, DR-174 h)', () => {
  const HERE = '0193c2a4-0000-7000-8000-000000000001';
  const THERE = '0193c2a4-0000-7000-8000-000000000002';
  const OWN_TYPE = '0193c2a4-0000-7000-8000-0000000000a1';
  const LINKED = '0193c2a4-0000-7000-8000-0000000000a2';
  const shared = { productLocationId: null, productTypeId: null };

  it("a location's own package books with its own type, or none", () => {
    const own = { productLocationId: HERE, productTypeId: OWN_TYPE, locationsMayLinkType: false, linkedTypeId: null };
    expect(packageReservationType(own, HERE)).toBe(OWN_TYPE);
    expect(packageReservationType({ ...own, productTypeId: null }, HERE)).toBeNull();
    // Another location's package never brings its type here.
    expect(packageReservationType(own, THERE)).toBeNull();
  });

  it('a shared package uses the linked type only while head office allows links', () => {
    expect(packageReservationType({ ...shared, locationsMayLinkType: true, linkedTypeId: LINKED }, HERE)).toBe(LINKED);
    // Allowed, but this location linked none: a normal table.
    expect(packageReservationType({ ...shared, locationsMayLinkType: true, linkedTypeId: null }, HERE)).toBeNull();
    // Switched off: a link that was kept does not apply.
    expect(packageReservationType({ ...shared, locationsMayLinkType: false, linkedTypeId: LINKED }, HERE)).toBeNull();
    expect(packageReservationType({ ...shared, locationsMayLinkType: false, linkedTypeId: null }, HERE)).toBeNull();
  });

  it('only a shared product can carry the switch', () => {
    const problem = (run: () => void) => {
      try {
        run();
        return null;
      } catch (error) {
        const e = error as ApiError;
        return { status: e.status, code: e.code, field: e.details?.[0]?.field };
      }
    };
    expect(problem(() => checkTypeLinkSwitch(null, true))).toBeNull();
    expect(problem(() => checkTypeLinkSwitch(HERE, false))).toBeNull();
    expect(problem(() => checkTypeLinkSwitch(HERE, undefined))).toBeNull();
    expect(problem(() => checkTypeLinkSwitch(HERE, true))).toEqual({
      status: 422,
      code: 'GIFT_CARD_TYPE_LINK_SHARED_ONLY',
      field: 'locationsMayLinkType',
    });
  });
});

describe('list helpers', () => {
  it('escapes LIKE wildcards', () => {
    expect(likePattern('50%_off\\')).toBe('%50\\%\\_off\\\\%');
  });

  it('round-trips a cursor and refuses anything else', () => {
    const cursor = { createdAt: '2026-12-10T10:00:00.000Z', id: '0193c2a4-0000-7000-8000-000000000001' };
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
    expect(decodeCursor('not-a-cursor')).toBeNull();
    expect(decodeCursor(Buffer.from('["x","y"]').toString('base64url'))).toBeNull();
  });
});

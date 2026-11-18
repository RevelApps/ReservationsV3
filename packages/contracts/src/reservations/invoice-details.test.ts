import { describe, expect, it } from 'vitest';
import {
  changedInvoiceFields,
  filledInvoiceFields,
  hasAdditionalInfo,
  InvoiceDetailsInput,
  invoiceSummary,
  isRemark,
  looksLikeDutchVat,
  looksLikeKvk,
  normaliseInvoiceDetails,
} from './invoice-details.ts';

// Block B31 — the pure invoice-details and paperclip rules (FEAT-006 § 10
// "optional-field handling, create/clear semantics, soft format hints";
// FEAT-004 § 10 "the predicate across note / attachment / invoice").

const EMPTY = {
  name: null,
  address: null,
  email: null,
  attn: null,
  vatNumber: null,
  kvkNumber: null,
  description: null,
};

describe('normaliseInvoiceDetails', () => {
  it('trims, turns empty and whitespace into null, and is null without any value', () => {
    expect(normaliseInvoiceDetails(undefined)).toBeNull();
    expect(normaliseInvoiceDetails(null)).toBeNull();
    expect(normaliseInvoiceDetails({})).toBeNull();
    expect(normaliseInvoiceDetails({ name: '  ', description: '', email: '' })).toBeNull();
    expect(normaliseInvoiceDetails({ name: ' Panningenevents ', description: 'Kerstborrel Haton' })).toEqual({
      ...EMPTY,
      name: 'Panningenevents',
      description: 'Kerstborrel Haton',
    });
  });

  it('keeps line breaks inside the address and the description', () => {
    expect(normaliseInvoiceDetails({ address: 'Kerkstraat 1\n5981 AA Panningen\n' })?.address).toBe(
      'Kerkstraat 1\n5981 AA Panningen',
    );
  });
});

describe('the input schema', () => {
  it('accepts every field as optional and refuses unknown keys, a bad e-mail and over-long text', () => {
    expect(InvoiceDetailsInput.safeParse({}).success).toBe(true);
    expect(InvoiceDetailsInput.safeParse({ email: '' }).success).toBe(true);
    expect(InvoiceDetailsInput.safeParse({ email: 'facturen@example.test' }).success).toBe(true);
    expect(InvoiceDetailsInput.safeParse({ email: 'geen-adres' }).success).toBe(false);
    expect(InvoiceDetailsInput.safeParse({ iban: 'NL00' }).success).toBe(false);
    expect(InvoiceDetailsInput.safeParse({ description: 'x'.repeat(1000) }).success).toBe(true);
    expect(InvoiceDetailsInput.safeParse({ description: 'x'.repeat(1001) }).success).toBe(false);
    // VAT and KvK are not validated (P2): anything up to the length is accepted.
    expect(InvoiceDetailsInput.safeParse({ vatNumber: 'BE0123.456.789', kvkNumber: 'abc' }).success).toBe(true);
  });
});

describe('changed and filled fields (what the audit names)', () => {
  it('names the fields that differ, in the customer’s order, never the values', () => {
    const before = { ...EMPTY, name: 'A', description: 'Oud' };
    const after = { ...EMPTY, name: 'A', description: 'Nieuw', vatNumber: 'NL1' };
    expect(changedInvoiceFields(before, after)).toEqual(['vatNumber', 'description']);
    expect(changedInvoiceFields(null, after)).toEqual(['name', 'vatNumber', 'description']);
    expect(changedInvoiceFields(before, null)).toEqual(['name', 'description']);
    expect(changedInvoiceFields(before, { ...before })).toEqual([]);
    expect(filledInvoiceFields(after)).toEqual(['name', 'vatNumber', 'description']);
    expect(filledInvoiceFields(null)).toEqual([]);
  });
});

describe('soft format hints (P2)', () => {
  it('recognise a Dutch VAT and a KvK number, ignoring spaces and dots', () => {
    expect(looksLikeDutchVat('NL123456789B01')).toBe(true);
    expect(looksLikeDutchVat('nl 1234.56789 b01')).toBe(true);
    expect(looksLikeDutchVat('BE0123456789')).toBe(false);
    expect(looksLikeKvk('12345678')).toBe(true);
    expect(looksLikeKvk('1234 5678')).toBe(true);
    expect(looksLikeKvk('1234567')).toBe(false);
  });
});

describe('the one-line summary (P3)', () => {
  it('joins name and description, whichever exist', () => {
    expect(invoiceSummary({ ...EMPTY, name: 'Panningenevents', description: 'Kerstborrel Haton' })).toBe(
      'Panningenevents · Kerstborrel Haton',
    );
    expect(invoiceSummary({ ...EMPTY, description: 'Kerstborrel' })).toBe('Kerstborrel');
    expect(invoiceSummary({ ...EMPTY, vatNumber: 'NL1' })).toBeNull();
    expect(invoiceSummary(null)).toBeNull();
  });
});

describe('the paperclip predicate (FEAT-004 P1, P2, § 7)', () => {
  it('is true for a remark, an attachment or invoice details, and false otherwise', () => {
    const none = { hasRemark: false, attachmentCount: 0, hasInvoiceDetails: false };
    expect(hasAdditionalInfo(none)).toBe(false);
    expect(hasAdditionalInfo({ ...none, hasRemark: true })).toBe(true);
    expect(hasAdditionalInfo({ ...none, attachmentCount: 2 })).toBe(true);
    expect(hasAdditionalInfo({ ...none, hasInvoiceDetails: true })).toBe(true);
  });

  it('a note that is only whitespace is no remark', () => {
    expect(isRemark(null)).toBe(false);
    expect(isRemark(undefined)).toBe(false);
    expect(isRemark(' \n\t ')).toBe(false);
    expect(isRemark('Allergie noten')).toBe(true);
  });
});

import { z } from 'zod';

/**
 * Invoice details on a reservation and the paperclip (block B31; FEAT-006,
 * FEAT-004; decision B13; register DR-93). Recording only: nothing here
 * generates, numbers or sends an invoice (FEAT-006 C10; DR-11).
 *
 * The seven fields in the customer's order (FEAT-006 C2). Every field is
 * optional (C5); an empty or whitespace-only value counts as absent, and a
 * set without any value is no invoice details at all (§ 7: clearing all seven
 * removes them). VAT and KvK numbers are stored as entered, trimmed — the
 * format hints below are shown, never enforced (P2). The description is free
 * text, never a pick-list (C8).
 *
 * The pure rules live in the contracts package, like the offer rules, so the
 * api and the staff screens use the same code.
 */

export const INVOICE_FIELDS = ['name', 'address', 'email', 'attn', 'vatNumber', 'kvkNumber', 'description'] as const;
export type InvoiceField = (typeof INVOICE_FIELDS)[number];

const text = (max: number) => z.string().trim().max(max).nullable().optional();

/** What staff send: every key optional; null or an empty string clears that field. */
export const InvoiceDetailsInput = z.strictObject({
  name: text(200),
  /** Several lines. */
  address: text(500),
  /** The same syntactic check as the guest e-mail field (P2); empty clears it. */
  email: z
    .union([z.literal(''), z.email().max(254)])
    .nullable()
    .optional(),
  attn: text(200),
  vatNumber: text(40),
  kvkNumber: text(40),
  /** Printed above the invoice; free text (C8). */
  description: text(1000),
});
export type InvoiceDetailsInput = z.infer<typeof InvoiceDetailsInput>;

/** The stored set: absent fields are null. */
export const InvoiceDetails = z.object({
  name: z.string().nullable(),
  address: z.string().nullable(),
  email: z.string().nullable(),
  attn: z.string().nullable(),
  vatNumber: z.string().nullable(),
  kvkNumber: z.string().nullable(),
  description: z.string().nullable(),
});
export type InvoiceDetails = z.infer<typeof InvoiceDetails>;

/**
 * PUT /orgs/{orgId}/guests/{guestId}/invoice-details (guest.modify; FEAT-006
 * P4, DR-93): *Save to guest profile* — the seven fields on the guest, one
 * copy per organisation; null (or a set without any value) removes them.
 */
export const GuestInvoiceDetailsRequest = z.strictObject({
  version: z.int().min(1),
  invoiceDetails: InvoiceDetailsInput.nullable(),
});
export type GuestInvoiceDetailsRequest = z.infer<typeof GuestInvoiceDetailsRequest>;

/** Trimmed values, empty → null; null when no field has a value. */
export function normaliseInvoiceDetails(input: InvoiceDetailsInput | null | undefined): InvoiceDetails | null {
  if (!input) return null;
  const out = Object.fromEntries(
    INVOICE_FIELDS.map((field) => {
      const value = input[field]?.trim();
      return [field, value ? value : null];
    }),
  ) as InvoiceDetails;
  return INVOICE_FIELDS.some((field) => out[field] !== null) ? out : null;
}

/** The names of the fields that differ — what the audit records, never the values (FEAT-006 P6). */
export function changedInvoiceFields(before: InvoiceDetails | null, after: InvoiceDetails | null): InvoiceField[] {
  return INVOICE_FIELDS.filter((field) => (before?.[field] ?? null) !== (after?.[field] ?? null));
}

/** The names of the fields that hold a value. */
export function filledInvoiceFields(details: InvoiceDetails | null): InvoiceField[] {
  return INVOICE_FIELDS.filter((field) => details !== null && details[field] !== null);
}

/**
 * Soft format hints (P2): true when the value looks like a Dutch VAT number
 * (`NL` + 9 digits + `B` + 2 digits) or a KvK number (8 digits). Spaces and
 * dots are ignored. Only for a hint in the screen; a value that fails is
 * still saved.
 */
export function looksLikeDutchVat(value: string): boolean {
  return /^NL\d{9}B\d{2}$/i.test(value.replace(/[\s.]/g, ''));
}

export function looksLikeKvk(value: string): boolean {
  return /^\d{8}$/.test(value.replace(/[\s.]/g, ''));
}

/** The one-line summary of a filled section (P3): name · description, whichever exist. */
export function invoiceSummary(details: InvoiceDetails | null): string | null {
  if (!details) return null;
  const parts = [details.name, details.description].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * FEAT-004 P1, P2: the one predicate behind the paperclip, used by every
 * surface that renders a reservation (list, time matrix, details header, HQ
 * overview), so they cannot disagree. A remark that is only whitespace is no
 * remark; tags alone never count.
 */
export interface AdditionalInfo {
  /** See `isRemark`. */
  hasRemark: boolean;
  attachmentCount: number;
  hasInvoiceDetails: boolean;
}

/** A remark is a note with more than whitespace (FEAT-004 § 7). */
export function isRemark(note: string | null | undefined): boolean {
  return (note?.trim() ?? '') !== '';
}

export function hasAdditionalInfo(info: AdditionalInfo): boolean {
  return info.hasRemark || info.attachmentCount > 0 || info.hasInvoiceDetails;
}

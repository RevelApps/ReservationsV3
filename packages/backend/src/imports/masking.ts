import {
  AI_INSTRUCTIONS,
  type AiMappingRequest,
  GUEST_LANGUAGES,
  IMPORT_LIMITS,
  RESERVATION_STATUSES,
  type SourceSchema,
  TARGET_FIELD_KEYS,
} from '@guestit/contracts';
import { maskEmail } from '../notifications/render.ts';
import type { SourceDocument } from './source.ts';

/**
 * What leaves Guestit for an AI call (block B23; AI-MIGRATION-ARCHITECTURE
 * § 9; threat T18): column names, inferred types and masked samples — never
 * a row. Emails and phone numbers are always masked; free text becomes a
 * shape token; only a column of a few repeated values (a status, a
 * language) passes its values, and never a column whose name points at a
 * person. `assertMasked` checks every outgoing request once more.
 */

/** A value of one of these columns never leaves Guestit, however repetitive. */
const PERSONAL_COLUMN =
  /naam|name|voornaam|achternaam|first|last|surname|gast|guest|klant|customer|contact|e-?mail|mail|phone|telefoon|tel\b|mobiel|mobile|gsm|adres|address|straat|street|postcode|zip|note|notitie|opmerking|comment|remark|dieet|diet|allerg/i;
/** An enumeration: at most this many distinct values, each in at least this many rows. */
export const ENUMERATION = { distinct: 20, minRows: 3 } as const;

/** An email address; a masked one (`j***@g***.com`) is not one. */
const EMAIL_ANYWHERE = /[^\s@<>()[\],;:"*]+@[^\s@<>()[\],;:"*]+\.[A-Za-z]{2,}/g;
/** Seven or more digits, possibly with separators: a phone number or an identifier. */
const DIGIT_RUN = /\+?\d(?:[\s\-()./]?\d){6,}/g;

/** `+31 6 12345678` → `+** * ******78`: the shape and the last two digits. */
export function maskPhoneValue(value: string): string {
  const digits = value.replace(/\D/g, '').length;
  let seen = 0;
  return value.replace(/\d/g, (digit) => {
    seen += 1;
    return seen > digits - 2 ? digit : '*';
  });
}

/** Emails and digit runs inside any text, masked. */
export function scrub(value: string): string {
  return value.replace(EMAIL_ANYWHERE, (email) => maskEmail(email)).replace(DIGIT_RUN, (run) => maskPhoneValue(run));
}

/** A shape instead of a value: `[text: 2 words, 11 chars]`. */
export function shapeToken(value: string): string {
  const words = value.trim().split(/\s+/).filter(Boolean).length;
  return `[text: ${words} ${words === 1 ? 'word' : 'words'}, ${value.trim().length} chars]`;
}

function maskSample(value: string, type: string, enumeration: boolean): string {
  if (type === 'email') return maskEmail(value.trim());
  if (type === 'phone') return maskPhoneValue(value.trim());
  if (type === 'text' && !enumeration) return shapeToken(value);
  return scrub(value.trim());
}

/** The masked request for the AI layer; `names[i]` is the name sent for column i. */
export function buildAiRequest(
  document: SourceDocument,
  schema: SourceSchema,
): { request: AiMappingRequest; names: string[] } {
  const names: string[] = [];
  const used = new Set<string>();
  const columns = schema.columns.map((column, index) => {
    let name = scrub(column.name);
    if (used.has(name.toLowerCase())) name = `Column ${index + 1}`;
    used.add(name.toLowerCase());
    names.push(name);
    const counts = new Map<string, number>();
    for (const row of document.rows) {
      const value = (row[index] ?? '').trim();
      if (value !== '') counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    const enumeration =
      column.inferredType === 'text' &&
      !PERSONAL_COLUMN.test(column.name) &&
      counts.size > 0 &&
      counts.size <= ENUMERATION.distinct &&
      [...counts.values()].every((count) => count >= ENUMERATION.minRows);
    const samples: string[] = [];
    for (const value of counts.keys()) {
      if (samples.length >= IMPORT_LIMITS.aiSamples) break;
      const masked = maskSample(value, column.inferredType, enumeration);
      if (!samples.includes(masked)) samples.push(masked);
    }
    return { name, inferredType: column.inferredType, samples };
  });
  return {
    request: {
      instructions: AI_INSTRUCTIONS,
      targetFields: TARGET_FIELD_KEYS,
      valueTargets: { 'reservation.status': RESERVATION_STATUSES, 'guest.language': GUEST_LANGUAGES },
      columns,
    },
    names,
  };
}

export class UnmaskedDataError extends Error {
  constructor() {
    super('an AI request still holds an email address or a phone number; it was not sent');
    this.name = 'UnmaskedDataError';
  }
}

/** The last check before a request leaves: no email address, no run of seven digits, anywhere in it. */
export function assertMasked(request: AiMappingRequest): void {
  const text = JSON.stringify(request.columns);
  EMAIL_ANYWHERE.lastIndex = 0;
  DIGIT_RUN.lastIndex = 0;
  if (EMAIL_ANYWHERE.test(text) || DIGIT_RUN.test(text)) throw new UnmaskedDataError();
}

import { z } from 'zod';

/**
 * Uniform error envelope (docs/api/API-CONTRACT.md § Common).
 * Codes are stable English identifiers; messages are translated in the client.
 */
export const ErrorType = z.enum(['validation', 'conflict', 'auth', 'not_found', 'rate_limit', 'server']);

export const ErrorDetail = z.object({
  field: z.string(),
  code: z.string(),
});

/**
 * The two readings of an ambiguous local time (ADR 0016): returned with
 * `422 ambiguous-local-time` so the client can ask which one is meant.
 */
export const LocalTimeOption = z.object({
  occurrence: z.enum(['first', 'second']),
  /** The UTC instant of this reading. */
  at: z.iso.datetime({ offset: true }),
  /** The zone's offset from UTC at that instant, in minutes. */
  offsetMinutes: z.int(),
});
export type LocalTimeOption = z.infer<typeof LocalTimeOption>;

/**
 * Fresh bookable times sent with `409 HOLD_EXPIRED` on the public booking
 * route (block B15, acceptance 5): indicative, like every availability answer.
 */
export const ErrorOffer = z.object({
  time: z.string(),
  occurrence: z.enum(['first', 'second']).nullable(),
  startAt: z.iso.datetime({ offset: true }),
  durationMinutes: z.int(),
});
export type ErrorOffer = z.infer<typeof ErrorOffer>;

export const ErrorEnvelope = z.object({
  error: z.object({
    type: ErrorType,
    code: z.string(),
    message: z.string(),
    details: z.array(ErrorDetail).optional(),
    /** Only with `ambiguous-local-time`. */
    options: z.array(LocalTimeOption).optional(),
    /** Only with `HOLD_EXPIRED` on the public booking route. */
    offers: z.array(ErrorOffer).optional(),
    /** Only with `ORGANISATION_POSSIBLE_DUPLICATE` in the Guestit Admin console (block B27a; DR-79 a). */
    duplicates: z
      .array(
        z.object({
          organisationId: z.uuid(),
          name: z.string(),
          town: z.string().nullable(),
          signal: z.enum(['name_and_town', 'owner_email', 'external_record']),
        }),
      )
      .optional(),
    correlationId: z.string().optional(),
  }),
});

export type ErrorEnvelope = z.infer<typeof ErrorEnvelope>;

import { z } from 'zod';
import { SessionResponse } from '../auth/auth.ts';
import { Locale } from '../common/locale.ts';
import { CaptchaProvider } from '../public/public-booking.ts';

/**
 * Self-registration and the trial (block B28a; FEAT-002 with its v2.0 update;
 * ONB-001 to ONB-008; decisions B1, B4, B5; register DR-81; ADR 0017).
 *
 * The only unauthenticated routes that write. They take no Idempotency-Key
 * (like the auth routes, register DR-42): signing up is answered the same way
 * every time, and a link is single-use.
 *
 * 1. `POST /onboarding/registrations` always answers `202 {status: accepted}`,
 *    whether or not the address already has an account (FEAT-002 § 7: no
 *    enumeration). The difference is in the inbox: a new address gets a
 *    verification link, an address with an account gets a sign-in email.
 * 2. The link (`/signup/verify#id=…&token=…`) leads to
 *    `POST /onboarding/registrations/:id/verify`. Nothing exists before that:
 *    no organisation, location, user or membership.
 * 3. Verification provisions the restaurant in one transaction and signs the
 *    registrant in (`provisioned`), or — when it looks like an existing
 *    restaurant — answers the matches (`duplicate`, DR-81 c). The registrant
 *    then asks one of them for access (`access-request`) or says it is a
 *    different restaurant, with a reason (`provision`).
 */

const trimmed = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => value === value.trim(), 'no leading or trailing spaces');

/** The countries a restaurant can register in, each with its time zone (register DR-81, interpretation 3). */
export const REGISTRATION_COUNTRIES = ['NL', 'BE', 'DE', 'GB', 'FR'] as const;
export const RegistrationCountry = z.enum(REGISTRATION_COUNTRIES);
export type RegistrationCountry = z.infer<typeof RegistrationCountry>;
export const REGISTRATION_TIME_ZONES: Record<RegistrationCountry, string> = {
  NL: 'Europe/Amsterdam',
  BE: 'Europe/Brussels',
  DE: 'Europe/Berlin',
  GB: 'Europe/London',
  FR: 'Europe/Paris',
};

export const CreateRegistrationRequest = z.strictObject({
  restaurantName: trimmed(200),
  town: trimmed(100),
  country: RegistrationCountry,
  name: trimmed(200),
  email: z.email().max(254),
  /** Checked against the password policy before anything else happens; never stored in clear. */
  password: z.string().min(1).max(256).optional(),
  locale: Locale,
});
export type CreateRegistrationRequest = z.infer<typeof CreateRegistrationRequest>;

/** The one answer to every accepted sign-up. */
export const RegistrationAccepted = z.object({ status: z.literal('accepted') });
export type RegistrationAccepted = z.infer<typeof RegistrationAccepted>;

const LinkToken = z.string().min(20).max(200);

export const VerifyRegistrationRequest = z.strictObject({ token: LinkToken });
export type VerifyRegistrationRequest = z.infer<typeof VerifyRegistrationRequest>;

/** An existing restaurant the new one resembles: public business data only (DR-81 c). */
export const RegistrationMatch = z.object({ organisationId: z.uuid(), name: z.string(), town: z.string().nullable() });
export type RegistrationMatch = z.infer<typeof RegistrationMatch>;

export const RegistrationProvisioned = SessionResponse.extend({
  outcome: z.literal('provisioned'),
  organisationId: z.uuid(),
  locationId: z.uuid(),
});
export type RegistrationProvisioned = z.infer<typeof RegistrationProvisioned>;

export const RegistrationDuplicate = z.object({
  outcome: z.literal('duplicate'),
  restaurantName: z.string(),
  town: z.string(),
  matches: z.array(RegistrationMatch).min(1),
});
export type RegistrationDuplicate = z.infer<typeof RegistrationDuplicate>;

export const RegistrationOutcome = z.discriminatedUnion('outcome', [RegistrationProvisioned, RegistrationDuplicate]);
export type RegistrationOutcome = z.infer<typeof RegistrationOutcome>;

export const RegistrationAccessRequest = z.strictObject({ token: LinkToken, organisationId: z.uuid() });
export type RegistrationAccessRequest = z.infer<typeof RegistrationAccessRequest>;

export const RegistrationAccessRequested = z.object({ outcome: z.literal('access_requested') });
export type RegistrationAccessRequested = z.infer<typeof RegistrationAccessRequested>;

/** "It is a different restaurant": created anyway, flagged for Guestit with this reason (DR-81 c). */
export const ProvisionRegistrationRequest = z.strictObject({
  token: LinkToken,
  duplicateReason: z
    .string()
    .max(500)
    .refine((value) => value.trim().length >= 5, 'at least 5 characters'),
});
export type ProvisionRegistrationRequest = z.infer<typeof ProvisionRegistrationRequest>;

/** Error codes of the onboarding routes. */
export const RegistrationErrorCode = z.enum([
  /** The link is unknown, used up or expired. */
  'REGISTRATION_LINK_INVALID',
  /** The registration is already provisioned or closed; sign in instead. */
  'REGISTRATION_CLOSED',
  /** The address got an account in the meantime (another sign-up was verified first). */
  'REGISTRATION_ACCOUNT_EXISTS',
  /** Too many restaurants were created from this network today (ONB-007). */
  'REGISTRATION_PROVISIONING_LIMIT',
]);

/** GET /onboarding/settings: what the sign-up page needs before the first request (the captcha provider, DR-67). */
export const RegistrationSettings = z.object({
  captcha: z.object({ provider: CaptchaProvider }),
  countries: z.array(RegistrationCountry),
});
export type RegistrationSettings = z.infer<typeof RegistrationSettings>;

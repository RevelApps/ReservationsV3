import { z } from 'zod';
import { Locale } from '../common/locale.ts';
import { MeMembership } from '../authorization/permissions.ts';
import { MeTrial } from '../onboarding/trial.ts';

/**
 * Staff identity (block B05; docs/security/AUTHENTICATION.md, ADR 0013).
 *
 * The session lives in an HttpOnly cookie; the API never returns it in a body.
 * Every state-changing request of a signed-in client sends the CSRF token in
 * the X-CSRF-Token header. The token is returned in the body of every answer
 * that opens or rotates a session and is also readable from the __Host-guestit_csrf
 * cookie (double submit; the server compares it with the session's hash).
 */
/**
 * Cookie names carry the __Host- prefix: the browser accepts them only when
 * Secure, Path=/ and without a Domain, so no subdomain can set or shadow them.
 * The session cookie's name can be changed with SESSION_COOKIE_NAME (it must
 * keep the prefix; docs/operations/DEPLOYMENT-AND-OPERATIONS.md).
 */
export const SESSION_COOKIE = '__Host-guestit_session';
export const CSRF_COOKIE = '__Host-guestit_csrf';
export const DEVICE_COOKIE = '__Host-guestit_device';
export const CSRF_HEADER = 'X-CSRF-Token';

/** Decision B2: 7 days without use, 30 days at most; step-up holds 10 minutes. */
export const SESSION_IDLE_DAYS = 7;
export const SESSION_ABSOLUTE_DAYS = 30;
export const STEP_UP_MINUTES = 10;

export const Email = z.email().max(254);

/** The policy (length, common passwords) is checked by the server: 422 PASSWORD_POLICY. */
export const NewPassword = z.string().min(12).max(128);

/** Register DR-18: a personal PIN of exactly six digits. */
export const Pin = z.string().regex(/^\d{6}$/, 'pin: exactly six digits');

/** A link token as sent in an email (base64url, 256 bits). */
export const LinkToken = z
  .string()
  .min(20)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);

/** Sign-in answers never reveal which part was wrong; any length is accepted here. */
export const LoginRequest = z.strictObject({
  email: z.string().min(1).max(320),
  password: z.string().min(1).max(1024),
});
export type LoginRequest = z.infer<typeof LoginRequest>;

export const StepUpRequest = z.strictObject({ password: z.string().min(1).max(1024) });
export type StepUpRequest = z.infer<typeof StepUpRequest>;

export const ForgotPasswordRequest = z.strictObject({ email: z.string().min(1).max(320) });
export type ForgotPasswordRequest = z.infer<typeof ForgotPasswordRequest>;

export const ResetPasswordRequest = z.strictObject({ token: LinkToken, newPassword: NewPassword });
export type ResetPasswordRequest = z.infer<typeof ResetPasswordRequest>;

export const ChangePasswordRequest = z.strictObject({ newPassword: NewPassword });
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequest>;

export const VerifyEmailRequest = z.strictObject({ token: LinkToken });
export type VerifyEmailRequest = z.infer<typeof VerifyEmailRequest>;

export const SetPinRequest = z.strictObject({ pin: Pin });
export type SetPinRequest = z.infer<typeof SetPinRequest>;

/** The user's own interface and email language (block B16; decision B7; register DR-50). */
export const SetLocaleRequest = z.strictObject({ locale: Locale });
export type SetLocaleRequest = z.infer<typeof SetLocaleRequest>;

export const TrustDeviceRequest = z.strictObject({
  organisationId: z.uuid(),
  locationId: z.uuid(),
  label: z
    .string()
    .min(1)
    .max(100)
    .refine((value) => value === value.trim(), 'no leading or trailing spaces'),
});
export type TrustDeviceRequest = z.infer<typeof TrustDeviceRequest>;

export const PinSwitchRequest = z.strictObject({ userId: z.uuid(), pin: Pin });
export type PinSwitchRequest = z.infer<typeof PinSwitchRequest>;

export const AuthMethod = z.enum(['password', 'pin', 'email']);
export type AuthMethod = z.infer<typeof AuthMethod>;

const Instant = z.iso.datetime({ offset: true });

export const SessionInfo = z.object({
  id: z.uuid(),
  authMethod: AuthMethod,
  activeOrganisationId: z.uuid().nullable(),
  activeLocationId: z.uuid().nullable(),
  trustedDeviceId: z.uuid().nullable(),
  /** Sensitive actions are allowed until this instant; null = step-up required. */
  stepUpUntil: Instant.nullable(),
  idleExpiresAt: Instant,
  absoluteExpiresAt: Instant,
});
export type SessionInfo = z.infer<typeof SessionInfo>;

/** Answer of every route that opens or rotates a session (the cookie is set alongside). */
export const SessionResponse = z.object({ csrfToken: z.string(), session: SessionInfo });
export type SessionResponse = z.infer<typeof SessionResponse>;

export const SessionSummary = z.object({
  id: z.uuid(),
  authMethod: AuthMethod,
  current: z.boolean(),
  trustedDeviceId: z.uuid().nullable(),
  createdAt: Instant,
  lastSeenAt: Instant,
  idleExpiresAt: Instant,
  absoluteExpiresAt: Instant,
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
});
export type SessionSummary = z.infer<typeof SessionSummary>;

export const SessionList = z.object({ items: z.array(SessionSummary) });
export type SessionList = z.infer<typeof SessionList>;

export const TrustedDevice = z.object({
  id: z.uuid(),
  organisationId: z.uuid(),
  locationId: z.uuid(),
  label: z.string(),
  trustedAt: Instant,
});
export type TrustedDevice = z.infer<typeof TrustedDevice>;

export const DeviceStaffMember = z.object({ userId: z.uuid(), name: z.string() });
export const DeviceStaffList = z.object({ items: z.array(DeviceStaffMember) });
export type DeviceStaffList = z.infer<typeof DeviceStaffList>;

/** GET /me: the profile, the session and the memberships with their effective permissions (block B06). */
export const Me = z.object({
  user: z.object({ id: z.uuid(), email: z.string(), name: z.string(), locale: Locale }),
  session: SessionInfo,
  memberships: z.array(MeMembership),
  /** Organisations of the user that are in a trial, grace or read-only period (block B28a); omitted when none. */
  trials: z.array(MeTrial).optional(),
});
export type Me = z.infer<typeof Me>;

/** Stable error codes of the auth routes (in addition to the common ones). */
export const AuthErrorCode = z.enum([
  'CODE_INVALID',
  'INVALID_CREDENTIALS',
  'RATE_LIMITED',
  'CSRF_INVALID',
  'STEP_UP_REQUIRED',
  'PASSWORD_SESSION_REQUIRED',
  'PASSWORD_POLICY',
  'TOKEN_INVALID',
  'PIN_INVALID',
  'PIN_SWITCH_DISABLED',
  'DEVICE_NOT_TRUSTED',
]);
export type AuthErrorCode = z.infer<typeof AuthErrorCode>;

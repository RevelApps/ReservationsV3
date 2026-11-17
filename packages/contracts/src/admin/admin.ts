import { z } from 'zod';
import { CountryCode, CreateLocationRequest, Slug } from '../tenancy/location.ts';

/**
 * The Guestit Admin console (block B27a; ADM-001; decisions B4, B5; register
 * DR-79): organisations created through the one onboarding service, the
 * duplicate warning that an admin may override with a reason, and
 * time-bound support access per organisation. Every write needs step-up.
 */

const organisationName = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => value === value.trim(), 'no leading or trailing spaces');

/** A written reason: an overridden duplicate, or support access (DR-79 a, b). */
export const AdminReason = z
  .string()
  .max(500)
  .refine((value) => value.trim().length >= 5, 'at least 5 characters');

export const OwnerStatus = z.enum(['invited', 'active']);

export const AdminOrganisation = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  country: z.string(),
  /** How it was created: `admin`, `self_registration`, `external_import` (or `seed` in development). */
  channel: z.string(),
  createdAt: z.iso.datetime({ offset: true }),
  archived: z.boolean(),
  locationCount: z.int(),
  firstLocationId: z.uuid().nullable(),
  town: z.string().nullable(),
  owner: z.object({ email: z.string(), status: OwnerStatus }).nullable(),
});
export type AdminOrganisation = z.infer<typeof AdminOrganisation>;

export const AdminOrganisationList = z.object({ items: z.array(AdminOrganisation) });
export type AdminOrganisationList = z.infer<typeof AdminOrganisationList>;

export const CreateAdminOrganisationRequest = z.strictObject({
  organisation: z.strictObject({ name: organisationName, slug: Slug, country: CountryCode }),
  /** Every organisation starts with one location; its town feeds the duplicate check. */
  firstLocation: CreateLocationRequest,
  /** The owner, invited as organisation_admin; they set their password through the invitation. */
  ownerEmail: z.email().max(254),
  /** Create it although it looks like an existing organisation (DR-79 a); audited. */
  duplicateReason: AdminReason.optional(),
});
export type CreateAdminOrganisationRequest = z.infer<typeof CreateAdminOrganisationRequest>;

export const CreatedAdminOrganisation = z.object({
  organisationId: z.uuid(),
  locationId: z.uuid(),
});
export type CreatedAdminOrganisation = z.infer<typeof CreatedAdminOrganisation>;

/** Why an organisation looks like an existing one (decision B4). */
export const DuplicateSignal = z.enum(['name_and_town', 'owner_email', 'external_record']);
export type DuplicateSignal = z.infer<typeof DuplicateSignal>;

/** Sent with `409 ORGANISATION_POSSIBLE_DUPLICATE` (console only; the caller holds organisation.create). */
export const DuplicateMatch = z.object({
  organisationId: z.uuid(),
  name: z.string(),
  town: z.string().nullable(),
  signal: DuplicateSignal,
});
export type DuplicateMatch = z.infer<typeof DuplicateMatch>;

/** At most 8 hours (decision B5; AUTHORIZATION-MATRIX.md "Support access"). */
export const MAX_SUPPORT_MINUTES = 480;

export const OpenSupportAccessRequest = z.strictObject({
  organisationId: z.uuid(),
  reason: AdminReason,
  minutes: z.int().min(15).max(MAX_SUPPORT_MINUTES),
});
export type OpenSupportAccessRequest = z.infer<typeof OpenSupportAccessRequest>;

export const SupportAccessStatus = z.enum(['live', 'expired', 'revoked']);

export const SupportAccess = z.object({
  id: z.uuid(),
  organisationId: z.uuid(),
  organisationName: z.string(),
  user: z.object({ id: z.uuid(), name: z.string(), email: z.string() }),
  reason: z.string(),
  grantedAt: z.iso.datetime({ offset: true }),
  expiresAt: z.iso.datetime({ offset: true }),
  revokedAt: z.iso.datetime({ offset: true }).nullable(),
  status: SupportAccessStatus,
});
export type SupportAccess = z.infer<typeof SupportAccess>;

export const SupportAccessList = z.object({ items: z.array(SupportAccess) });
export type SupportAccessList = z.infer<typeof SupportAccessList>;

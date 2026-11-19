import { z } from 'zod';
import { ExternalSyncStatus } from '../integrations/external-restaurant.ts';
import { AdminTrial } from '../onboarding/trial.ts';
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
  /** The trial (block B28a); every organisation has one, `active` unless self-registered and not converted. */
  trial: AdminTrial,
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

/**
 * Block B27b (ADM-002, ADM-003; decisions B6, T9; register DR-79 c): a
 * location's link to its third-party restaurant record and its POS connection
 * records, entered by hand — no provider call until blocks B34 and B35
 * (DR-02, DR-03).
 */

/** A location as the console's forms list it (organisation.read). */
export const AdminLocation = z.object({
  id: z.uuid(),
  organisationId: z.uuid(),
  organisationName: z.string(),
  name: z.string(),
  town: z.string(),
  /** Street and postal code, as the side-by-side comparison shows them. */
  address: z.string().nullable(),
  phone: z.string().nullable(),
  archived: z.boolean(),
});
export type AdminLocation = z.infer<typeof AdminLocation>;

export const AdminLocationList = z.object({ items: z.array(AdminLocation) });
export type AdminLocationList = z.infer<typeof AdminLocationList>;

export const ExternalLinkStatus = z.enum(['proposed', 'verified', 'rejected', 'unlinked']);
export type ExternalLinkStatus = z.infer<typeof ExternalLinkStatus>;

const trimmed = (min: number, max: number) =>
  z
    .string()
    .min(min)
    .max(max)
    .refine((value) => value === value.trim(), 'no leading or trailing spaces');

export const ProposeExternalLinkRequest = z.strictObject({
  locationId: z.uuid(),
  /** The record's identifier in the third-party system, as the admin found it. */
  externalRestaurantId: trimmed(1, 100),
  externalName: trimmed(1, 200),
  externalTown: trimmed(1, 100).optional(),
  externalAddress: trimmed(1, 300).optional(),
});
export type ProposeExternalLinkRequest = z.infer<typeof ProposeExternalLinkRequest>;

/** Verify a proposed link (version-checked). */
export const VerifyExternalLinkRequest = z.strictObject({ version: z.int().min(1) });
export type VerifyExternalLinkRequest = z.infer<typeof VerifyExternalLinkRequest>;

/** Reject a proposed link, or unlink a verified one: a written reason (version-checked). */
export const CloseExternalLinkRequest = z.strictObject({ version: z.int().min(1), reason: AdminReason });
export type CloseExternalLinkRequest = z.infer<typeof CloseExternalLinkRequest>;

export const ExternalLink = z.object({
  id: z.uuid(),
  organisationId: z.uuid(),
  organisationName: z.string(),
  /** The Guestit side of the comparison. */
  location: z.object({ id: z.uuid(), name: z.string(), town: z.string(), address: z.string().nullable() }),
  /** The third-party side, as the admin entered it. */
  external: z.object({
    id: z.string(),
    name: z.string(),
    town: z.string().nullable(),
    address: z.string().nullable(),
  }),
  status: ExternalLinkStatus,
  verifiedAt: z.iso.datetime({ offset: true }).nullable(),
  closedAt: z.iso.datetime({ offset: true }).nullable(),
  closedReason: z.string().nullable(),
  version: z.int(),
  createdAt: z.iso.datetime({ offset: true }),
  /** Synchronisation status (block B34; EXTERNAL-RESTAURANT-DATA.md acceptance 4, 6). */
  sync: ExternalSyncStatus,
});
export type ExternalLink = z.infer<typeof ExternalLink>;

export const ExternalLinkList = z.object({
  items: z.array(ExternalLink),
  /** Whether synchronisation is switched on (EXTERNAL_DATA=on; DR-98 d). */
  syncEnabled: z.boolean(),
});
export type ExternalLinkList = z.infer<typeof ExternalLinkList>;

/** Who set the connection up: the restaurant itself, or a Guestit Admin (decision T9). */
export const PosConnectionMode = z.enum(['self_service', 'admin_managed']);
/**
 * `pending` until a secret is issued; `active` once the POS can sign its
 * walk-in events (block B35; DR-99); `removed` keeps the history.
 */
export const PosConnectionStatus = z.enum(['pending', 'active', 'removed']);

export const CreatePosConnectionRequest = z.strictObject({
  /** The POS provider's name; no credentials are stored in block B27b. */
  provider: trimmed(2, 60),
});
export type CreatePosConnectionRequest = z.infer<typeof CreatePosConnectionRequest>;

export const PosConnection = z.object({
  id: z.uuid(),
  organisationId: z.uuid(),
  locationId: z.uuid(),
  provider: z.string(),
  mode: PosConnectionMode,
  status: PosConnectionStatus,
  version: z.int(),
  createdAt: z.iso.datetime({ offset: true }),
  removedAt: z.iso.datetime({ offset: true }).nullable(),
  lastEventAt: z.iso.datetime({ offset: true }).nullable(),
  /** Block B35: when the current secret was issued (never the secret itself). */
  secretIssuedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type PosConnection = z.infer<typeof PosConnection>;

export const PosConnectionList = z.object({ items: z.array(PosConnection) });
export type PosConnectionList = z.infer<typeof PosConnectionList>;

/** The console's view across organisations, with the names it shows. */
export const AdminPosConnection = PosConnection.extend({ organisationName: z.string(), locationName: z.string() });
export type AdminPosConnection = z.infer<typeof AdminPosConnection>;

export const AdminPosConnectionList = z.object({ items: z.array(AdminPosConnection) });
export type AdminPosConnectionList = z.infer<typeof AdminPosConnectionList>;

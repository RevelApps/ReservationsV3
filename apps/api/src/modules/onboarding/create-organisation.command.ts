import { CountryCode, CreateLocationRequest, Slug } from '@guestit/contracts';
import { z } from 'zod';

/**
 * Input of the one onboarding service (decision B4). Every channel builds this
 * command: the Guestit Admin console (block B27), self-registration (block
 * B28) and the import from the third-party system (block B34). It is not an
 * HTTP contract yet; block B27 exposes it.
 */
export const OnboardingChannel = z.enum(['admin', 'self_registration', 'external_import']);
export type OnboardingChannel = z.infer<typeof OnboardingChannel>;

const name = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => value === value.trim(), 'no leading or trailing spaces');

export const CreateOrganisationCommand = z.strictObject({
  channel: OnboardingChannel,
  organisation: z.strictObject({ name, slug: Slug, country: CountryCode }),
  /** Every organisation starts with one location; its town feeds duplicate detection. */
  firstLocation: CreateLocationRequest,
  /** The future owner: invited as organisation_admin in the same transaction (block B06). */
  ownerEmail: z.email().max(254),
  /** The organisation's record in the third-party restaurant system (block B34). */
  externalReference: z
    .strictObject({ system: z.string().min(1).max(50), recordId: z.string().min(1).max(200) })
    .optional(),
});
export type CreateOrganisationCommand = z.infer<typeof CreateOrganisationCommand>;

export interface CreatedOrganisation {
  organisationId: string;
  locationId: string;
}

import { SYSTEM_ACTOR } from '../modules/audit/audit-writer';
import type { CreateLocationRequest } from '@guestit/contracts';
import type { LocationRepository } from '../modules/tenancy/location.repository';
import type { CreateOrganisationCommand } from '../modules/onboarding/create-organisation.command';
import { PossibleDuplicateOrganisationError } from '../modules/onboarding/duplicate-detection';
import type { OnboardingService } from '../modules/onboarding/onboarding.service';

/**
 * Demo tenants for development and tests (block B04). Organisations are
 * created through the onboarding service like every other path; extra
 * locations through the scoped location repository. Fictitious data only
 * (`.invalid` addresses, no real people).
 */
export interface DemoTenant {
  command: CreateOrganisationCommand;
  extraLocations: CreateLocationRequest[];
}

export const DEMO_TENANTS: DemoTenant[] = [
  {
    command: {
      channel: 'admin',
      organisation: { name: 'Brasserie Demo Haven', slug: 'brasserie-demo-haven', country: 'NL' },
      firstLocation: {
        name: 'Brasserie Demo Haven',
        slug: 'haarlem',
        publicSlug: 'brasserie-demo-haven',
        timezone: 'Europe/Amsterdam',
        address: { line: 'Demostraat 1', postalCode: '2011 AA', town: 'Haarlem', country: 'NL' },
      },
      ownerEmail: 'owner@haven.demo.invalid',
    },
    extraLocations: [],
  },
  {
    command: {
      channel: 'admin',
      organisation: { name: 'Demo Groep Noord', slug: 'demo-groep-noord', country: 'NL' },
      firstLocation: {
        name: 'Noord Utrecht',
        slug: 'utrecht',
        publicSlug: 'demo-noord-utrecht',
        timezone: 'Europe/Amsterdam',
        address: { line: 'Voorbeeldplein 2', postalCode: '3511 AA', town: 'Utrecht', country: 'NL' },
      },
      ownerEmail: 'owner@noord.demo.invalid',
    },
    extraLocations: [
      {
        name: 'Noord Amersfoort',
        slug: 'amersfoort',
        publicSlug: 'demo-noord-amersfoort',
        timezone: 'Europe/Amsterdam',
        address: { line: 'Testweg 3', postalCode: '3811 AA', town: 'Amersfoort', country: 'NL' },
      },
    ],
  },
];

export type SeedOutcome = { name: string; result: 'created' | 'already present'; organisationId?: string };

/** Creates the demo tenants; running it again changes nothing. */
export async function seedDemoTenants(
  onboarding: OnboardingService,
  locations: LocationRepository,
  tenants: DemoTenant[] = DEMO_TENANTS,
): Promise<SeedOutcome[]> {
  const outcomes: SeedOutcome[] = [];
  for (const tenant of tenants) {
    try {
      const { organisationId } = await onboarding.createOrganisation(tenant.command);
      for (const location of tenant.extraLocations) await locations.create({ organisationId }, location, SYSTEM_ACTOR);
      outcomes.push({ name: tenant.command.organisation.name, result: 'created', organisationId });
    } catch (error) {
      if (!(error instanceof PossibleDuplicateOrganisationError)) throw error;
      outcomes.push({
        name: tenant.command.organisation.name,
        result: 'already present',
        organisationId: error.matches[0]?.organisationId,
      });
    }
  }
  return outcomes;
}

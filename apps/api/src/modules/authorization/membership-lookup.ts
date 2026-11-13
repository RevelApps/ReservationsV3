/**
 * Memberships for PIN switching (block B05; register DR-39). A PIN works only
 * on a trusted device of a location where the person has a membership
 * (docs/security/AUTHENTICATION.md § PIN quick switch). Memberships arrive
 * with block B06, which replaces the production implementation; until then
 * nobody has a membership, so PIN switching fails closed. Tests bind their own.
 */
export abstract class MembershipLookup {
  /** Does the user hold an active membership covering this location? */
  abstract hasLocationAccess(userId: string, organisationId: string, locationId: string): Promise<boolean>;
  /** Users with an active membership covering this location. */
  abstract staffAtLocation(organisationId: string, locationId: string): Promise<string[]>;
}

/** Until block B06 there are no memberships. */
export class NoMembershipLookup extends MembershipLookup {
  hasLocationAccess(): Promise<boolean> {
    return Promise.resolve(false);
  }

  staffAtLocation(): Promise<string[]> {
    return Promise.resolve([]);
  }
}

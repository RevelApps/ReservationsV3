/**
 * The port to the third-party .NET restaurant system (block B34; ADR 0015;
 * decision T8; registers DR-02, DR-98 d). This directory is the only code that
 * talks to the provider — a static check enforces it
 * (apps/api/src/modules/integrations/external-restaurant/boundary.test.ts).
 *
 * The provider's API is not documented yet (DR-02): only the simulated
 * provider exists. Its records are already the normalised models of
 * `@guestit/contracts` (external-restaurant.ts); a real provider will map its
 * own fields to them inside this directory, so provider fields never reach
 * the domain modules. Every record is validated after the port either way.
 *
 * Read only: the port has no write method (decisions B6, T8).
 */

export interface ProviderPage {
  items: unknown[];
  /** The cursor of the next page, or null after the last page. Stored as the run's checkpoint. */
  next: string | null;
}

export interface ExternalRestaurantProvider {
  /** A short name for logs and the console, never a secret. */
  readonly name: string;
  /** Records matching a name, town or id (the console's search). */
  search(query: string): Promise<unknown[]>;
  /** One restaurant's reference data, or null when the record does not exist. */
  restaurant(externalId: string): Promise<unknown | null>;
  /** One page of a restaurant's product catalogue. */
  products(externalId: string, cursor: string | null): Promise<ProviderPage>;
  /** One page of a restaurant's revenue for business dates `from`..`to` (inclusive). */
  revenue(externalId: string, from: string, to: string, cursor: string | null): Promise<ProviderPage>;
}

/**
 * The provider cannot be reached, or answers with a transport error: the run
 * fails, keeps its checkpoint and is retried with back-off. `code` is a short
 * constant; provider messages never reach logs or the console (they could
 * carry credentials).
 */
export class ProviderUnavailableError extends Error {
  constructor(readonly code: string = 'provider_unavailable') {
    super(code);
    this.name = 'ProviderUnavailableError';
  }
}

export interface ExternalDataConfig {
  /** EXTERNAL_DATA=on: the production switch `reservations.external_data` (DR-98 d). Default off. */
  enabled: boolean;
}

export function externalDataFromEnv(env: Record<string, string | undefined>): ExternalDataConfig {
  return { enabled: env.EXTERNAL_DATA === 'on' };
}

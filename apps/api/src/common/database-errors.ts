import { ApiError } from './api-error';

/**
 * Maps PostgreSQL constraint violations to stable API errors. The database is
 * the last word on uniqueness and validity (a concurrent request can always
 * win the race), so these are expected outcomes, not server errors. Anything
 * not listed is rethrown unchanged and becomes a 500.
 */
const UNIQUE_VIOLATIONS: Record<string, [code: string, message: string]> = {
  location_public_slug_key: ['PUBLIC_SLUG_TAKEN', 'This public address is already in use.'],
  location_organisation_id_slug_key: [
    'LOCATION_SLUG_TAKEN',
    'This organisation already has a location with this slug.',
  ],
  organisation_slug_key: ['ORGANISATION_SLUG_TAKEN', 'This organisation slug is already in use.'],
  guest_live_email_key: ['GUEST_EMAIL_EXISTS', 'Another guest of this organisation has this email address.'],
  membership_live_key: ['MEMBERSHIP_EXISTS', 'This person already has a membership or a pending invitation here.'],
};

const CHECK_VIOLATIONS: Record<string, string> = {
  location_timezone_check: 'timezone',
};

interface PgError {
  code?: string;
  constraint?: string;
}

export function mapDatabaseError(error: unknown): never {
  const pg = error as PgError;
  const unique = pg?.code === '23505' && pg.constraint ? UNIQUE_VIOLATIONS[pg.constraint] : undefined;
  if (unique) throw ApiError.conflict(unique[0], unique[1]);
  const field = pg?.code === '23514' && pg.constraint ? CHECK_VIOLATIONS[pg.constraint] : undefined;
  if (field) throw ApiError.validation([{ field, code: 'invalid' }]);
  throw error;
}

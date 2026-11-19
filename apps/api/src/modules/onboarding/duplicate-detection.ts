import { Injectable } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { DB } from '../../database/db.generated';
import type { CreateOrganisationCommand } from './create-organisation.command';

/**
 * Duplicate detection for onboarding (decision B4;
 * docs/multistore/MULTI-TENANT-ARCHITECTURE.md): the same name and town, the
 * same owner address, or the same external record. Each signal is a source
 * behind one port, so blocks that own the data plug in their lookup without
 * touching the service (register DR-37):
 * - name and town: here, against the database (block B04);
 * - owner email: a live or invited membership with the same address in any
 *   organisation (block B27a; register DR-79 interpretation 5);
 * - external record: an open external link to the same record (block B34).
 */
export type DuplicateSignal = 'name_and_town' | 'owner_email' | 'external_record';

export interface DuplicateMatch {
  organisationId: string;
  signal: DuplicateSignal;
}

export abstract class DuplicateSignalSource {
  abstract readonly signal: DuplicateSignal;
  /** Ids of existing organisations that match; runs inside the onboarding transaction. */
  abstract find(trx: Transaction<DB>, command: CreateOrganisationCommand): Promise<string[]>;
}

export const DUPLICATE_SIGNAL_SOURCES = Symbol('DUPLICATE_SIGNAL_SOURCES');

/** Same normalised organisation name with a location in the same normalised town, across all tenants. */
@Injectable()
export class NameAndTownSource extends DuplicateSignalSource {
  readonly signal = 'name_and_town' as const;

  async find(trx: Transaction<DB>, command: CreateOrganisationCommand): Promise<string[]> {
    // Row-level security hides other tenants; this SECURITY DEFINER function
    // returns matching ids only (db/migrations/*_organisation_duplicate_detection.sql).
    const { rows } = await sql<{ organisation_id: string }>`
      SELECT organisation_id FROM app_find_duplicate_organisations(
        ${command.organisation.name}, ${command.firstLocation.address.town})`.execute(trx);
    return rows.map((row) => row.organisation_id);
  }
}

/** The owner's address is already a member, or invited, somewhere (block B27a; ids only, across tenants). */
@Injectable()
export class OwnerEmailSource extends DuplicateSignalSource {
  readonly signal = 'owner_email' as const;

  async find(trx: Transaction<DB>, command: CreateOrganisationCommand): Promise<string[]> {
    const { rows } = await sql<{ organisation_id: string }>`
      SELECT organisation_id FROM app_find_organisations_by_member_email(${command.ownerEmail})`.execute(trx);
    return rows.map((row) => row.organisation_id);
  }
}

/**
 * The same external record already has a proposed or verified link in an
 * organisation (block B34; ids only, across tenants). Only a command that
 * names an external record can match.
 */
@Injectable()
export class ExternalRecordSource extends DuplicateSignalSource {
  readonly signal = 'external_record' as const;

  async find(trx: Transaction<DB>, command: CreateOrganisationCommand): Promise<string[]> {
    if (!command.externalReference) return [];
    const { rows } = await sql<{ organisation_id: string }>`
      SELECT organisation_id FROM app_find_organisations_by_external_record(
        ${command.externalReference.recordId})`.execute(trx);
    return rows.map((row) => row.organisation_id);
  }
}

/** Runs every source; one match is enough. Results are de-duplicated and stable. */
export async function detectDuplicates(
  sources: readonly DuplicateSignalSource[],
  trx: Transaction<DB>,
  command: CreateOrganisationCommand,
): Promise<DuplicateMatch[]> {
  const seen = new Set<string>();
  const matches: DuplicateMatch[] = [];
  for (const source of sources) {
    for (const organisationId of await source.find(trx, command)) {
      const key = `${source.signal}:${organisationId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      matches.push({ organisationId, signal: source.signal });
    }
  }
  return matches;
}

/** Thrown instead of creating a second organisation unless a Guestit Admin gives a reason (DR-79 a). */
export class PossibleDuplicateOrganisationError extends Error {
  readonly code = 'ORGANISATION_POSSIBLE_DUPLICATE';
  constructor(readonly matches: DuplicateMatch[]) {
    super(`possible duplicate of ${matches.length} existing organisation(s)`);
    this.name = 'PossibleDuplicateOrganisationError';
  }
}

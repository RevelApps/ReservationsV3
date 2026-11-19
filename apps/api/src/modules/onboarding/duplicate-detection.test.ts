import type { Transaction } from 'kysely';
import { describe, expect, it } from 'vitest';
import type { DB } from '../../database/db.generated';
import { CreateOrganisationCommand } from './create-organisation.command';
import {
  detectDuplicates,
  type DuplicateSignal,
  type DuplicateSignalSource,
  ExternalRecordSource,
  PossibleDuplicateOrganisationError,
} from './duplicate-detection';

// Block B04 required test: duplicate-detection unit tests (decision B4).

const trx = {} as Transaction<DB>;
const ORG_1 = '0192f0a0-0000-7000-8000-000000000001';
const ORG_2 = '0192f0a0-0000-7000-8000-000000000002';

const command: CreateOrganisationCommand = {
  channel: 'admin',
  organisation: { name: 'De Haven', slug: 'de-haven', country: 'NL' },
  firstLocation: {
    name: 'De Haven',
    slug: 'haarlem',
    publicSlug: 'de-haven',
    timezone: 'Europe/Amsterdam',
    address: { town: 'Haarlem', country: 'NL' },
  },
  ownerEmail: 'owner@haven.test.invalid',
  externalReference: { system: 'third-party', recordId: 'R-1' },
};

const source = (signal: DuplicateSignal, ids: string[], seen: string[] = []): DuplicateSignalSource => ({
  signal,
  find: (_trx, cmd) => {
    seen.push(`${signal}:${cmd.organisation.name}`);
    return Promise.resolve(ids);
  },
});

describe('detectDuplicates (block B04)', () => {
  it('finds nothing when no source matches', async () => {
    expect(await detectDuplicates([source('name_and_town', []), source('owner_email', [])], trx, command)).toEqual([]);
  });

  it.each(['name_and_town', 'owner_email', 'external_record'] as const)('one match on %s is enough', async (signal) => {
    const matches = await detectDuplicates(
      [source('name_and_town', []), source('owner_email', []), source('external_record', []), source(signal, [ORG_1])],
      trx,
      command,
    );
    expect(matches).toEqual([{ organisationId: ORG_1, signal }]);
  });

  it('reports every signal that matched, without repeating a pair', async () => {
    const matches = await detectDuplicates(
      [source('name_and_town', [ORG_1, ORG_1]), source('owner_email', [ORG_1, ORG_2])],
      trx,
      command,
    );
    expect(matches).toEqual([
      { organisationId: ORG_1, signal: 'name_and_town' },
      { organisationId: ORG_1, signal: 'owner_email' },
      { organisationId: ORG_2, signal: 'owner_email' },
    ]);
  });

  it('asks every source, in order, with the whole command', async () => {
    const seen: string[] = [];
    await detectDuplicates(
      [source('name_and_town', [], seen), source('owner_email', [ORG_1], seen), source('external_record', [], seen)],
      trx,
      command,
    );
    expect(seen).toEqual(['name_and_town:De Haven', 'owner_email:De Haven', 'external_record:De Haven']);
  });

  it('the external-record source (block B34) only looks up a command that names an external record', async () => {
    // Without an external reference there is nothing to compare: no query at all (the transaction is never used).
    const untouched = new Proxy(
      {},
      {
        get: () => {
          throw new Error('queried');
        },
      },
    ) as unknown as Transaction<DB>;
    const { externalReference: _none, ...withoutRecord } = command;
    expect(await new ExternalRecordSource().find(untouched, withoutRecord)).toEqual([]);
  });

  it('the error carries a stable code and the matches, no personal data', () => {
    const error = new PossibleDuplicateOrganisationError([{ organisationId: ORG_1, signal: 'owner_email' }]);
    expect(error.code).toBe('ORGANISATION_POSSIBLE_DUPLICATE');
    expect(error.message).not.toContain('owner@');
  });
});

describe('CreateOrganisationCommand', () => {
  it('accepts a complete command', () => {
    expect(CreateOrganisationCommand.safeParse(command).success).toBe(true);
  });

  it.each([
    ['an unknown channel', { channel: 'api' }],
    ['a padded name', { organisation: { ...command.organisation, name: ' De Haven' } }],
    ['a bad slug', { organisation: { ...command.organisation, slug: 'De Haven' } }],
    ['a lower-case country', { organisation: { ...command.organisation, country: 'nl' } }],
    ['no town', { firstLocation: { ...command.firstLocation, address: { country: 'NL' } } }],
    ['an invalid owner email', { ownerEmail: 'owner' }],
    ['an unknown field', { organisationId: ORG_1 }],
  ])('refuses %s', (_label, change) => {
    expect(CreateOrganisationCommand.safeParse({ ...command, ...change }).success).toBe(false);
  });
});

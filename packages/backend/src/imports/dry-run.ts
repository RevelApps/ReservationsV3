import {
  blockingIssues,
  type ImportPreview,
  NOTICE_ROW_ISSUES,
  type JobScope,
  type OccupancyChoice,
  type RESERVATION_STATUSES,
  type RowIssue,
  type TargetField,
  type ValueMapping,
} from '@guestit/contracts';
import type { Logger } from '@guestit/observability/node';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../database/database.ts';
import type { DB } from '../database/db.generated.ts';
import { jobErased } from './erasure.ts';
import { withTenantContext } from '../database/tenant-context.ts';
import type { ObjectStore } from '../files/object-store.ts';
import { liveGuests, matchGuests, type MatchOutcome } from '../guests/matching.ts';
import {
  anonymisedFamilies,
  DEFAULT_GUEST_RETENTION,
  eraseImportTraces,
  type GuestRetentionConfig,
} from '../guests/retention.ts';
import { retentionCutoff } from '../audit/maintenance.ts';
import {
  currentBusinessDate,
  loadExceptions,
  loadServices,
  loadSettings,
  toDateException,
  toStaySettings,
  toWeekService,
} from '../services/service-records.ts';
import { serviceAt, stayFor } from '../services/service-rules.ts';
import { addDays, resolveLocal } from '../time/time.ts';
import { auditImport } from './analyze.ts';
import { ImportFileError, NeedsExtractionError } from './errors.ts';
import { loadDocument } from './document-store.ts';
import { type BatchSibling, linkBatch } from './batch-link.ts';
import { type JobLocation, jobLocationOf, withoutOtherLocation } from './location-columns.ts';
import { DEPENDENCIES_KEY, type DryRunDependency } from './dry-run-dependencies.ts';
import { importedInstant } from './normalise.ts';
import { type FillProfile, fillProfileOf, fillSourcesOf, markNotFilled } from './fill.ts';
import {
  type CandidateProfile,
  type GroupFacts,
  planRow,
  type Reading,
  type RecordFacts,
  type RowPlan,
} from './plan.ts';
import {
  alternativesOf,
  contactlessGroups,
  groupRows,
  type MappedColumn,
  type ParsedRow,
  parseRows,
  useAlternatives,
} from './rows.ts';
import type { SourceDocument } from './source.ts';
import {
  consentOptOuts,
  groupEmails,
  groupPhones,
  sameContact,
  consentContacts,
  consentContactsOf,
  optOutBars,
} from './consent.ts';

/** DR-194: the fields that hold allergy or dietary data (health data; the dry run's dietary permission). */
export const DIETARY_FIELDS: readonly string[] = ['guest.dietary', 'guest.allergens', 'guest.allergyText'];

/**
 * The dry run of one import job (block B24; worker job `import.dry-run`;
 * AIMIG-005..009, IMPORT-003..005): read the stored file with the mapping in
 * force, validate every row, group the rows of one guest, match each group
 * with the guest matching of block B08, read the time in the location's zone,
 * match the table, look for clashes, plan every row and store the plans as
 * import records of the next run, with the resolution candidates and the
 * preview figures.
 *
 * It reads guests, services, tables and occupancy and writes ONLY
 * import_record, entity_resolution_candidate, import_job and one audit event —
 * never a domain row (acceptance 3). Never logs a value from the file.
 */

export interface ImportDryRunDeps {
  db: Database;
  store: ObjectStore | null;
  logger: Logger;
  now: () => Date;
  /** GUEST_SHARED_PHONE_THRESHOLD (DR-26). */
  sharedPhoneThreshold: number;
  /** RETENTION_GUEST_* (DR-189: the preview counts new profiles already due); default DEFAULT_GUEST_RETENTION. */
  guestRetention?: GuestRetentionConfig;
}

export type ImportDryRunOutcome = 'validated' | 'failed' | 'skipped';

const INSERT_CHUNK = 500;
const UNMAPPED_LIMIT = 50;
/** Arrivals that hold a table (cancelled and no-show reservations do not). */
const HOLDS_TABLE = new Set(['confirmed', 'request']);

interface JobRow {
  id: string;
  location_id: string;
  status: string;
  version: number;
  mapping_version: number;
  dry_run: number;
  occupancy_choice: string | null;
  dietary_lawful_basis: string | null;
  file_ref: string;
  source_type: string;
  part: string | null;
  extracted_ref: string | null;
  batch_id: string | null;
  country: string;
  timezone: string;
}

/** The other analysed files of the batch with their current mapping (cancelled and failed ones do not count). */
async function batchSiblings(
  trx: Transaction<DB>,
  store: ObjectStore,
  job: JobRow,
  location: JobLocation,
): Promise<{ siblings: BatchSibling[]; read: DryRunDependency[] }> {
  const others = await trx
    .selectFrom('import_job as j')
    .innerJoin('import_source as s', 's.import_job_id', 'j.id')
    .select(['j.id', 'j.mapping_version', 's.file_ref', 's.source_type', 's.part', 's.extracted_ref'])
    .where('j.batch_id', '=', job.batch_id)
    .where('j.id', '!=', job.id)
    // DR-194 (k): an erased file is never read (the whole batch is marked; this is the second guard).
    .where('j.erased_at', 'is', null)
    .where('j.status', 'in', ['analyzed', 'mapped', 'validating', 'validated', 'committing', 'committed'])
    .orderBy('j.batch_index')
    .execute();
  const siblings: BatchSibling[] = [];
  // DR-194 (D1, the dry run's dependencies): every file of the batch this dry run may read, at its version.
  const read = others.map((other) => ({ jobId: other.id, mappingVersion: other.mapping_version }));
  for (const other of others) {
    const mapping = await trx
      .selectFrom('import_mapping')
      .select(['source_column', 'target_field'])
      .where('import_job_id', '=', other.id)
      .where('mapping_version', '=', other.mapping_version)
      .where('target_field', 'is not', null)
      .execute();
    if (!mapping.some((m) => m.target_field === 'guest.externalId')) continue;
    let document: SourceDocument | null;
    try {
      document = await loadDocument(store, other);
    } catch {
      continue;
    }
    if (!document) continue;
    siblings.push({
      document,
      // DR-194 (D1, the central filter): the same filter for the columns a linked file takes from this one (Codex review of 0c6faf66).
      columns: withoutOtherLocation(
        mapping.map((m) => ({ sourceColumn: m.source_column, targetField: m.target_field as TargetField })),
        location,
      ),
    });
  }
  return { siblings, read };
}

export async function dryRunImport(
  deps: ImportDryRunDeps,
  scope: JobScope,
  importJobId: string,
): Promise<ImportDryRunOutcome> {
  const { db, logger } = deps;
  const fields = { importJobId, organisationId: scope.organisationId };
  const job: JobRow | undefined = await withTenantContext(db, scope, (trx) =>
    trx
      .selectFrom('import_job as j')
      .innerJoin('import_source as s', 's.import_job_id', 'j.id')
      .innerJoin('organisation as o', 'o.id', 'j.organisation_id')
      .innerJoin('location as l', 'l.id', 'j.location_id')
      .select([
        'j.id',
        'j.location_id',
        'j.status',
        'j.version',
        'j.mapping_version',
        'j.dry_run',
        'j.occupancy_choice',
        'j.dietary_lawful_basis',
        's.file_ref',
        's.source_type',
        's.part',
        's.extracted_ref',
        'j.batch_id',
        'o.country',
        'l.timezone',
      ])
      .where('j.id', '=', importJobId)
      .executeTakeFirst(),
  );
  if (!job || job.status !== 'validating') {
    logger.info('import dry run skipped: the job is not waiting for one', { ...fields, status: job?.status ?? null });
    return 'skipped';
  }
  // DR-194, Codex delta on cf2ee44a, point 1: anonymising a guest erased rows of this job; its source is never
  // read again (the request is refused too; this is a run queued before).
  const erased = await withTenantContext(db, scope, (trx) =>
    trx.selectFrom('import_job').select('erased_at').where('id', '=', importJobId).executeTakeFirst(),
  );
  if (erased?.erased_at) return fail(deps, scope, job);
  if (!deps.store) throw new Error('the import dry run needs object storage (OBJECT_STORAGE_*)');
  let document: SourceDocument | null;
  try {
    // FEAT-027: the same loader as the analysis (a part of a file, or a document's extracted table).
    document = await loadDocument(deps.store, job);
  } catch (error) {
    if (error instanceof ImportFileError || error instanceof NeedsExtractionError) return fail(deps, scope, job);
    throw error;
  }
  if (!document) return fail(deps, scope, job);
  let table: SourceDocument = document;

  const located = { ...scope, locationId: job.location_id };
  const now = deps.now();
  const run = job.dry_run + 1;
  const options = {
    occupancy: (job.occupancy_choice ?? 'without_table') as OccupancyChoice,
    dietary: job.dietary_lawful_basis !== null,
  };

  // DR-194 (D1, the central filter): the location, read once and outside the dry run's transaction.
  const location = await jobLocationOf(db, located);
  const prepared = await withTenantContext(db, located, async (trx) => {
    const mapping = await trx
      .selectFrom('import_mapping')
      .select(['source_column', 'target_field', 'value_mappings_json', 'origin'])
      .where('import_job_id', '=', job.id)
      .where('mapping_version', '=', job.mapping_version)
      .orderBy('position')
      .execute();
    // DR-194 (D1, the central filter): the central filter — a bookings column of another location is never read, whatever the
    // mapping came from (also one saved before D1).
    let columns: MappedColumn[] = withoutOtherLocation(
      mapping
        .filter((m) => m.target_field !== null)
        .map((m) => ({ sourceColumn: m.source_column, targetField: m.target_field as TargetField })),
      location,
    );
    const valueMappings = mapping.flatMap((m) => m.value_mappings_json as unknown as ValueMapping[]);
    // FEAT-027: a guest number in this file brings the guest's details from another file of the batch.
    let linkedRows = 0;
    const dependencies: DryRunDependency[] = [{ jobId: job.id, mappingVersion: job.mapping_version }];
    if (job.batch_id) {
      const { siblings, read } = await batchSiblings(trx, deps.store!, job, location);
      dependencies.push(...read);
      const linked = linkBatch(table, columns, siblings);
      table = linked.document;
      columns = linked.columns;
      linkedRows = linked.linked;
    }
    const rows = parseRows(table, columns, valueMappings, job.country, { dietary: options.dietary });
    const listed = document.serviceList;
    if (listed) {
      for (const row of rows) {
        row.values.maxDurationMin = listed.details[row.rowNumber - 1]?.maxDurationMin ?? null;
        row.values.keepTableName = true;
      }
    }
    useAlternatives(rows, await takenAlternatives(trx, scope.organisationId, rows), deps.sharedPhoneThreshold);
    const readings = await readTimes(trx, job, rows, now);
    // DR-194 (l): a Zenchef guest with a name and no contact is a profile of its own (a group of one).
    const groups = contactlessGroups(rows, groupRows(rows, deps.sharedPhoneThreshold));
    const groupFacts = await matchGroups(trx, scope.organisationId, rows, groups, deps.sharedPhoneThreshold);
    // DR-189: a value that will not reach the guest is said so (notice not_filled),
    // never dropped silently. A group waiting for a decision is marked when it is decided.
    const matched = [...groupFacts.values()].flatMap((f) => (f.outcome === 'match' && f.guestId ? [f.guestId] : []));
    const fillProfiles = await loadFillProfiles(trx, scope.organisationId, matched);
    markNotFilled(
      rows,
      groups,
      (group) => {
        const facts = groupFacts.get(group);
        if (!facts || facts.outcome === 'new') return { kind: 'new' };
        if (facts.outcome === 'match' && facts.guestId && fillProfiles.has(facts.guestId)) {
          return { kind: 'existing', profile: fillProfiles.get(facts.guestId)! };
        }
        return { kind: 'pending' };
      },
      { dietary: options.dietary, instantOf: (value) => importedInstant(value, job.timezone, now).getTime() },
    );
    // Review 2026-12-19, DR-194 (h): a yes never overrides an opt-out of its email or number on another profile,
    // unless the file dates it after that no.
    const optOuts = await consentOptOuts(
      trx,
      scope.organisationId,
      consentContacts(rows, job.timezone, now, job.country),
    );
    // DR-194 (h), the lead 2026-12-20: review consent gets the same check.
    const reviewOptOuts = await consentOptOuts(
      trx,
      scope.organisationId,
      consentContacts(rows, job.timezone, now, job.country, 'review'),
      'review',
    );
    // DR-194: allergy columns need the same permission as the dietary column.
    const dietaryMapped = columns.some((c) => DIETARY_FIELDS.includes(c.targetField));
    const automatic = mapping.length === 0 ? 0 : mapping.filter((m) => m.origin === 'ai').length / mapping.length;
    // DR-189: the guest tags the location has defined (Settings), to list the names the import adds.
    const definedTags = await trx
      .selectFrom('tag_definition')
      .select('name')
      .where('location_id', '=', job.location_id)
      .where('kind', '=', 'guest')
      .execute();
    return {
      rows,
      readings,
      groups,
      groupFacts,
      optOuts,
      reviewOptOuts,
      dietaryMapped,
      automatic,
      linkedRows,
      dependencies,
      definedTags: definedTags.map((t) => t.name),
    };
  });
  if (prepared.linkedRows > 0) {
    logger.info('import rows linked to guests of another file of the batch', { ...fields, rows: prepared.linkedRows });
  }

  const { rows, readings, groups, groupFacts, optOuts, reviewOptOuts } = prepared;
  // DR-189: a last activity from the file before the retention cutoff (only when retention counts from it).
  const retention = deps.guestRetention ?? DEFAULT_GUEST_RETENTION;
  const cutoff = retention.start === 'last_activity' ? retentionCutoff(now, retention.months) : null;
  const firstByExternalId = new Map<string, number>();
  const emails = groupEmails(rows, groups);
  const phones = groupPhones(rows, groups);
  const records = rows.map((row, i) => {
    let duplicateOf: number | null = null;
    if (blockingIssues(row.issues).length === 0 && row.values.externalId) {
      const first = firstByExternalId.get(row.values.externalId);
      if (first === undefined) firstByExternalId.set(row.values.externalId, row.rowNumber);
      else duplicateOf = first;
    }
    const group = groups[i] ?? null;
    const contacts = consentContactsOf(row.values, job.timezone, now, job.country);
    const review = consentContactsOf(row.values, job.timezone, now, job.country, 'review');
    const facts: RecordFacts = {
      group: group ? groupFacts.get(group)! : null,
      ownEmail: group ? sameContact(row.values.email, emails.get(group)) : false,
      ownPhone: group ? sameContact(row.values.phone, phones.get(group)) : false,
      // DR-194 (Codex review, point 1): every yes, dated or not, against the opt-outs of its contact.
      emailOptedOut: contacts.email !== null && optOutBars(contacts.emailAt, optOuts.emails.get(contacts.email)),
      phoneOptedOut: contacts.phone !== null && optOutBars(contacts.phoneAt, optOuts.phones.get(contacts.phone)),
      reviewEmailOptedOut: review.email !== null && optOutBars(review.emailAt, reviewOptOuts.emails.get(review.email)),
      reviewSmsOptedOut: review.phone !== null && optOutBars(review.phoneAt, reviewOptOuts.phones.get(review.phone)),
      readings: readings[i]!.readings,
      tableNamed: row.values.areaOrTable !== null,
      tableId: readings[i]!.tableId,
      zoneId: readings[i]!.zoneId,
      duplicateOf,
      // DR-189: the sources of the row's values (never the values), to mark it again after a decision.
      fill: fillSourcesOf(row),
      ...(cutoff && row.values.lastActivityAt
        ? { retentionDue: importedInstant(row.values.lastActivityAt, job.timezone, now) < cutoff }
        : {}),
    };
    const plan = planRow({ ...row, group, facts, decision: null, occurrence: null }, options);
    return { row, group, facts, plan };
  });

  const staticPreview = {
    run,
    ranAt: now.toISOString(),
    occupancy: options.occupancy,
    mappedAutomatically: Math.round(prepared.automatic * 1000) / 1000,
    statusConversions: statusConversions(rows),
    unmappedValues: unmappedValues(rows),
    notices: noticesOf(rows.map((row) => row.issues)),
    newGuestTags: newGuestTagsOf(rows, prepared.definedTags),
    dietaryIncluded: options.dietary && prepared.dietaryMapped,
  };

  let erasedMeanwhile = false;
  const stored = await withTenantContext(db, located, async (trx) => {
    // DR-194 (k), the central rule: under the job's lock, after the work and before the write.
    if (await jobErased(trx, job.id)) {
      erasedMeanwhile = true;
      return null;
    }
    const current = await trx
      .selectFrom('import_job')
      .select(['version', 'status'])
      .where('id', '=', job.id)
      .forUpdate()
      .executeTakeFirst();
    if (!current || current.status !== 'validating' || current.version !== job.version) return null;
    const ids = await insertRecords(trx, located, job.id, run, records, now);
    await insertCandidates(trx, located, job.id, run, records, ids, now);
    const preview = await computePreview(trx, job.id, run, await staticOf(trx, job.id, staticPreview));
    await trx
      .updateTable('import_job')
      .set({
        status: 'validated',
        dry_run: run,
        dry_run_at: now,
        counts_json: JSON.stringify({ ...preview, [DEPENDENCIES_KEY]: prepared.dependencies }),
        updated_at: now,
        version: job.version + 1,
      })
      .where('id', '=', job.id)
      .execute();
    await auditImport(
      trx,
      scope,
      job,
      'import.dry_run',
      {
        run,
        records: preview.records,
        pending: preview.pending,
        invalid: preview.invalid,
        guestsNew: preview.guests.new,
        reservationsImportable: preview.reservations.importable,
        dietaryIncluded: preview.dietary.included,
      },
      now,
    );
    // DR-194 (k), Codex delta on e5b4df9b point 2 and ba10e467: the guests this run points at, with their merge
    // families, read FOR SHARE (anonymisation updates the guest row, so the two serialise). When one was
    // anonymised meanwhile, the run is erased by the same routine as anonymisation (rows, batch marker, preview
    // values, samples, value mappings), in this transaction.
    const gone = new Set<string>();
    for (const chunk of guestIdChunks(records)) {
      for (const id of await anonymisedFamilies(trx, scope.organisationId, chunk)) gone.add(id);
    }
    if (gone.size > 0) await eraseImportTraces(trx, scope.organisationId, [...gone], now);
    return preview;
  });
  if (erasedMeanwhile) return fail(deps, scope, job);
  if (!stored) {
    logger.info('import dry run discarded: the job changed meanwhile', fields);
    return 'skipped';
  }
  logger.info('import dry run finished', { ...fields, run, records: stored.records, pending: stored.pending });
  return 'validated';
}

/** The dry run's own figures, which later decisions do not change. */
export interface StaticPreview {
  run: number;
  ranAt: string;
  occupancy: OccupancyChoice;
  dietary: ImportPreview['dietary'];
  mappedAutomatically: number;
  statusConversions: ImportPreview['statusConversions'];
  unmappedValues: ImportPreview['unmappedValues'];
  notices?: ImportPreview['notices'];
  newGuestTags?: ImportPreview['newGuestTags'];
}

async function staticOf(
  trx: Transaction<DB>,
  jobId: string,
  input: {
    run: number;
    ranAt: string;
    occupancy: OccupancyChoice;
    mappedAutomatically: number;
    statusConversions: ImportPreview['statusConversions'];
    unmappedValues: ImportPreview['unmappedValues'];
    notices: NonNullable<ImportPreview['notices']>;
    newGuestTags: string[];
    dietaryIncluded: boolean;
  },
): Promise<StaticPreview> {
  const permission = await trx
    .selectFrom('import_job')
    .select(['dietary_lawful_basis', 'dietary_note', 'dietary_granted_by', 'dietary_granted_at'])
    .where('id', '=', jobId)
    .executeTakeFirstOrThrow();
  return {
    run: input.run,
    ranAt: input.ranAt,
    occupancy: input.occupancy,
    mappedAutomatically: input.mappedAutomatically,
    statusConversions: input.statusConversions,
    unmappedValues: input.unmappedValues,
    notices: input.notices,
    newGuestTags: input.newGuestTags,
    dietary: {
      included: input.dietaryIncluded,
      lawfulBasis: (permission.dietary_lawful_basis as 'consent' | 'other' | null) ?? null,
      note: permission.dietary_note,
      grantedBy: permission.dietary_granted_by,
      grantedAt: permission.dietary_granted_at ? new Date(permission.dietary_granted_at).toISOString() : null,
    },
  };
}

/**
 * The preview: the dry run's own figures plus counts over the stored plans of
 * the run — one source, so the figures always match what the commit will do.
 */
export async function computePreview(
  trx: Transaction<DB>,
  jobId: string,
  run: number,
  fixed: StaticPreview,
): Promise<ImportPreview> {
  const counts = await sql<Record<string, string | number>>`
    SELECT
      count(*) AS records,
      count(DISTINCT group_key) FILTER (WHERE guest_action = 'new') AS guests_new,
      count(DISTINCT plan_json->'guest'->>'guestId') FILTER (WHERE guest_action IN ('existing', 'update')) AS guests_existing,
      count(DISTINCT plan_json->'guest'->>'guestId') FILTER (WHERE guest_action = 'update') AS guests_updated,
      count(DISTINCT group_key) FILTER (WHERE guest_action = 'merge') AS guests_merged,
      count(*) FILTER (WHERE guest_action = 'new' AND group_key = 'g' || row_number
                         AND (facts_json->>'retentionDue')::boolean) AS beyond_retention,
      count(*) FILTER (WHERE guest_action = 'contact_only') AS contact_only,
      count(*) FILTER (WHERE guest_action = 'new' AND group_key = 'g' || row_number
                         AND normalised_json->>'email' IS NULL AND normalised_json->>'phone' IS NULL) AS without_contact,
      count(*) FILTER (WHERE guest_action NOT IN ('skip', 'none')
                         AND normalised_json->>'nameFrom' = 'company') AS name_from_company,
      count(*) FILTER (WHERE guest_action NOT IN ('skip', 'none')
                         AND normalised_json->>'nameFrom' = 'unknown') AS name_unknown,
      count(*) FILTER (WHERE guest_action = 'new' AND group_key = 'g' || row_number) AS rows_new_profile,
      count(*) FILTER (WHERE guest_action = 'new' AND group_key IS DISTINCT FROM 'g' || row_number) AS rows_same_guest,
      count(*) FILTER (WHERE guest_action IN ('existing', 'update', 'merge')) AS rows_existing,
      count(*) FILTER (WHERE guest_action = 'skip') AS rows_skipped,
      count(*) FILTER (WHERE guest_action = 'none') AS rows_no_guest,
      count(*) FILTER (WHERE guest_action = 'pending') AS rows_pending_guest,
      count(*) FILTER (WHERE group_key IS NOT NULL AND group_key <> 'g' || row_number
                         AND guest_action NOT IN ('skip', 'pending')) AS possible_duplicates,
      count(*) FILTER (WHERE reservation_action IN ('create', 'create_without_table')) AS importable,
      count(*) FILTER (WHERE reservation_action = 'create_without_table') AS without_table,
      count(*) FILTER (WHERE reservation_action IN ('create', 'create_without_table')
                         AND (plan_json->'reservation'->>'history')::boolean) AS history,
      count(*) FILTER (WHERE reservation_action = 'duplicate') AS duplicate,
      count(*) FILTER (WHERE reservation_action = 'skip') AS skipped,
      count(*) FILTER (WHERE guest_action = 'pending' OR reservation_action = 'pending') AS pending,
      count(*) FILTER (WHERE 'invalid' = ANY (causes)) AS invalid
    FROM import_record
    WHERE import_job_id = ${jobId} AND run = ${run}
  `.execute(trx);
  const causes = await sql<{ cause: string; count: string }>`
    SELECT cause, count(*) AS count
    FROM import_record, unnest(causes) AS cause
    WHERE import_job_id = ${jobId} AND run = ${run}
    GROUP BY cause
  `.execute(trx);
  const c = counts.rows[0]!;
  const n = (key: string) => Number(c[key] ?? 0);
  const order = [
    'identity_conflict',
    'identity_ambiguous',
    'ambiguous_time',
    'invalid',
    'duplicate',
    'occupancy_clash',
    'table_not_found',
    'service_time_conflict',
    'dietary_skipped',
    'consent_date_unreadable',
    'consent_other_contact',
    'consent_not_recorded',
    'consent_opted_out',
  ];
  return {
    ...fixed,
    records: n('records'),
    guests: {
      new: n('guests_new'),
      existing: n('guests_existing'),
      updated: n('guests_updated'),
      merged: n('guests_merged'),
      contactOnly: n('contact_only'),
      possibleDuplicates: n('possible_duplicates'),
      beyondRetention: n('beyond_retention'),
      withoutContact: n('without_contact'),
      nameFromCompany: n('name_from_company'),
      nameUnknown: n('name_unknown'),
    },
    // DR-194 (l): every row has exactly one guest outcome; together they are the records.
    rowOutcomes: {
      newProfile: n('rows_new_profile'),
      sameGuest: n('rows_same_guest'),
      existing: n('rows_existing'),
      contactOnly: n('contact_only'),
      pending: n('rows_pending_guest'),
      skipped: n('rows_skipped'),
      noGuest: n('rows_no_guest'),
    },
    reservations: {
      importable: n('importable'),
      withoutTable: n('without_table'),
      history: n('history'),
      duplicate: n('duplicate'),
      skipped: n('skipped'),
    },
    pending: n('pending'),
    invalid: n('invalid'),
    causes: causes.rows
      .map((row) => ({ cause: row.cause as ImportPreview['causes'][number]['cause'], count: Number(row.count) }))
      .sort((a, b) => order.indexOf(a.cause) - order.indexOf(b.cause)),
    ready: n('pending') === 0,
  };
}

interface TimeFacts {
  readings: Reading[];
  tableId: string | null;
  zoneId: string | null;
}

/**
 * The time of each reservation row in the location's zone (ADR 0016): a time
 * that does not exist makes the row invalid; one that occurs twice gives two
 * readings for a person to choose from. Also the table or zone the source
 * names and whether that table is free.
 */
async function readTimes(trx: Transaction<DB>, job: JobRow, rows: ParsedRow[], now: Date): Promise<TimeFacts[]> {
  const result: TimeFacts[] = rows.map(() => ({ readings: [], tableId: null, zoneId: null }));
  if (!rows.some((row) => row.hasReservation)) return result;
  const dates = rows
    .map((row) => row.values.date)
    .filter((d): d is string => d !== null)
    .sort();
  const [services, exceptions, settings, tables, zones, today] = await Promise.all([
    loadServices(trx, job.location_id, { includeArchived: true }),
    dates.length > 0
      ? loadExceptions(trx, job.location_id, {
          from: addDays(dates[0]!, -1),
          to: addDays(dates[dates.length - 1]!, 1),
          includeArchived: false,
        })
      : Promise.resolve([]),
    loadSettings(trx, job.location_id),
    trx
      .selectFrom('floor_table')
      .select(['id', 'label', 'zone_id', 'seats', 'min_party'])
      .where('location_id', '=', job.location_id)
      .where('archived_at', 'is', null)
      .execute(),
    trx
      .selectFrom('zone')
      .select(['id', 'name'])
      .where('location_id', '=', job.location_id)
      .where('archived_at', 'is', null)
      .execute(),
    currentBusinessDate(trx, job.location_id, job.timezone, now),
  ]);
  const week = services.map(toWeekService);
  const dated = exceptions.map(toDateException);
  const stay = toStaySettings(settings);
  const tableByName = new Map(tables.map((t) => [t.label.trim().toLowerCase(), t]));
  const zoneByName = new Map(zones.map((z) => [z.name.trim().toLowerCase(), z.id]));

  for (const [i, row] of rows.entries()) {
    const v = row.values;
    if (!row.hasReservation || blockingIssues(row.issues).length > 0 || !v.date || !v.time || v.partySize === null)
      continue;
    const resolution = resolveLocal(v.date, v.time, job.timezone);
    if (resolution.kind === 'nonexistent') {
      row.issues.push({ field: 'reservation.time', code: 'nonexistent_time' });
      continue;
    }
    const instants =
      resolution.kind === 'ok'
        ? [{ occurrence: null, instant: resolution.instant }]
        : resolution.options.map((o) => ({ occurrence: o.occurrence, instant: o.instant }));
    const service = serviceAt(v.date, v.time, week, dated);
    const businessDate = service?.businessDate ?? v.date;
    const history = businessDate < today;
    const usual = v.durationMin ?? stayFor(stay, v.partySize, v.date, v.time);
    // FEAT-040: the next booking at the table starts after the stay and the turn time.
    const minutes = v.maxDurationMin ? Math.min(usual, Math.max(15, v.maxDurationMin - settings.turnMinutes)) : usual;
    result[i]!.readings = instants.map(({ occurrence, instant }) => ({
      occurrence,
      at: instant.toISOString(),
      endsAt: new Date(instant.getTime() + minutes * 60_000).toISOString(),
      businessDate,
      history,
      serviceConflict: !history && service === null,
      clash: false,
    }));
    if (v.areaOrTable) {
      const key = v.areaOrTable.trim().toLowerCase();
      // Zenchef prints "119 A" for the table "119A".
      const table = tableByName.get(key) ?? tableByName.get(key.replace(/\s+/g, ''));
      if (table) {
        result[i]!.tableId = table.id;
        result[i]!.zoneId = table.zone_id;
      } else {
        result[i]!.zoneId = zoneByName.get(key) ?? null;
      }
    }
  }
  await markClashes(trx, job.location_id, rows, result, tables, settings.turnMinutes);
  return result;
}

/**
 * A future arrival on a named table clashes when the table does not fit the
 * party, is blocked, is occupied by an existing reservation, or is taken by
 * an earlier row of the same file (the table is held for the stay plus the
 * turn time).
 */
async function markClashes(
  trx: Transaction<DB>,
  locationId: string,
  rows: ParsedRow[],
  facts: TimeFacts[],
  tables: { id: string; seats: number; min_party: number }[],
  turnMinutes: number,
): Promise<void> {
  // A repeated external id is a duplicate: never imported, so it neither tests nor holds a table.
  const seen = new Set<string>();
  const duplicate = rows.map((row) => {
    const id = blockingIssues(row.issues).length === 0 ? row.values.externalId : null;
    if (!id) return false;
    if (seen.has(id)) return true;
    seen.add(id);
    return false;
  });
  const wanted = rows
    .map((row, i) => ({ row, fact: facts[i]!, i }))
    .filter(
      ({ row, fact, i }) =>
        !duplicate[i] &&
        fact.tableId !== null &&
        fact.readings.some((r) => !r.history) &&
        HOLDS_TABLE.has(row.values.status ?? 'confirmed'),
    );
  if (wanted.length === 0) return;
  const tableIds = [...new Set(wanted.map((w) => w.fact.tableId!))];
  const all = wanted.flatMap((w) => w.fact.readings);
  const from = all.reduce((min, r) => (r.at < min ? r.at : min), all[0]!.at);
  const until = new Date(
    new Date(all.reduce((max, r) => (r.endsAt > max ? r.endsAt : max), all[0]!.endsAt)).getTime() +
      turnMinutes * 60_000,
  ).toISOString();
  const taken = await sql<{ table_id: string; lower: Date; upper: Date }>`
    SELECT table_id, lower(occupied) AS lower, upper(occupied) AS upper
    FROM table_occupancy
    WHERE location_id = ${locationId}
      AND table_id = ANY (${tableIds}::uuid[])
      AND occupied && tstzrange(${from}::timestamptz, ${until}::timestamptz, '[)')
    UNION ALL
    SELECT table_id, starts_at, ends_at
    FROM table_block
    WHERE location_id = ${locationId}
      AND table_id = ANY (${tableIds}::uuid[])
      AND starts_at < ${until}::timestamptz AND ends_at > ${from}::timestamptz
  `.execute(trx);
  const busy = new Map<string, { from: number; until: number }[]>();
  for (const t of taken.rows) {
    const list = busy.get(t.table_id) ?? [];
    list.push({ from: new Date(t.lower).getTime(), until: new Date(t.upper).getTime() });
    busy.set(t.table_id, list);
  }
  const size = new Map(tables.map((t) => [t.id, t]));
  for (const { row, fact } of wanted) {
    const table = size.get(fact.tableId!)!;
    const party = row.values.partySize ?? 0;
    const fits = party >= table.min_party && party <= table.seats;
    const list = busy.get(fact.tableId!) ?? [];
    for (const reading of fact.readings) {
      if (reading.history) continue;
      const start = new Date(reading.at).getTime();
      const end = new Date(reading.endsAt).getTime() + turnMinutes * 60_000;
      reading.clash = !fits || list.some((b) => b.from < end && b.until > start);
      // A row with one reading holds the table for the rows after it.
      if (!reading.clash && fact.readings.length === 1 && blockingIssues(row.issues).length === 0) {
        list.push({ from: start, until: end });
        busy.set(fact.tableId!, list);
      }
    }
  }
}

/** Each group's match against the organisation's live profiles (block B08 rules). */
async function matchGroups(
  trx: Transaction<DB>,
  organisationId: string,
  rows: ParsedRow[],
  groups: (string | null)[],
  threshold: number,
): Promise<Map<string, GroupFacts>> {
  const keys = new Map<string, { email: string | null; phone: string | null }>();
  rows.forEach((row, i) => {
    const group = groups[i];
    if (!group) return;
    const k = keys.get(group) ?? { email: null, phone: null };
    k.email ??= row.values.email;
    k.phone ??= row.values.phone;
    keys.set(group, k);
  });
  const list = [...keys];
  const outcomes: MatchOutcome[] = await matchGuests(
    trx,
    organisationId,
    list.map(([, k]) => k),
    threshold,
  );
  const ids = new Set<string>();
  for (const outcome of outcomes) {
    if (outcome.kind === 'match') ids.add(outcome.guestId);
    if (outcome.kind === 'conflict' || outcome.kind === 'ambiguous') outcome.candidateIds.forEach((id) => ids.add(id));
  }
  const profiles = new Map<string, Omit<CandidateProfile, 'signals'>>();
  const keysOf = new Map<string, { email: string | null; phone: string | null }>();
  const idList = [...ids];
  for (let i = 0; i < idList.length; i += 1000) {
    const found = await trx
      .selectFrom('guest')
      .select([
        'id',
        'email',
        'email_key',
        'phone',
        'language',
        'notes',
        'tags',
        'salutation',
        'first_name',
        'last_name',
        'company_name',
        'country',
        'birth_month',
        'invoice_details',
      ])
      .where('organisation_id', '=', organisationId)
      .where('id', 'in', idList.slice(i, i + 1000))
      .execute();
    for (const g of found) {
      keysOf.set(g.id, { email: g.email_key, phone: g.phone });
      profiles.set(g.id, {
        guestId: g.id,
        hasEmail: g.email !== null,
        hasPhone: g.phone !== null,
        hasLanguage: g.language !== null,
        hasNotes: g.notes !== null && g.notes !== '',
        hasSalutation: g.salutation !== null,
        hasFirstName: g.first_name !== null,
        hasLastName: g.last_name !== null,
        hasCompanyName: g.company_name !== null,
        hasCountry: g.country !== null,
        hasBirthday: g.birth_month !== null,
        hasInvoiceDetails: g.invoice_details !== null,
        tags: g.tags,
      });
    }
  }
  // Which of the group's keys each profile shares — the signals, never the values.
  const candidate = (id: string, k: { email: string | null; phone: string | null }): CandidateProfile => {
    const own = keysOf.get(id);
    const signals: ('email' | 'phone')[] = [];
    if (k.email && own?.email === k.email) signals.push('email');
    if (k.phone && own?.phone === k.phone) signals.push('phone');
    return { ...profiles.get(id)!, signals };
  };
  const result = new Map<string, GroupFacts>();
  list.forEach(([group, k], i) => {
    const outcome = outcomes[i]!;
    if (outcome.kind === 'none') {
      result.set(group, { outcome: 'new', guestId: null, signals: [], candidates: [] });
    } else if (outcome.kind === 'match') {
      result.set(group, {
        outcome: 'match',
        guestId: outcome.guestId,
        signals: outcome.signals,
        candidates: [candidate(outcome.guestId, k)],
      });
    } else {
      result.set(group, {
        outcome: outcome.kind,
        guestId: null,
        signals: [],
        candidates: outcome.candidateIds.map((id) => candidate(id, k)),
      });
    }
  });
  return result;
}

interface PlannedRecord {
  row: ParsedRow;
  group: string | null;
  facts: RecordFacts;
  plan: RowPlan;
}

/** DR-189: the fill-rule view of live profiles of the organisation, by id. */
export async function loadFillProfiles(
  trx: Transaction<DB>,
  organisationId: string,
  ids: readonly string[],
): Promise<Map<string, FillProfile>> {
  const profiles = new Map<string, FillProfile>();
  const list = [...new Set(ids)];
  for (let i = 0; i < list.length; i += 1000) {
    const found = await trx
      .selectFrom('guest')
      .select([
        'id',
        'name',
        'email',
        'phone',
        'language',
        'notes',
        'tags',
        'salutation',
        'first_name',
        'last_name',
        'company_name',
        'country',
        'birth_month',
        'birth_day',
        'invoice_details',
        'last_activity_at',
        'blocked',
      ])
      .where('organisation_id', '=', organisationId)
      .where('id', 'in', list.slice(i, i + 1000))
      .execute();
    for (const g of found) profiles.set(g.id, fillProfileOf(g));
  }
  return profiles;
}

async function insertRecords(
  trx: Transaction<DB>,
  scope: { organisationId: string; locationId: string },
  jobId: string,
  run: number,
  records: PlannedRecord[],
  now: Date,
): Promise<Map<number, string>> {
  const ids = new Map<number, string>();
  for (let i = 0; i < records.length; i += INSERT_CHUNK) {
    const inserted = await trx
      .insertInto('import_record')
      .values(
        records.slice(i, i + INSERT_CHUNK).map(({ row, group, facts, plan }) => ({
          organisation_id: scope.organisationId,
          location_id: scope.locationId,
          import_job_id: jobId,
          run,
          row_number: row.rowNumber,
          normalised_json: JSON.stringify(row.values),
          facts_json: JSON.stringify(facts),
          group_key: group,
          issues: row.issues.map((issue) => issue.code),
          causes: plan.causes,
          guest_action: plan.guestAction,
          reservation_action: plan.reservationAction,
          plan_json: JSON.stringify({
            ...plan.plan,
            issues: row.issues,
            entities: { guest: row.hasGuest, reservation: row.hasReservation },
          }),
          created_at: now,
          updated_at: now,
        })),
      )
      .returning(['id', 'row_number'])
      .execute();
    for (const r of inserted) ids.set(r.row_number, r.id);
  }
  return ids;
}

async function insertCandidates(
  trx: Transaction<DB>,
  scope: { organisationId: string; locationId: string },
  jobId: string,
  run: number,
  records: PlannedRecord[],
  ids: Map<number, string>,
  now: Date,
): Promise<void> {
  const seen = new Set<string>();
  const values = [];
  for (const { row, group, facts } of records) {
    if (!group || seen.has(group) || !facts.group || facts.group.outcome === 'new') continue;
    seen.add(group);
    const g = facts.group;
    for (const candidate of g.candidates) {
      const auto = g.outcome === 'match';
      values.push({
        organisation_id: scope.organisationId,
        location_id: scope.locationId,
        import_job_id: jobId,
        run,
        group_key: group,
        import_record_id: ids.get(row.rowNumber)!,
        candidate_guest_id: candidate.guestId,
        signals: candidate.signals,
        score: auto ? (g.signals.includes('email') ? 1 : 0.95) : 0.5,
        level: auto ? 'high' : 'medium',
        decision: auto ? 'auto_merged' : 'pending',
        created_at: now,
      });
    }
  }
  for (let i = 0; i < values.length; i += INSERT_CHUNK) {
    await trx
      .insertInto('entity_resolution_candidate')
      .values(values.slice(i, i + INSERT_CHUNK))
      .execute();
  }
}

function statusConversions(rows: ParsedRow[]): ImportPreview['statusConversions'] {
  const counts = new Map<string, { from: string; to: (typeof RESERVATION_STATUSES)[number]; count: number }>();
  for (const row of rows) {
    if (!row.statusFrom || !row.values.status) continue;
    const key = `${row.statusFrom.toLowerCase()}\u0000${row.values.status}`;
    const entry = counts.get(key) ?? { from: row.statusFrom, to: row.values.status, count: 0 };
    entry.count += 1;
    counts.set(key, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count);
}

function unmappedValues(rows: ParsedRow[]): ImportPreview['unmappedValues'] {
  const counts = new Map<string, ImportPreview['unmappedValues'][number]>();
  for (const row of rows) {
    for (const u of row.unmapped) {
      const key = `${u.field}\u0000${u.value.toLowerCase()}`;
      const entry = counts.get(key) ?? { field: u.field, value: u.value, count: 0 };
      entry.count += 1;
      counts.set(key, entry);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, UNMAPPED_LIMIT);
}

/** DR-189: the values rows are imported without, counted per field and notice. */
/**
 * DR-189: the guest tag names of the rows that are imported with a guest
 * which the location has not defined as a guest tag (case ignored), sorted.
 */
export function newGuestTagsOf(rows: readonly ParsedRow[], defined: readonly string[]): string[] {
  const known = new Set(defined.map((name) => name.trim().toLowerCase()));
  const found = new Map<string, string>();
  for (const row of rows) {
    if (!row.hasGuest || blockingIssues(row.issues).length > 0) continue;
    for (const tag of row.values.tags) {
      const key = tag.trim().toLowerCase();
      if (key && !known.has(key) && !found.has(key)) found.set(key, tag.trim());
    }
  }
  return [...found.values()].sort((a, b) => a.localeCompare(b));
}

/** DR-189: the notices of a run counted per field and code (the dry run, and again after a decision). */
export function noticesOf(issueLists: readonly (readonly RowIssue[])[]): NonNullable<ImportPreview['notices']> {
  const counts = new Map<string, NonNullable<ImportPreview['notices']>[number]>();
  for (const issues of issueLists) {
    for (const issue of issues) {
      if (!issue.field || !NOTICE_ROW_ISSUES.includes(issue.code)) continue;
      const key = `${issue.field}\u0000${issue.code}`;
      const entry = counts.get(key) ?? { field: issue.field, code: issue.code, count: 0 };
      entry.count += 1;
      counts.set(key, entry);
    }
  }
  return [...counts.values()];
}

/**
 * DR-189: which second emails and phones of the file a live profile of the
 * organisation already has (the same predicate and keys as the matching), so
 * `useAlternatives` leaves them out.
 */
async function takenAlternatives(
  trx: Transaction<DB>,
  organisationId: string,
  rows: readonly ParsedRow[],
): Promise<{ emails: Set<string>; phones: Set<string> }> {
  const wanted = alternativesOf(rows);
  const emails = new Set<string>();
  const phones = new Set<string>();
  for (let i = 0; i < wanted.emails.length; i += INSERT_CHUNK) {
    const found = await liveGuests(trx, organisationId)
      .where('email_key', 'in', wanted.emails.slice(i, i + INSERT_CHUNK))
      .execute();
    for (const g of found) if (g.email_key) emails.add(g.email_key);
  }
  for (let i = 0; i < wanted.phones.length; i += INSERT_CHUNK) {
    const found = await liveGuests(trx, organisationId)
      .where('phone', 'in', wanted.phones.slice(i, i + INSERT_CHUNK))
      .execute();
    for (const g of found) if (g.phone) phones.add(g.phone);
  }
  return { emails, phones };
}

async function fail(deps: ImportDryRunDeps, scope: JobScope, job: JobRow): Promise<ImportDryRunOutcome> {
  const now = deps.now();
  await withTenantContext(deps.db, scope, async (trx) => {
    const updated = await trx
      .updateTable('import_job')
      .set({ status: 'failed', failure: 'file_missing', updated_at: now, version: job.version + 1 })
      .where('id', '=', job.id)
      .where('version', '=', job.version)
      .executeTakeFirst();
    if (Number(updated.numUpdatedRows) === 1) {
      await auditImport(trx, scope, job, 'import.dry_run_failed', { failure: 'file_missing' }, now);
    }
  });
  deps.logger.info('import dry run failed: the stored file is missing or unreadable', { importJobId: job.id });
  return 'failed';
}

/**
 * The guests a run's records point at (match, merge, candidates), sorted and in chunks of INSERT_CHUNK, as the
 * other guest lookups of the dry run read them.
 */
export function guestIdChunks(
  records: readonly { facts: RecordFacts; plan: RowPlan }[],
  size: number = INSERT_CHUNK,
): string[][] {
  const ids = [
    ...new Set(
      records.flatMap(({ facts, plan }) => [
        plan.plan.guest.guestId,
        plan.plan.guest.mergeGuestId,
        facts.group?.guestId ?? null,
        ...(facts.group?.candidates ?? []).map((c) => c.guestId),
      ]),
    ),
  ]
    .filter((id): id is string => typeof id === 'string')
    .sort();
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size));
  return chunks;
}

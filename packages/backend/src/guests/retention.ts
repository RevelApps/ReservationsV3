import { type ExpressionBuilder, sql, type Transaction } from 'kysely';
import type { DB } from '../database/db.generated.ts';
import type { Logger } from '@guestit/observability/node';
import { retentionCutoff } from '../audit/maintenance.ts';
import type { Database } from '../database/database.ts';
import { withTenantContext } from '../database/tenant-context.ts';

/**
 * Guest retention (block B08; decision B9; register DR-09 pending legal
 * review, DR-52). After the configured period identifying fields of a guest
 * are anonymised — name, email, phone, notes, tags, external id, and the
 * notes and tags of its location data, and the contact and note its
 * reservations carry (block B15) — while visit counts, consent events (no
 * personal data), the reservations themselves and the profile row stay for
 * statistics. The attachments of those reservations are deleted, not
 * anonymised (block B30; FEAT-005 P10): soft-deleted here, their files
 * removed by the attachment purge job (ATTACHMENT_PURGE, DR-91 d). Guest
 * messages (FEAT-017) are deleted too.
 *
 * Anonymisation is OFF unless RETENTION_GUEST_ANONYMISE=on: the job then only
 * reports, per organisation, how many guests are due (product owner
 * 2026-11-13, DR-52). It is switched on after the legal review, with the
 * product owner's written approval. The log carries counts only.
 */
export interface GuestRetentionConfig {
  /** RETENTION_GUEST_MONTHS, default 60 (decision B9). */
  months: number;
  /** RETENTION_GUEST_START: `last_activity` (default) or `created` (the start point follows DR-09). */
  start: 'last_activity' | 'created';
  /** RETENTION_GUEST_ANONYMISE=on; anything else is off. */
  anonymise: boolean;
}

export const DEFAULT_GUEST_RETENTION: GuestRetentionConfig = { months: 60, start: 'last_activity', anonymise: false };

export function guestRetentionFromEnv(env: Record<string, string | undefined>): GuestRetentionConfig {
  const rawMonths = env.RETENTION_GUEST_MONTHS;
  const months = rawMonths === undefined || rawMonths === '' ? DEFAULT_GUEST_RETENTION.months : Number(rawMonths);
  if (!Number.isInteger(months) || months < 1 || months > 240) {
    throw new Error('RETENTION_GUEST_MONTHS must be a whole number of months between 1 and 240');
  }
  const start = env.RETENTION_GUEST_START || DEFAULT_GUEST_RETENTION.start;
  if (start !== 'last_activity' && start !== 'created') {
    throw new Error('RETENTION_GUEST_START must be last_activity or created');
  }
  const switchValue = env.RETENTION_GUEST_ANONYMISE ?? 'off';
  if (switchValue !== 'on' && switchValue !== 'off' && switchValue !== '') {
    throw new Error('RETENTION_GUEST_ANONYMISE must be on or off');
  }
  return { months, start, anonymise: switchValue === 'on' };
}

export interface GuestRetentionLine {
  organisationId: string;
  cutoff: Date;
  guestsDue: number;
  anonymised: number;
}

export async function guestRetention(
  db: Database,
  config: GuestRetentionConfig,
  now: Date,
  logger: Logger,
): Promise<GuestRetentionLine[]> {
  const cutoff = retentionCutoff(now, config.months);
  const { rows } = await sql<{ organisation_id: string; rows_due: string }>`
    SELECT organisation_id, rows_due FROM app_guest_retention_due(${cutoff}, ${config.start})
    ORDER BY organisation_id`.execute(db);
  const report: GuestRetentionLine[] = [];
  for (const row of rows) {
    const line: GuestRetentionLine = {
      organisationId: row.organisation_id,
      cutoff,
      guestsDue: Number(row.rows_due),
      anonymised: 0,
    };
    if (config.anonymise)
      line.anonymised = await anonymiseOrganisation(db, row.organisation_id, cutoff, config.start, now);
    logger.info('guest retention', {
      operation: 'retention.guests',
      outcome: config.anonymise ? 'anonymised' : 'reported',
      organisationId: line.organisationId,
      cutoff: cutoff.toISOString(),
      guestsDue: line.guestsDue,
      anonymised: line.anonymised,
      anonymisation: config.anonymise ? 'on' : 'off',
    });
    report.push(line);
  }
  return report;
}

/**
 * One organisation, inside its tenant context; running it again finds nothing more to do. Exported so a test can
 * run the job's path for its own organisation only.
 */
export async function anonymiseOrganisation(
  db: Database,
  organisationId: string,
  cutoff: Date,
  start: GuestRetentionConfig['start'],
  now: Date,
): Promise<number> {
  return withTenantContext(db, { organisationId }, async (trx) => {
    const done = await trx
      .updateTable('guest')
      .set(erasedGuest(now))
      .where('organisation_id', '=', organisationId)
      .where('anonymised_at', 'is', null)
      .where(start === 'created' ? 'created_at' : 'last_activity_at', '<', cutoff)
      .returning('id')
      .execute();
    const ids = done.map((guest) => guest.id);
    await eraseGuestTraces(trx, organisationId, ids, now);
    return ids.length;
  });
}

/** The profile fields an anonymisation clears (decision B9); shared by retention and staff "Delete" (FEAT-024 P6). */
function erasedGuest(now: Date) {
  return (eb: ExpressionBuilder<DB, 'guest'>) => ({
    name: null,
    // FEAT-023: the name parts are personal data too.
    salutation: null,
    first_name: null,
    last_name: null,
    company_name: null,
    // DR-194: so is the imported customer-since date.
    customer_since: null,
    // DR-189 (part 2): so are the country and the birthday.
    country: null,
    birth_month: null,
    birth_day: null,
    email: null,
    phone: null,
    notes: null,
    tags: [],
    // Saved invoice details are personal data too (block B31; FEAT-006 P7).
    invoice_details: null,
    external_system: null,
    external_id: null,
    anonymised_at: now,
    version: eb('version', '+', 1),
  });
}

/**
 * Everything personal around anonymised guests: location notes and tags, the
 * contact on their bookings, invoice details, text messages, attachments and
 * agreement texts. Shared by retention and staff "Delete" (FEAT-024 P6).
 */
export async function eraseGuestTraces(
  trx: Transaction<DB>,
  organisationId: string,
  ids: string[],
  now: Date,
): Promise<void> {
  if (ids.length === 0) return;
  // DR-194: allergies are health data: erased, never kept anonymised — those of the whole merge family too
  // (Codex review, point 3), as the guest detail reads the family's allergies.
  await sql`
    WITH RECURSIVE family(id) AS (
      SELECT g.id FROM guest g WHERE g.organisation_id = ${organisationId} AND g.id = ANY (${ids}::uuid[])
      UNION
      SELECT g.id FROM guest g JOIN family f ON g.merged_into_id = f.id WHERE g.organisation_id = ${organisationId}
    )
    DELETE FROM guest_allergy WHERE organisation_id = ${organisationId} AND guest_id IN (SELECT id FROM family)`.execute(
    trx,
  );
  // DR-194 (j), Codex review of 221fb1e3, point 3: a yes keeps no key of the person's contact; a no keeps its
  // key, the suppression of that address or number (legitimate interest: never mail it again). Codex review of
  // 9ce42f96, point 6: through the database function only (the application may not update consent_event); the
  // organisation is the tenant context's.
  await sql`SELECT app_clear_consent_grant_keys(${ids}::uuid[])`.execute(trx);
  // Codex review of 14851207, point 4: the key of the address or number a campaign message went to is
  // personal data as well; the links of the guest and its merge family keep none (they still work).
  await sql`
    WITH RECURSIVE family(id) AS (
      SELECT g.id FROM guest g WHERE g.organisation_id = ${organisationId} AND g.id = ANY (${ids}::uuid[])
      UNION
      SELECT g.id FROM guest g JOIN family f ON g.merged_into_id = f.id WHERE g.organisation_id = ${organisationId}
    )
    UPDATE marketing_unsubscribe_token t SET contact_key = NULL
      FROM marketing_recipient m
     WHERE t.organisation_id = ${organisationId} AND m.organisation_id = ${organisationId}
       AND m.id = t.recipient_id AND m.guest_id IN (SELECT id FROM family) AND t.contact_key IS NOT NULL`.execute(trx);
  await eraseImportTraces(trx, organisationId, ids, now);
  await trx
    .updateTable('guest_location_data')
    .set((eb) => ({
      notes: null,
      tags: [],
      // DR-194: the imported history of the source system goes too.
      imported_bookings: null,
      imported_no_show: null,
      imported_source: null,
      version: eb('version', '+', 1),
    }))
    .where('organisation_id', '=', organisationId)
    .where('guest_id', 'in', ids)
    .execute();
  // The contact a booking carried is the guest's personal data too (block B15).
  await trx
    .updateTable('reservation')
    .set((eb) => ({
      guest_name: null,
      guest_salutation: null,
      guest_first_name: null,
      guest_last_name: null,
      guest_company_name: null,
      guest_email: null,
      guest_phone: null,
      note: null,
      version: eb('version', '+', 1),
    }))
    .where('organisation_id', '=', organisationId)
    .where('guest_id', 'in', ids)
    .execute();
  // FEAT-024 P5 part 3: the free text of agreements on those bookings is cleared like the note.
  await trx
    .updateTable('reservation_agreement')
    .set((eb) => ({
      text: null,
      conditions: null,
      product_name: null,
      redacted_at: now,
      version: eb('version', '+', 1),
    }))
    .where('organisation_id', '=', organisationId)
    .where('redacted_at', 'is', null)
    .where('reservation_id', 'in', (eb) =>
      eb
        .selectFrom('reservation')
        .select('id')
        .where('organisation_id', '=', organisationId)
        .where('guest_id', 'in', ids),
    )
    .execute();
  // FEAT-024 P10 (DR-161 af): a review's text and the reply are cleared; the score stays for the figures.
  await trx
    .updateTable('guest_review')
    .set((eb) => ({ body: null, reply: null, redacted_at: now, updated_at: now, version: eb('version', '+', 1) }))
    .where('organisation_id', '=', organisationId)
    .where('redacted_at', 'is', null)
    .where('reservation_id', 'in', (eb) =>
      eb
        .selectFrom('reservation')
        .select('id')
        .where('organisation_id', '=', organisationId)
        .where('guest_id', 'in', ids),
    )
    .execute();
  // Invoice details on those bookings are deleted with the anonymisation (block B31; FEAT-006 P7).
  await trx
    .deleteFrom('reservation_invoice_details')
    .where('organisation_id', '=', organisationId)
    .where('reservation_id', 'in', (eb) =>
      eb
        .selectFrom('reservation')
        .select('id')
        .where('organisation_id', '=', organisationId)
        .where('guest_id', 'in', ids),
    )
    .execute();
  // The guest's text messages and the staff replies are deleted, never kept anonymised (FEAT-017; DR-155 f).
  await trx
    .deleteFrom('guest_message')
    .where('organisation_id', '=', organisationId)
    .where('guest_id', 'in', ids)
    .execute();
  // Screenshots and documents on those bookings are deleted, never kept anonymised (FEAT-005 P10).
  await trx
    .updateTable('reservation_attachment')
    .set({ deleted_at: now })
    .where('organisation_id', '=', organisationId)
    .where('deleted_at', 'is', null)
    .where('reservation_id', 'in', (eb) =>
      eb
        .selectFrom('reservation')
        .select('id')
        .where('organisation_id', '=', organisationId)
        .where('guest_id', 'in', ids),
    )
    .execute();
}

/**
 * FEAT-024 P6 (register DR-161 e; decision B9): staff "Delete" of one guest —
 * the profile is anonymised exactly as retention does, never deleted, in the
 * caller's transaction. False when the guest is not live (merged, anonymised).
 */
export async function anonymiseGuest(
  trx: Transaction<DB>,
  organisationId: string,
  guestId: string,
  now: Date,
): Promise<boolean> {
  const done = await trx
    .updateTable('guest')
    .set(erasedGuest(now))
    .where('organisation_id', '=', organisationId)
    .where('id', '=', guestId)
    .where('anonymised_at', 'is', null)
    .where('merged_into_id', 'is', null)
    .returning('id')
    .execute();
  if (done.length === 0) return false;
  await eraseGuestTraces(trx, organisationId, [guestId], now);
  return true;
}

/**
 * DR-194 (k): the import part of eraseGuestTraces, the one routine of erasure. Shared by anonymisation and by the
 * dry run's persist when it finds a matched guest anonymised meanwhile (Codex delta on ba10e467): the batch-wide
 * marker, the redaction of the rows, the preview's value lists, the column samples and the value mappings.
 */
export async function eraseImportTraces(
  trx: Transaction<DB>,
  organisationId: string,
  ids: string[],
  now: Date,
): Promise<void> {
  if (ids.length === 0) return;
  // DR-194, final Codex review of 190009de, point 2: the import rows of the guest and its merge family keep no
  // personal data either (allergies, diet, name, contact): the rows the commit wrote for them, the rows whose plan
  // points at them (a match or a merge), the groups that have them as a candidate (the row's email or phone is
  // theirs), the other rows of those groups in that run (a skipped or failed one has no guest), and the same
  // source rows in every other dry run of that job. The normalised values go; the plan (ids, actions, issue
  // codes: no values), the results and the job's figures stay. A row not yet carried out is refused by the commit
  // (`guest_anonymised`). Both callers run at the organisation's level, so every location's rows are reached.
  // DR-194 (k), the central rule (Codex delta on 7fce66e0): the jobs concerned and every file of their batch are
  // locked FOR UPDATE in id order before anything is redacted (as lockDependencies and lockBatch lock), so a
  // worker that persists after this sees the marker and writes nothing.
  const touched = await sql<{ id: string }>`
    WITH RECURSIVE family(id) AS (
      SELECT g.id FROM guest g WHERE g.organisation_id = ${organisationId} AND g.id = ANY (${ids}::uuid[])
      UNION
      SELECT g.id FROM guest g JOIN family f ON g.merged_into_id = f.id WHERE g.organisation_id = ${organisationId}
    ), jobs AS (
      SELECT j.id FROM import_job j WHERE j.organisation_id = ${organisationId}
    ), direct AS (
      SELECT r.import_job_id, r.run, r.row_number, r.group_key FROM import_record r
       WHERE r.import_job_id IN (SELECT id FROM jobs)
         AND (r.guest_id IN (SELECT id FROM family)
              OR r.plan_json -> 'guest' ->> 'guestId' IN (SELECT id::text FROM family)
              OR r.plan_json -> 'guest' ->> 'mergeGuestId' IN (SELECT id::text FROM family))
      UNION
      -- A group with the guest among its candidates (an email or phone of the row is the guest's).
      SELECT c.import_job_id, c.run, NULL, c.group_key FROM entity_resolution_candidate c
       WHERE c.organisation_id = ${organisationId} AND c.candidate_guest_id IN (SELECT id FROM family)
    ), linked AS (
      SELECT import_job_id, row_number FROM direct WHERE row_number IS NOT NULL
      UNION
      SELECT r.import_job_id, r.row_number FROM import_record r
        JOIN direct d ON d.import_job_id = r.import_job_id AND d.run = r.run AND d.group_key = r.group_key
       WHERE r.organisation_id = ${organisationId}
    )
    SELECT j.id FROM import_job j
     WHERE j.organisation_id = ${organisationId}
       AND (j.id IN (SELECT import_job_id FROM linked)
            OR j.batch_id IN (SELECT b.batch_id FROM import_job b
                               WHERE b.id IN (SELECT import_job_id FROM linked) AND b.batch_id IS NOT NULL))
     ORDER BY j.id
       FOR UPDATE OF j`.execute(trx);
  const redacted = await sql<{ import_job_id: string }>`
    WITH RECURSIVE family(id) AS (
      SELECT g.id FROM guest g WHERE g.organisation_id = ${organisationId} AND g.id = ANY (${ids}::uuid[])
      UNION
      SELECT g.id FROM guest g JOIN family f ON g.merged_into_id = f.id WHERE g.organisation_id = ${organisationId}
    ), jobs AS (
      SELECT j.id FROM import_job j WHERE j.organisation_id = ${organisationId}
    ), direct AS (
      SELECT r.import_job_id, r.run, r.row_number, r.group_key FROM import_record r
       WHERE r.import_job_id IN (SELECT id FROM jobs)
         AND (r.guest_id IN (SELECT id FROM family)
              OR r.plan_json -> 'guest' ->> 'guestId' IN (SELECT id::text FROM family)
              OR r.plan_json -> 'guest' ->> 'mergeGuestId' IN (SELECT id::text FROM family))
      UNION
      -- A group with the guest among its candidates (an email or phone of the row is the guest's).
      SELECT c.import_job_id, c.run, NULL, c.group_key FROM entity_resolution_candidate c
       WHERE c.organisation_id = ${organisationId} AND c.candidate_guest_id IN (SELECT id FROM family)
    ), linked AS (
      SELECT import_job_id, row_number FROM direct WHERE row_number IS NOT NULL
      UNION
      SELECT r.import_job_id, r.row_number FROM import_record r
        JOIN direct d ON d.import_job_id = r.import_job_id AND d.run = r.run AND d.group_key = r.group_key
       WHERE r.organisation_id = ${organisationId}
    )
    UPDATE import_record x
       SET normalised_json = '{}'::jsonb, updated_at = ${now}, version = x.version + 1
      FROM linked l
     WHERE x.organisation_id = ${organisationId} AND x.import_job_id = l.import_job_id
       AND x.row_number = l.row_number AND x.normalised_json <> '{}'::jsonb
    RETURNING x.import_job_id`.execute(trx);
  // The analysis of those jobs keeps a few sample values per column (the mapping screen's examples): they may be
  // this guest's, so they go too (import_source.schema_json). The column names, types and ratios stay.
  void redacted;
  const jobs = touched.rows.map((r) => r.id);
  if (jobs.length > 0) {
    // Codex delta on cf2ee44a, points 1 and 2: the job is marked erased (no analysis, dry run, decision, commit or
    // resume reads its source again), and its preview keeps only numbers and codes: the source's unmapped and
    // status values and the names of new tags go.
    await sql`
      UPDATE import_job j
         SET erased_at = COALESCE(j.erased_at, ${now}),
             counts_json = CASE WHEN jsonb_typeof(j.counts_json) = 'object'
               THEN j.counts_json || '{"unmappedValues": [], "statusConversions": [], "newGuestTags": []}'::jsonb
               ELSE j.counts_json END
       WHERE j.organisation_id = ${organisationId} AND j.id = ANY (${jobs}::uuid[])`.execute(trx);
    // The value mappings of those jobs keep their columns and targets, not the source values (through the
    // database function: import_mapping is append-only for the application).
    await sql`SELECT app_redact_import_value_mappings(${jobs}::uuid[])`.execute(trx);
    await sql`
      UPDATE import_source j
         SET schema_json = jsonb_set(j.schema_json, '{columns}', (
               SELECT jsonb_agg(c || '{"samples": []}'::jsonb ORDER BY i)
                 FROM jsonb_array_elements(j.schema_json -> 'columns') WITH ORDINALITY AS t(c, i)))
       WHERE j.organisation_id = ${organisationId} AND j.import_job_id = ANY (${jobs}::uuid[])
         AND jsonb_typeof(j.schema_json -> 'columns') = 'array' AND jsonb_array_length(j.schema_json -> 'columns') > 0`.execute(
      trx,
    );
  }
}

/**
 * DR-194 (k), Codex delta on ba10e467, point 3: of the given guests, those whose merge family (the guest and the
 * profiles merged into it, as eraseGuestTraces reads the family) holds an anonymised profile. The family is read
 * FOR SHARE in id order: anonymisation updates the guest row, so the two serialise.
 */
export async function anonymisedFamilies(
  trx: Transaction<DB>,
  organisationId: string,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { rows } = await sql<{ root: string; id: string }>`
    WITH RECURSIVE family(root, id) AS (
      SELECT g.id, g.id FROM guest g WHERE g.organisation_id = ${organisationId} AND g.id = ANY (${[...ids]}::uuid[])
      UNION
      SELECT f.root, g.id FROM guest g JOIN family f ON g.merged_into_id = f.id WHERE g.organisation_id = ${organisationId}
    )
    SELECT root, id FROM family`.execute(trx);
  const members = [...new Set(rows.map((r) => r.id))].sort();
  const locked = await trx
    .selectFrom('guest')
    .select(['id', 'anonymised_at'])
    .where('id', 'in', members)
    .orderBy('id')
    .forShare()
    .execute();
  const anonymised = new Set(locked.filter((g) => g.anonymised_at !== null).map((g) => g.id));
  return new Set(rows.filter((r) => anonymised.has(r.id)).map((r) => r.root));
}

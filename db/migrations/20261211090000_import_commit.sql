-- migrate:up
-- Block B25 — import: transactional write, rollback and reconciliation
-- (AIMIG-010..013, IMPORT-006..009; ADR 0006; register DR-103).
--
-- * import_job: the commit and rollback statuses, the run that is committed,
--   where an interrupted commit or rollback continues (resume_cursor), the
--   confirmation of a file imported before, and the reconciliation.
-- * import_record: the guest and reservation each row touched, and the
--   outcome of its rollback.
-- * provenance: one row per domain object an import created, updated or
--   merged, with what ADR 0006 needs for a version-safe rollback — the
--   values before and after and the version the import left behind.
-- * reservation.source gains 'import'.
-- * An archived guest (DR-103 d) leaves the live email and external-id keys,
--   so a later import can create the guest again.

ALTER TABLE import_job
  DROP CONSTRAINT import_job_status_check,
  ADD CONSTRAINT import_job_status_check CHECK (status IN (
    'uploaded', 'analyzing', 'analyzed', 'mapped', 'validating', 'validated',
    'committing', 'committed', 'interrupted', 'rolling_back', 'rolled_back', 'rollback_incomplete',
    'dry_run', 'importing', 'completed', 'failed')),
  -- The dry run whose plans the commit carries out (import_record.run).
  ADD COLUMN commit_run integer,
  -- The last row number a commit or rollback batch finished (resume continues after it).
  ADD COLUMN resume_cursor integer NOT NULL DEFAULT 0,
  ADD COLUMN duplicate_confirmed_by uuid,
  ADD COLUMN committed_by uuid,
  ADD COLUMN commit_started_at timestamptz,
  ADD COLUMN commit_finished_at timestamptz,
  ADD COLUMN reconciliation_json jsonb,
  ADD COLUMN rolled_back_by uuid,
  ADD COLUMN rollback_reason text,
  ADD COLUMN rollback_started_at timestamptz,
  ADD COLUMN rollback_finished_at timestamptz,
  -- Why a commit or rollback stopped (interrupted, rollback_incomplete): a code, never data.
  ADD COLUMN stop_reason text,
  ADD CONSTRAINT import_job_committed_by_fkey FOREIGN KEY (committed_by) REFERENCES user_ (id) ON DELETE SET NULL,
  ADD CONSTRAINT import_job_duplicate_confirmed_by_fkey FOREIGN KEY (duplicate_confirmed_by) REFERENCES user_ (id) ON DELETE SET NULL,
  ADD CONSTRAINT import_job_rolled_back_by_fkey FOREIGN KEY (rolled_back_by) REFERENCES user_ (id) ON DELETE SET NULL,
  ADD CONSTRAINT import_job_commit_run_check CHECK (
    (commit_run IS NULL) = (status NOT IN ('committing', 'committed', 'interrupted', 'rolling_back', 'rolled_back', 'rollback_incomplete'))),
  ADD CONSTRAINT import_job_resume_cursor_check CHECK (resume_cursor >= 0),
  ADD CONSTRAINT import_job_rollback_reason_check CHECK (
    rollback_reason IS NULL OR char_length(rollback_reason) BETWEEN 1 AND 500),
  ADD CONSTRAINT import_job_rollback_check CHECK (
    (rollback_started_at IS NULL) = (rollback_reason IS NULL)),
  ADD CONSTRAINT import_job_stop_reason_check CHECK (stop_reason IS NULL OR stop_reason ~ '^[a-z_]{1,60}$');
COMMENT ON COLUMN import_job.resume_cursor IS 'Block B25: the last row number a commit (ascending) or rollback (descending) batch finished; 0 before the first.';
COMMENT ON COLUMN import_job.reconciliation_json IS 'Block B25: source totals against what was written, with the differences (IMPORT-008).';

ALTER TABLE import_record
  ADD COLUMN guest_id uuid,
  ADD COLUMN reservation_id uuid,
  -- Why a row was skipped or failed at commit: a code, never data.
  ADD COLUMN result_code text,
  ADD COLUMN rollback_result text,
  ADD COLUMN rollback_code text,
  ADD CONSTRAINT import_record_guest_fkey FOREIGN KEY (guest_id) REFERENCES guest (id) ON DELETE RESTRICT,
  ADD CONSTRAINT import_record_result_code_check CHECK (result_code IS NULL OR result_code ~ '^[a-z_]{1,60}$'),
  ADD CONSTRAINT import_record_rollback_result_check CHECK (
    rollback_result IS NULL OR rollback_result IN ('reverted', 'skipped', 'unchanged', 'error')),
  ADD CONSTRAINT import_record_rollback_code_check CHECK (rollback_code IS NULL OR rollback_code ~ '^[a-z_]{1,60}$');
COMMENT ON COLUMN import_record.guest_id IS 'Block B25: the guest profile the commit linked, created, updated or merged into.';
COMMENT ON COLUMN import_record.reservation_id IS 'Block B25: the reservation the commit created.';

CREATE TABLE provenance (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  import_job_id uuid NOT NULL,
  import_record_id uuid NOT NULL,
  source_row integer NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  -- created | updated (empty fields filled) | merged (guest_merge id in merge_id)
  action text NOT NULL,
  external_system text,
  external_id text,
  -- The mapping version the commit used.
  mapping_version integer NOT NULL,
  -- ADR 0006: the fields before and after (updated: only the filled fields; created: none before).
  before_json jsonb,
  after_json jsonb,
  -- The entity's version when the import left it; rollback reverts only while it still matches.
  version_after integer NOT NULL,
  merge_id uuid,
  rolled_back_at timestamptz,
  rollback_result text,
  rollback_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT provenance_pkey PRIMARY KEY (id),
  CONSTRAINT provenance_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT provenance_job_fkey FOREIGN KEY (location_id, import_job_id)
    REFERENCES import_job (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT provenance_record_fkey FOREIGN KEY (location_id, import_record_id)
    REFERENCES import_record (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT provenance_entity_type_check CHECK (entity_type IN ('guest', 'reservation')),
  CONSTRAINT provenance_action_check CHECK (action IN ('created', 'updated', 'merged')),
  CONSTRAINT provenance_merge_check CHECK ((action = 'merged') = (merge_id IS NOT NULL)),
  CONSTRAINT provenance_rollback_result_check CHECK (
    rollback_result IS NULL OR rollback_result IN ('reverted', 'skipped', 'unchanged', 'error')),
  CONSTRAINT provenance_rollback_check CHECK ((rolled_back_at IS NULL) = (rollback_result IS NULL)),
  CONSTRAINT provenance_rollback_code_check CHECK (rollback_code IS NULL OR rollback_code ~ '^[a-z_]{1,60}$'),
  CONSTRAINT provenance_source_row_check CHECK (source_row >= 1),
  CONSTRAINT provenance_version_check CHECK (version_after >= 1)
);
COMMENT ON TABLE provenance IS 'One row per domain object an import created, updated or merged (block B25; ADR 0006; DATA-MODEL.md Provenance). Scope: organisation_id + location_id.';
-- One created reservation per external reservation number per location, while not rolled back.
CREATE INDEX provenance_external_idx ON provenance (organisation_id, location_id, entity_type, external_id)
  WHERE external_id IS NOT NULL AND rolled_back_at IS NULL;
CREATE INDEX provenance_job_idx ON provenance (import_job_id, source_row);
CREATE INDEX provenance_entity_idx ON provenance (entity_type, entity_id);
ALTER TABLE provenance ENABLE ROW LEVEL SECURITY;
CREATE POLICY provenance_tenant_isolation ON provenance
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON provenance FROM guestit_app;

ALTER TABLE reservation
  DROP CONSTRAINT reservation_source_check,
  ADD CONSTRAINT reservation_source_check CHECK (
    source IN ('widget', 'google', 'thefork', 'phone', 'walkin', 'manual', 'import'));

-- An archived guest (DR-103 d) no longer holds the live keys.
DROP INDEX guest_live_email_key;
CREATE UNIQUE INDEX guest_live_email_key ON guest (organisation_id, email_key)
  WHERE email_key IS NOT NULL AND merged_into_id IS NULL AND archived_at IS NULL;
DROP INDEX guest_live_external_key;
CREATE UNIQUE INDEX guest_live_external_key ON guest (organisation_id, external_system, external_id)
  WHERE external_id IS NOT NULL AND merged_into_id IS NULL AND archived_at IS NULL;
COMMENT ON COLUMN guest.archived_at IS 'Block B25 (DR-103 d): archived by an import rollback — hidden from search, lists and matching; readable from its own reservations.';

-- migrate:down
-- Reversible while no archived guest shares a live email or external id with another profile
-- (the old indexes are rebuilt and refuse such pairs); 'import' reservations block the old source check.
DROP INDEX guest_live_external_key;
CREATE UNIQUE INDEX guest_live_external_key ON guest (organisation_id, external_system, external_id)
  WHERE external_id IS NOT NULL AND merged_into_id IS NULL;
DROP INDEX guest_live_email_key;
CREATE UNIQUE INDEX guest_live_email_key ON guest (organisation_id, email_key)
  WHERE email_key IS NOT NULL AND merged_into_id IS NULL;
ALTER TABLE reservation
  DROP CONSTRAINT reservation_source_check,
  ADD CONSTRAINT reservation_source_check CHECK (
    source IN ('widget', 'google', 'thefork', 'phone', 'walkin', 'manual'));
DROP TABLE IF EXISTS provenance;
ALTER TABLE import_record
  DROP CONSTRAINT import_record_rollback_code_check,
  DROP CONSTRAINT import_record_rollback_result_check,
  DROP CONSTRAINT import_record_result_code_check,
  DROP CONSTRAINT import_record_guest_fkey,
  DROP COLUMN rollback_code,
  DROP COLUMN rollback_result,
  DROP COLUMN result_code,
  DROP COLUMN reservation_id,
  DROP COLUMN guest_id;
-- A committed job goes back to its preview (its written rows stay; only their provenance is gone).
UPDATE import_job SET status = 'validated', commit_run = NULL
  WHERE status IN ('committing', 'committed', 'interrupted', 'rolling_back', 'rolled_back', 'rollback_incomplete');
ALTER TABLE import_job
  DROP CONSTRAINT import_job_stop_reason_check,
  DROP CONSTRAINT import_job_rollback_check,
  DROP CONSTRAINT import_job_rollback_reason_check,
  DROP CONSTRAINT import_job_resume_cursor_check,
  DROP CONSTRAINT import_job_commit_run_check,
  DROP CONSTRAINT import_job_rolled_back_by_fkey,
  DROP CONSTRAINT import_job_duplicate_confirmed_by_fkey,
  DROP CONSTRAINT import_job_committed_by_fkey,
  DROP COLUMN stop_reason,
  DROP COLUMN rollback_finished_at,
  DROP COLUMN rollback_started_at,
  DROP COLUMN rollback_reason,
  DROP COLUMN rolled_back_by,
  DROP COLUMN reconciliation_json,
  DROP COLUMN commit_finished_at,
  DROP COLUMN commit_started_at,
  DROP COLUMN committed_by,
  DROP COLUMN duplicate_confirmed_by,
  DROP COLUMN resume_cursor,
  DROP COLUMN commit_run,
  DROP CONSTRAINT import_job_status_check,
  ADD CONSTRAINT import_job_status_check CHECK (status IN (
    'uploaded', 'analyzing', 'analyzed', 'mapped', 'validating',
    'validated', 'dry_run', 'importing', 'completed', 'failed', 'rolled_back'));

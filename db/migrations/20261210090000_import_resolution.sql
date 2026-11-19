-- migrate:up
-- Block B24 — import: identity resolution, validation and the dry run
-- (AIMIG-005..009, IMPORT-003..005; decision B12; AI-MIGRATION-ARCHITECTURE
-- § 6–8; registers DR-24, DR-102).
--
--   import_job                   — gains the dry run's state: its number, when
--                                  it ran, the occupancy choice, the figures,
--                                  and the explicit permission for dietary
--                                  data (who, when, which lawful basis).
--   import_record                — one row per source row per dry run: the
--                                  normalised values, the facts found, the
--                                  causes, and the plan the commit (block B25)
--                                  will carry out.
--   entity_resolution_candidate  — the existing guest profiles a row's group
--                                  points at, with the signals and the
--                                  decision (automatic link, a person's
--                                  choice, rejected or pending).
--   permission import.dietary    — Organisation Admin only (DR-102 b).
--
-- The dry run writes only these tables — never a guest or a reservation. A
-- new dry run gets the next number; earlier runs stay (nothing is deleted).
-- Backward compatibility: new nullable columns and new tables; the previous
-- application version ignores them. The status check is widened (adds
-- 'validating'). Locking: a brief ACCESS EXCLUSIVE on import_job for the
-- constraint swap (a small table). Reversible: down drops the new tables and
-- columns; jobs left in 'validating' or 'validated' return to 'mapped' first
-- so the old check holds (their dry runs are dropped with the tables).

INSERT INTO permission (key, description) VALUES
  ('import.dietary', 'Allow an import to bring in allergy and dietary data, with a lawful basis');

INSERT INTO role_permission (role_id, permission_key, with_reason)
SELECT r.id, 'import.dietary', false
FROM role r
WHERE r.key = 'organisation_admin' AND r.organisation_id IS NULL;

ALTER TABLE import_job
  DROP CONSTRAINT import_job_status_check,
  ADD CONSTRAINT import_job_status_check CHECK (status IN (
    'uploaded', 'analyzing', 'analyzed', 'mapped', 'validating',
    'validated', 'dry_run', 'importing', 'completed', 'failed', 'rolled_back')),
  -- The latest dry run's number (import_record.run); 0 before the first.
  ADD COLUMN dry_run integer NOT NULL DEFAULT 0,
  ADD COLUMN dry_run_at timestamptz,
  ADD COLUMN occupancy_choice text,
  -- The latest dry run's figures (packages/contracts ImportPreview).
  ADD COLUMN counts_json jsonb,
  ADD COLUMN dietary_lawful_basis text,
  ADD COLUMN dietary_note text,
  ADD COLUMN dietary_granted_by uuid,
  ADD COLUMN dietary_granted_at timestamptz,
  ADD CONSTRAINT import_job_dry_run_check CHECK (dry_run >= 0),
  ADD CONSTRAINT import_job_occupancy_choice_check CHECK (occupancy_choice IS NULL OR occupancy_choice IN ('without_table', 'skip')),
  ADD CONSTRAINT import_job_dietary_granted_by_fkey FOREIGN KEY (dietary_granted_by) REFERENCES user_ (id) ON DELETE SET NULL,
  ADD CONSTRAINT import_job_dietary_check CHECK (
    (dietary_lawful_basis IS NULL AND dietary_note IS NULL AND dietary_granted_at IS NULL)
    OR (dietary_lawful_basis IN ('consent', 'other') AND dietary_granted_at IS NOT NULL
        AND (dietary_lawful_basis <> 'other' OR dietary_note IS NOT NULL))),
  ADD CONSTRAINT import_job_dietary_note_check CHECK (dietary_note IS NULL OR length(dietary_note) BETWEEN 1 AND 500);

CREATE TABLE import_record (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  import_job_id uuid NOT NULL,
  run integer NOT NULL,
  row_number integer NOT NULL,
  -- The mapped values after normalisation (personal data of the restaurant's guests).
  normalised_json jsonb NOT NULL,
  -- What the dry run found: the match, both readings of an ambiguous time, the table, a clash.
  facts_json jsonb NOT NULL,
  -- Rows of one guest within the file share the group.
  group_key text,
  issues text[] NOT NULL DEFAULT '{}',
  causes text[] NOT NULL DEFAULT '{}',
  -- A person's choice for an ambiguous local time (ADR 0016).
  occurrence text,
  guest_action text NOT NULL,
  reservation_action text NOT NULL,
  -- What the commit will do (block B25 carries out exactly this).
  plan_json jsonb NOT NULL,
  -- Filled by the commit (block B25).
  result text,
  entity_type text,
  entity_id uuid,
  version integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT import_record_pkey PRIMARY KEY (id),
  CONSTRAINT import_record_row_key UNIQUE (import_job_id, run, row_number),
  CONSTRAINT import_record_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT import_record_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT import_record_job_fkey FOREIGN KEY (location_id, import_job_id)
    REFERENCES import_job (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT import_record_run_check CHECK (run >= 1 AND row_number >= 1),
  CONSTRAINT import_record_group_key_check CHECK (group_key IS NULL OR length(group_key) BETWEEN 1 AND 100),
  CONSTRAINT import_record_issues_check CHECK (issues <@ ARRAY['required_field', 'invalid_value', 'unmapped_value', 'nonexistent_time']::text[]),
  CONSTRAINT import_record_causes_check CHECK (causes <@ ARRAY[
    'identity_conflict', 'identity_ambiguous', 'ambiguous_time', 'invalid', 'duplicate', 'occupancy_clash',
    'table_not_found', 'service_time_conflict', 'dietary_skipped']::text[]),
  CONSTRAINT import_record_occurrence_check CHECK (occurrence IS NULL OR occurrence IN ('first', 'second')),
  CONSTRAINT import_record_guest_action_check CHECK (guest_action IN (
    'new', 'existing', 'update', 'merge', 'contact_only', 'pending', 'skip', 'none')),
  CONSTRAINT import_record_reservation_action_check CHECK (reservation_action IN (
    'create', 'create_without_table', 'duplicate', 'skip', 'pending', 'error', 'none')),
  CONSTRAINT import_record_result_check CHECK (result IS NULL OR result IN ('created', 'updated', 'skipped', 'duplicate', 'error')),
  CONSTRAINT import_record_entity_type_check CHECK (entity_type IS NULL OR entity_type IN ('guest', 'reservation'))
);
COMMENT ON TABLE import_record IS 'One source row per dry run of an import job, with its plan (block B24; DATA-MODEL.md ImportRecord). Scope: organisation_id + location_id.';
CREATE INDEX import_record_group_idx ON import_record (import_job_id, run, group_key);
ALTER TABLE import_record ENABLE ROW LEVEL SECURITY;
CREATE POLICY import_record_tenant_isolation ON import_record
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON import_record FROM guestit_app;

CREATE TABLE entity_resolution_candidate (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  import_job_id uuid NOT NULL,
  run integer NOT NULL,
  group_key text NOT NULL,
  -- The group's first row.
  import_record_id uuid NOT NULL,
  candidate_guest_id uuid NOT NULL,
  -- Which signals point at the profile (email, phone); never their values.
  signals text[] NOT NULL,
  score numeric(4, 3) NOT NULL,
  level text NOT NULL,
  decision text NOT NULL,
  -- The group's resolution, the same on every candidate of the group.
  resolution text,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL,
  CONSTRAINT entity_resolution_candidate_pkey PRIMARY KEY (id),
  CONSTRAINT entity_resolution_candidate_key UNIQUE (import_job_id, run, group_key, candidate_guest_id),
  CONSTRAINT entity_resolution_candidate_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT entity_resolution_candidate_job_fkey FOREIGN KEY (location_id, import_job_id)
    REFERENCES import_job (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT entity_resolution_candidate_record_fkey FOREIGN KEY (location_id, import_record_id)
    REFERENCES import_record (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT entity_resolution_candidate_guest_fkey FOREIGN KEY (candidate_guest_id) REFERENCES guest (id) ON DELETE RESTRICT,
  CONSTRAINT entity_resolution_candidate_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT entity_resolution_candidate_run_check CHECK (run >= 1),
  CONSTRAINT entity_resolution_candidate_group_key_check CHECK (length(group_key) BETWEEN 1 AND 100),
  CONSTRAINT entity_resolution_candidate_signals_check CHECK (
    cardinality(signals) >= 1 AND signals <@ ARRAY['email', 'phone']::text[]),
  CONSTRAINT entity_resolution_candidate_score_check CHECK (score BETWEEN 0 AND 1),
  CONSTRAINT entity_resolution_candidate_level_check CHECK (level IN ('high', 'medium', 'low')),
  CONSTRAINT entity_resolution_candidate_decision_check CHECK (decision IN ('auto_merged', 'merged_by_user', 'rejected', 'pending')),
  CONSTRAINT entity_resolution_candidate_resolution_check CHECK (resolution IS NULL OR resolution IN ('link', 'new', 'skip', 'merge')),
  -- A person's decision names the person.
  CONSTRAINT entity_resolution_candidate_decided_check CHECK (
    decision IN ('auto_merged', 'pending') OR (decided_at IS NOT NULL AND resolution IS NOT NULL))
);
COMMENT ON TABLE entity_resolution_candidate IS 'Existing guest profiles an import row group points at, with signals and decision (block B24; DATA-MODEL.md EntityResolutionCandidate). Scope: organisation_id + location_id.';
CREATE INDEX entity_resolution_candidate_group_idx ON entity_resolution_candidate (import_job_id, run, group_key);
CREATE INDEX entity_resolution_candidate_guest_idx ON entity_resolution_candidate (candidate_guest_id);
ALTER TABLE entity_resolution_candidate ENABLE ROW LEVEL SECURITY;
CREATE POLICY entity_resolution_candidate_tenant_isolation ON entity_resolution_candidate
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON entity_resolution_candidate FROM guestit_app;

-- migrate:down
DROP TABLE IF EXISTS entity_resolution_candidate;
DROP TABLE IF EXISTS import_record;
UPDATE import_job SET status = 'mapped' WHERE status IN ('validating', 'validated');
ALTER TABLE import_job
  DROP CONSTRAINT import_job_dietary_note_check,
  DROP CONSTRAINT import_job_dietary_check,
  DROP CONSTRAINT import_job_dietary_granted_by_fkey,
  DROP CONSTRAINT import_job_occupancy_choice_check,
  DROP CONSTRAINT import_job_dry_run_check,
  DROP COLUMN dietary_granted_at,
  DROP COLUMN dietary_granted_by,
  DROP COLUMN dietary_note,
  DROP COLUMN dietary_lawful_basis,
  DROP COLUMN counts_json,
  DROP COLUMN occupancy_choice,
  DROP COLUMN dry_run_at,
  DROP COLUMN dry_run,
  DROP CONSTRAINT import_job_status_check,
  ADD CONSTRAINT import_job_status_check CHECK (status IN (
    'uploaded', 'analyzing', 'analyzed', 'mapped',
    'validated', 'dry_run', 'importing', 'completed', 'failed', 'rolled_back'));
DELETE FROM role_permission WHERE permission_key = 'import.dietary';
DELETE FROM permission WHERE key = 'import.dietary';

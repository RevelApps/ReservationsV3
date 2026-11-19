-- migrate:up
-- Block B23 — import: source, parsing and AI-assisted mapping (AIMIG-001..004,
-- IMPORT-001, IMPORT-002; decisions B12, B15; ADR 0005; registers DR-23,
-- DR-24, DR-101).
--
--   import_job     — one import of one location: its state, the AI layer's
--                    outcome and the current mapping version.
--   import_source  — the uploaded file: its private storage key, SHA-256,
--                    and what analysis found (encoding, sheet, record count,
--                    the discovered columns).
--   import_mapping — append-only: one row per column per mapping version.
--                    The AI proposal is version 1; a manual correction adds
--                    a new version instead of overwriting (DATA-MODEL.md).
--
-- Nothing here touches a guest or a reservation; validation, the dry run
-- and the write follow in blocks B24 and B25, which add their own columns.
-- Backward compatibility: new tables only; the previous application version
-- never reads them. Locking: none on existing tables. Reversible: down drops
-- the tables (stored files are not touched).

CREATE TABLE import_job (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  created_by uuid,
  source_type text NOT NULL,
  filename text,
  status text NOT NULL DEFAULT 'uploaded',
  -- Why analysis failed: a property of the file, never free text.
  failure text,
  ai_enabled boolean NOT NULL DEFAULT false,
  ai_outcome text NOT NULL DEFAULT 'off',
  ai_provider text,
  model_version text,
  ai_rejection text,
  -- The mapping version in force (import_mapping.mapping_version); 0 before analysis.
  mapping_version integer NOT NULL DEFAULT 0,
  analyzed_at timestamptz,
  version integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT import_job_pkey PRIMARY KEY (id),
  CONSTRAINT import_job_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT import_job_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT import_job_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT import_job_created_by_fkey FOREIGN KEY (created_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT import_job_source_type_check CHECK (source_type IN ('csv', 'xlsx', 'json', 'xml')),
  CONSTRAINT import_job_filename_check CHECK (filename IS NULL OR length(filename) BETWEEN 1 AND 200),
  CONSTRAINT import_job_status_check CHECK (status IN (
    'uploaded', 'analyzing', 'analyzed', 'mapped',
    'validated', 'dry_run', 'importing', 'completed', 'failed', 'rolled_back')),
  CONSTRAINT import_job_failure_check CHECK (failure IS NULL OR failure IN (
    'unreadable', 'empty', 'too_many_rows', 'too_many_columns', 'no_records', 'xml_unsafe', 'zip_unsafe', 'file_missing')),
  CONSTRAINT import_job_failed_check CHECK ((status = 'failed') = (failure IS NOT NULL)),
  CONSTRAINT import_job_ai_outcome_check CHECK (ai_outcome IN ('off', 'proposed', 'rejected', 'unavailable')),
  CONSTRAINT import_job_ai_rejection_check CHECK (ai_rejection IS NULL OR (ai_outcome = 'rejected' AND ai_rejection IN (
    'invalid_answer', 'unknown_field', 'unknown_column', 'duplicate_target', 'invalid_value_mapping'))),
  CONSTRAINT import_job_ai_text_check CHECK (
    (ai_provider IS NULL OR length(ai_provider) <= 40) AND (model_version IS NULL OR length(model_version) <= 80)),
  CONSTRAINT import_job_mapping_version_check CHECK (mapping_version >= 0)
);
COMMENT ON TABLE import_job IS 'One import of one location (block B23; AIMIG-001..004; DR-101). Scope: organisation_id + location_id.';
CREATE INDEX import_job_location_created_idx ON import_job (location_id, created_at DESC);
ALTER TABLE import_job ENABLE ROW LEVEL SECURITY;
CREATE POLICY import_job_tenant_isolation ON import_job
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON import_job FROM guestit_app;

CREATE TABLE import_source (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  import_job_id uuid NOT NULL,
  source_type text NOT NULL,
  -- The object's key in private storage; never served to anyone.
  file_ref text NOT NULL,
  file_hash text NOT NULL,
  size_bytes integer NOT NULL,
  encoding text,
  sheet text,
  record_count integer,
  schema_json jsonb,
  created_at timestamptz NOT NULL,
  CONSTRAINT import_source_pkey PRIMARY KEY (id),
  CONSTRAINT import_source_job_key UNIQUE (import_job_id),
  CONSTRAINT import_source_file_ref_key UNIQUE (file_ref),
  CONSTRAINT import_source_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT import_source_job_fkey FOREIGN KEY (location_id, import_job_id)
    REFERENCES import_job (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT import_source_source_type_check CHECK (source_type IN ('csv', 'xlsx', 'json', 'xml')),
  CONSTRAINT import_source_file_hash_check CHECK (file_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT import_source_size_check CHECK (size_bytes BETWEEN 1 AND 10485760),
  CONSTRAINT import_source_text_check CHECK (
    (encoding IS NULL OR length(encoding) <= 40) AND (sheet IS NULL OR length(sheet) <= 300)),
  CONSTRAINT import_source_record_count_check CHECK (record_count IS NULL OR record_count BETWEEN 0 AND 100000)
);
COMMENT ON TABLE import_source IS 'The uploaded file of an import job and what analysis found in it (block B23). Scope: organisation_id + location_id.';
-- The same file again (AI-MIGRATION-ARCHITECTURE § 10): a warning, not a refusal.
CREATE INDEX import_source_location_hash_idx ON import_source (location_id, file_hash);
ALTER TABLE import_source ENABLE ROW LEVEL SECURITY;
CREATE POLICY import_source_tenant_isolation ON import_source
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON import_source FROM guestit_app;

CREATE TABLE import_mapping (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  import_job_id uuid NOT NULL,
  mapping_version integer NOT NULL,
  position integer NOT NULL,
  source_column text NOT NULL,
  -- NULL: the column is not imported.
  target_field text,
  value_mappings_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  confidence numeric(4, 3),
  level text NOT NULL,
  origin text NOT NULL,
  rationale text,
  sample_valid numeric(4, 3),
  issues text[] NOT NULL DEFAULT '{}',
  model_version text,
  accepted_by uuid,
  accepted_at timestamptz,
  created_at timestamptz NOT NULL,
  CONSTRAINT import_mapping_pkey PRIMARY KEY (id),
  CONSTRAINT import_mapping_column_key UNIQUE (import_job_id, mapping_version, source_column),
  CONSTRAINT import_mapping_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT import_mapping_job_fkey FOREIGN KEY (location_id, import_job_id)
    REFERENCES import_job (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT import_mapping_accepted_by_fkey FOREIGN KEY (accepted_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT import_mapping_version_check CHECK (mapping_version >= 1 AND position >= 0),
  CONSTRAINT import_mapping_source_column_check CHECK (length(source_column) BETWEEN 1 AND 200),
  -- The allowlist is enforced in the code (packages/contracts TARGET_FIELDS); the shape here.
  CONSTRAINT import_mapping_target_field_check CHECK (target_field IS NULL OR target_field ~ '^(guest|reservation)\.[A-Za-z]{2,30}$'),
  CONSTRAINT import_mapping_confidence_check CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
  CONSTRAINT import_mapping_sample_valid_check CHECK (sample_valid IS NULL OR sample_valid BETWEEN 0 AND 1),
  CONSTRAINT import_mapping_level_check CHECK (level IN ('high', 'medium', 'low')),
  CONSTRAINT import_mapping_origin_check CHECK (origin IN ('ai', 'adapter', 'manual')),
  CONSTRAINT import_mapping_manual_check CHECK (origin <> 'manual' OR (accepted_by IS NOT NULL AND accepted_at IS NOT NULL)),
  CONSTRAINT import_mapping_rationale_check CHECK (rationale IS NULL OR length(rationale) <= 300),
  CONSTRAINT import_mapping_issues_check CHECK (issues <@ ARRAY['type_mismatch', 'sample_invalid', 'unmapped_value', 'low_confidence']::text[])
);
COMMENT ON TABLE import_mapping IS 'Append-only: one row per column per mapping version of an import job (block B23; DATA-MODEL.md ImportMapping). Scope: organisation_id + location_id.';
ALTER TABLE import_mapping ENABLE ROW LEVEL SECURITY;
CREATE POLICY import_mapping_tenant_isolation ON import_mapping
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE UPDATE, DELETE ON import_mapping FROM guestit_app;

-- migrate:down
DROP TABLE IF EXISTS import_mapping;
DROP TABLE IF EXISTS import_source;
DROP TABLE IF EXISTS import_job;

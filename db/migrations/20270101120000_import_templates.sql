-- FEAT-027 part 3 (register DR-178 e, h): learning mapping templates.
--
--   import_template — an approved mapping for one file structure, learned
--                     when an import is committed. Keyed by a fingerprint of
--                     the normalised column names (never values); versioned:
--                     a changed mapping for the same structure retires the
--                     active version and adds the next. Holds only column
--                     names, target fields and the value mappings of status
--                     and language columns — no guest data (decision B12).
--                     Private to the organisation: shared by its locations,
--                     never across organisations (DR-178 h).
--   import_job      — which template the analysis used, and how well it fit;
--                     ai_outcome 'template': the model was not needed.
--   import_mapping  — origin 'template' for a column taken from a template.
--
-- Backward compatibility: a new table, nullable columns and wider checks.
-- Reversible: down drops the table and columns; rows with origin or outcome
-- 'template' are rewritten to 'ai' first so the narrower checks hold (they
-- were a proposal the person still reviewed, like an AI proposal).

-- migrate:up
CREATE TABLE import_template (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  -- Where it was learned (informational; the template serves the whole organisation).
  location_id uuid NOT NULL,
  fingerprint text NOT NULL,
  version integer NOT NULL,
  status text NOT NULL DEFAULT 'active',
  -- The normalised column names, sorted (for partial matches of a changed structure).
  columns text[] NOT NULL,
  -- [{ "sourceColumn": "...", "targetField": "guest.name" | null }] in the file's order.
  entries_json jsonb NOT NULL,
  value_mappings_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_platform text,
  learned_from_job_id uuid NOT NULL,
  uses integer NOT NULL DEFAULT 0,
  last_used_at timestamptz,
  retired_at timestamptz,
  retired_by uuid,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  row_version integer NOT NULL DEFAULT 0,
  CONSTRAINT import_template_pkey PRIMARY KEY (id),
  CONSTRAINT import_template_version_key UNIQUE (organisation_id, fingerprint, version),
  CONSTRAINT import_template_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT import_template_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT import_template_job_fkey FOREIGN KEY (location_id, learned_from_job_id)
    REFERENCES import_job (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT import_template_retired_by_fkey FOREIGN KEY (retired_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT import_template_fingerprint_check CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT import_template_numbers_check CHECK (version >= 1 AND uses >= 0 AND row_version >= 0),
  CONSTRAINT import_template_status_check CHECK (status IN ('active', 'retired')),
  CONSTRAINT import_template_retired_check CHECK ((status = 'retired') = (retired_at IS NOT NULL)),
  CONSTRAINT import_template_columns_check CHECK (cardinality(columns) BETWEEN 1 AND 500),
  CONSTRAINT import_template_platform_check CHECK (source_platform IS NULL OR length(source_platform) BETWEEN 1 AND 60)
);
COMMENT ON TABLE import_template IS
  'FEAT-027: a learned, approved column mapping for one file structure — column names and target fields only, never guest data. Scope: organisation_id (shared by its locations).';
-- One active version per structure.
CREATE UNIQUE INDEX import_template_active_key ON import_template (organisation_id, fingerprint) WHERE status = 'active';
CREATE INDEX import_template_organisation_idx ON import_template (organisation_id, status, updated_at DESC);
ALTER TABLE import_template ENABLE ROW LEVEL SECURITY;
CREATE POLICY import_template_tenant_isolation ON import_template
  USING (organisation_id = app_current_organisation_id())
  WITH CHECK (organisation_id = app_current_organisation_id());
REVOKE DELETE ON import_template FROM guestit_app;

ALTER TABLE import_job
  ADD COLUMN template_id uuid,
  ADD COLUMN template_match text,
  ADD COLUMN template_matched_columns integer,
  ADD CONSTRAINT import_job_template_fkey FOREIGN KEY (template_id) REFERENCES import_template (id) ON DELETE RESTRICT,
  ADD CONSTRAINT import_job_template_check CHECK (
    (template_id IS NULL AND template_match IS NULL AND template_matched_columns IS NULL)
    OR (template_id IS NOT NULL AND template_match IN ('exact', 'partial') AND template_matched_columns >= 0)),
  DROP CONSTRAINT import_job_ai_outcome_check,
  ADD CONSTRAINT import_job_ai_outcome_check CHECK (ai_outcome IN ('off', 'proposed', 'rejected', 'unavailable', 'template'));
CREATE INDEX import_job_template_idx ON import_job (template_id) WHERE template_id IS NOT NULL;

ALTER TABLE import_mapping
  DROP CONSTRAINT import_mapping_origin_check,
  ADD CONSTRAINT import_mapping_origin_check CHECK (origin IN ('ai', 'adapter', 'manual', 'template'));

-- migrate:down
UPDATE import_mapping SET origin = 'ai' WHERE origin = 'template';
UPDATE import_job SET ai_outcome = 'off' WHERE ai_outcome = 'template';
ALTER TABLE import_mapping
  DROP CONSTRAINT import_mapping_origin_check,
  ADD CONSTRAINT import_mapping_origin_check CHECK (origin IN ('ai', 'adapter', 'manual'));
DROP INDEX IF EXISTS import_job_template_idx;
ALTER TABLE import_job
  DROP CONSTRAINT import_job_ai_outcome_check,
  ADD CONSTRAINT import_job_ai_outcome_check CHECK (ai_outcome IN ('off', 'proposed', 'rejected', 'unavailable')),
  DROP CONSTRAINT IF EXISTS import_job_template_check,
  DROP CONSTRAINT IF EXISTS import_job_template_fkey,
  DROP COLUMN IF EXISTS template_matched_columns,
  DROP COLUMN IF EXISTS template_match,
  DROP COLUMN IF EXISTS template_id;
DROP TABLE IF EXISTS import_template;

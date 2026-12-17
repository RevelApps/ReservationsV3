-- FEAT-027 part 4 (register DR-178 b, c, e): more file formats, batches and
-- document extraction.
--
--   import_batch  — one upload that became several jobs: the entries of a ZIP
--                   file, the sheets of a workbook, the tables of an HTML,
--                   Word or SQL file, or several files uploaded together.
--   import_job    — batch_id, batch_part (the entry, sheet or table), batch_index;
--                   statuses awaiting_consent (a document without a table
--                   waits for the person's permission to send it to the AI
--                   layer) and cancelled; failures document_ai_off,
--                   extraction_failed, sql_unsupported; the consent itself
--                   (extraction_consent_by/at), what the extraction found.
--   import_source — the new source types; `part` (the sheet or table this job
--                   reads); `notes_json` (codes and counts of what a reader
--                   skipped); `extracted_ref` (the document the AI layer read,
--                   kept privately next to the file so the dry run reads the
--                   same rows); files up to 200 MB (the api's limit is
--                   AI_IMPORT_MAX_FILE_SIZE_MB, default 50).
--
-- Backward compatibility: new table, nullable columns, wider checks.
-- Reversible: down narrows the checks back — rows that use the new values
-- (new formats, statuses or failures) must be gone first; down refuses to
-- run while they exist instead of rewriting them.

-- migrate:up
CREATE TABLE import_batch (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  kind text NOT NULL,
  filename text,
  created_by uuid,
  created_at timestamptz NOT NULL,
  CONSTRAINT import_batch_pkey PRIMARY KEY (id),
  CONSTRAINT import_batch_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT import_batch_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT import_batch_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT import_batch_created_by_fkey FOREIGN KEY (created_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT import_batch_kind_check CHECK (kind IN ('zip', 'parts', 'files')),
  CONSTRAINT import_batch_filename_check CHECK (filename IS NULL OR length(filename) BETWEEN 1 AND 200)
);
COMMENT ON TABLE import_batch IS
  'FEAT-027: one upload that became several import jobs (ZIP entries, sheets, tables, several files). Scope: organisation_id + location_id.';
ALTER TABLE import_batch ENABLE ROW LEVEL SECURITY;
CREATE POLICY import_batch_tenant_isolation ON import_batch
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE UPDATE, DELETE ON import_batch FROM guestit_app;

ALTER TABLE import_job
  ADD COLUMN batch_id uuid,
  ADD COLUMN batch_part text,
  ADD COLUMN batch_index integer,
  ADD COLUMN extraction_consent_by uuid,
  ADD COLUMN extraction_consent_at timestamptz,
  ADD COLUMN extraction_json jsonb,
  ADD COLUMN cancelled_by uuid,
  ADD COLUMN cancelled_at timestamptz,
  ADD CONSTRAINT import_job_batch_fkey FOREIGN KEY (location_id, batch_id)
    REFERENCES import_batch (location_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT import_job_extraction_consent_by_fkey FOREIGN KEY (extraction_consent_by) REFERENCES user_ (id) ON DELETE SET NULL,
  ADD CONSTRAINT import_job_cancelled_by_fkey FOREIGN KEY (cancelled_by) REFERENCES user_ (id) ON DELETE SET NULL,
  ADD CONSTRAINT import_job_batch_check CHECK (
    (batch_id IS NULL AND batch_index IS NULL AND batch_part IS NULL)
    OR (batch_id IS NOT NULL AND batch_index >= 0 AND (batch_part IS NULL OR length(batch_part) BETWEEN 1 AND 200))),
  ADD CONSTRAINT import_job_cancelled_check CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL)),
  DROP CONSTRAINT import_job_status_check,
  ADD CONSTRAINT import_job_status_check CHECK (status IN (
    'uploaded', 'analyzing', 'analyzed', 'mapped', 'validating', 'validated',
    'committing', 'committed', 'interrupted', 'rolling_back', 'rolled_back', 'rollback_incomplete',
    'dry_run', 'importing', 'completed', 'failed', 'awaiting_consent', 'cancelled')),
  DROP CONSTRAINT import_job_failure_check,
  ADD CONSTRAINT import_job_failure_check CHECK (failure IS NULL OR failure IN (
    'unreadable', 'empty', 'too_many_rows', 'too_many_columns', 'no_records', 'xml_unsafe', 'zip_unsafe', 'file_missing',
    'document_ai_off', 'extraction_failed', 'sql_unsupported')),
  DROP CONSTRAINT import_job_source_type_check,
  ADD CONSTRAINT import_job_source_type_check CHECK (source_type IN (
    'csv', 'xlsx', 'json', 'xml', 'tsv', 'txt', 'xls', 'ods', 'html', 'docx', 'sql', 'pdf', 'image'));
CREATE INDEX import_job_batch_idx ON import_job (batch_id, batch_index) WHERE batch_id IS NOT NULL;

ALTER TABLE import_source
  ADD COLUMN part text,
  ADD COLUMN notes_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN extracted_ref text,
  ADD CONSTRAINT import_source_part_check CHECK (part IS NULL OR length(part) BETWEEN 1 AND 300),
  ADD CONSTRAINT import_source_extracted_ref_key UNIQUE (extracted_ref),
  DROP CONSTRAINT import_source_source_type_check,
  ADD CONSTRAINT import_source_source_type_check CHECK (source_type IN (
    'csv', 'xlsx', 'json', 'xml', 'tsv', 'txt', 'xls', 'ods', 'html', 'docx', 'sql', 'pdf', 'image')),
  DROP CONSTRAINT import_source_size_check,
  ADD CONSTRAINT import_source_size_check CHECK (size_bytes BETWEEN 1 AND 209715200);

-- migrate:down
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM import_job WHERE status IN ('awaiting_consent', 'cancelled')
               OR failure IN ('document_ai_off', 'extraction_failed', 'sql_unsupported')
               OR source_type NOT IN ('csv', 'xlsx', 'json', 'xml'))
     OR EXISTS (SELECT 1 FROM import_source WHERE size_bytes > 10485760) THEN
    RAISE EXCEPTION 'import jobs use FEAT-027 formats, statuses or sizes; remove them before rolling back';
  END IF;
END $$;
ALTER TABLE import_source
  DROP CONSTRAINT import_source_size_check,
  ADD CONSTRAINT import_source_size_check CHECK (size_bytes BETWEEN 1 AND 10485760),
  DROP CONSTRAINT import_source_source_type_check,
  ADD CONSTRAINT import_source_source_type_check CHECK (source_type IN ('csv', 'xlsx', 'json', 'xml')),
  DROP CONSTRAINT IF EXISTS import_source_extracted_ref_key,
  DROP CONSTRAINT IF EXISTS import_source_part_check,
  DROP COLUMN IF EXISTS extracted_ref,
  DROP COLUMN IF EXISTS notes_json,
  DROP COLUMN IF EXISTS part;
DROP INDEX IF EXISTS import_job_batch_idx;
ALTER TABLE import_job
  DROP CONSTRAINT import_job_source_type_check,
  ADD CONSTRAINT import_job_source_type_check CHECK (source_type IN ('csv', 'xlsx', 'json', 'xml')),
  DROP CONSTRAINT import_job_failure_check,
  ADD CONSTRAINT import_job_failure_check CHECK (failure IS NULL OR failure IN (
    'unreadable', 'empty', 'too_many_rows', 'too_many_columns', 'no_records', 'xml_unsafe', 'zip_unsafe', 'file_missing')),
  DROP CONSTRAINT import_job_status_check,
  ADD CONSTRAINT import_job_status_check CHECK (status IN (
    'uploaded', 'analyzing', 'analyzed', 'mapped', 'validating', 'validated',
    'committing', 'committed', 'interrupted', 'rolling_back', 'rolled_back', 'rollback_incomplete',
    'dry_run', 'importing', 'completed', 'failed')),
  DROP CONSTRAINT IF EXISTS import_job_cancelled_check,
  DROP CONSTRAINT IF EXISTS import_job_batch_check,
  DROP CONSTRAINT IF EXISTS import_job_cancelled_by_fkey,
  DROP CONSTRAINT IF EXISTS import_job_extraction_consent_by_fkey,
  DROP CONSTRAINT IF EXISTS import_job_batch_fkey,
  DROP COLUMN IF EXISTS cancelled_at,
  DROP COLUMN IF EXISTS cancelled_by,
  DROP COLUMN IF EXISTS extraction_json,
  DROP COLUMN IF EXISTS extraction_consent_at,
  DROP COLUMN IF EXISTS extraction_consent_by,
  DROP COLUMN IF EXISTS batch_index,
  DROP COLUMN IF EXISTS batch_part,
  DROP COLUMN IF EXISTS batch_id;
DROP TABLE IF EXISTS import_batch;

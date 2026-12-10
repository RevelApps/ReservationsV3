-- FEAT-025 part 2 (ADR 0020; register DR-164 a): the Anthropic Claude
-- provider of the import AI layer.
--
--   import_ai_call — append-only: one row per call to the model, with the
--                    model, tokens, duration, outcome and the estimated cost
--                    in millionths of a US dollar (null when no price is
--                    known). Never content from the file.
--   import_job     — the recognised source system (platform, confidence,
--                    evidence, ambiguities, the kinds of data found).
--
-- Backward compatibility: a new table and nullable columns; the previous
-- application version ignores them. Locking: ADD COLUMN without a default
-- is a catalogue change only. Reversible: down drops the table and columns.

-- migrate:up
CREATE TABLE import_ai_call (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  import_job_id uuid NOT NULL,
  purpose text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  cache_read_tokens integer NOT NULL DEFAULT 0,
  cache_write_tokens integer NOT NULL DEFAULT 0,
  cost_micros bigint,
  duration_ms integer NOT NULL DEFAULT 0,
  outcome text NOT NULL,
  inference_geo text,
  created_at timestamptz NOT NULL,
  CONSTRAINT import_ai_call_pkey PRIMARY KEY (id),
  CONSTRAINT import_ai_call_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT import_ai_call_job_fkey FOREIGN KEY (location_id, import_job_id)
    REFERENCES import_job (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT import_ai_call_purpose_check CHECK (purpose IN ('mapping', 'extraction')),
  CONSTRAINT import_ai_call_outcome_check CHECK (outcome IN ('ok', 'refused', 'failed', 'incomplete')),
  CONSTRAINT import_ai_call_tokens_check CHECK (
    input_tokens >= 0 AND output_tokens >= 0 AND cache_read_tokens >= 0 AND cache_write_tokens >= 0
    AND duration_ms >= 0 AND (cost_micros IS NULL OR cost_micros >= 0)),
  CONSTRAINT import_ai_call_text_check CHECK (
    length(provider) <= 40 AND length(model) <= 80 AND (inference_geo IS NULL OR length(inference_geo) <= 40))
);
COMMENT ON TABLE import_ai_call IS
  'FEAT-025: one call of an import job to the AI provider — tokens and estimated cost, never file content (ADR 0020). Scope: organisation_id, location_id.';
CREATE INDEX import_ai_call_job_idx ON import_ai_call (location_id, import_job_id);
CREATE INDEX import_ai_call_organisation_created_idx ON import_ai_call (organisation_id, created_at DESC);
ALTER TABLE import_ai_call ENABLE ROW LEVEL SECURITY;
CREATE POLICY import_ai_call_tenant_isolation ON import_ai_call
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE UPDATE, DELETE ON import_ai_call FROM guestit_app;

ALTER TABLE import_job
  ADD COLUMN source_platform text,
  ADD COLUMN source_confidence numeric(4, 3),
  ADD COLUMN source_json jsonb,
  ADD CONSTRAINT import_job_source_check CHECK (
    (source_platform IS NULL OR length(source_platform) BETWEEN 1 AND 60)
    AND (source_confidence IS NULL OR source_confidence BETWEEN 0 AND 1));

-- migrate:down
ALTER TABLE import_job
  DROP CONSTRAINT IF EXISTS import_job_source_check,
  DROP COLUMN IF EXISTS source_json,
  DROP COLUMN IF EXISTS source_confidence,
  DROP COLUMN IF EXISTS source_platform;
DROP TABLE IF EXISTS import_ai_call;

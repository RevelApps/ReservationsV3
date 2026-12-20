-- DR-189: the import notice `computed_value`, a tag the source computes
-- itself (Zenchef's visit-frequency labels), left out of the imported tags.
-- A notice: the row is imported; the dry run counts it per field.
-- Expand-only: the issue check of import_record allows one more code.

-- migrate:up
ALTER TABLE import_record DROP CONSTRAINT import_record_issues_check;
ALTER TABLE import_record ADD CONSTRAINT import_record_issues_check
  CHECK (issues <@ ARRAY['required_field', 'invalid_value', 'unmapped_value', 'nonexistent_time', 'shared_value',
                         'ignored_value', 'too_long', 'not_filled', 'computed_value']::text[])
  NOT VALID;
ALTER TABLE import_record VALIDATE CONSTRAINT import_record_issues_check;

-- migrate:down
-- Reason (MIGRATION-STANDARD): the notice leaves the stored issue lists, the plans and the jobs' counts; the next
-- dry run computes it again.
ALTER TABLE import_record DROP CONSTRAINT import_record_issues_check;
-- Codex round 2 on import-complete, point 5: the notice also leaves the stored plans (plan_json.issues) and the
-- jobs' notice counts (counts_json.notices).
UPDATE import_record SET plan_json = jsonb_set(plan_json, '{issues}', COALESCE(
    (SELECT jsonb_agg(e ORDER BY i) FROM jsonb_array_elements(plan_json->'issues') WITH ORDINALITY AS t(e, i)
      WHERE e->>'code' IS DISTINCT FROM 'computed_value'),
    '[]'::jsonb))
  WHERE jsonb_typeof(plan_json->'issues') = 'array' AND plan_json->'issues' @> '[{"code": "computed_value"}]';
UPDATE import_job SET counts_json = jsonb_set(counts_json, '{notices}', COALESCE(
    (SELECT jsonb_agg(e ORDER BY i) FROM jsonb_array_elements(counts_json->'notices') WITH ORDINALITY AS t(e, i)
      WHERE e->>'code' IS DISTINCT FROM 'computed_value'),
    '[]'::jsonb))
  WHERE jsonb_typeof(counts_json->'notices') = 'array' AND counts_json->'notices' @> '[{"code": "computed_value"}]';
UPDATE import_record SET issues = array_remove(issues, 'computed_value') WHERE 'computed_value' = ANY (issues);
ALTER TABLE import_record ADD CONSTRAINT import_record_issues_check
  CHECK (issues <@ ARRAY['required_field', 'invalid_value', 'unmapped_value', 'nonexistent_time', 'shared_value',
                         'ignored_value', 'too_long', 'not_filled']::text[]);

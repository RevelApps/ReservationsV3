-- DR-189: the import notice `not_filled`, a value of the file that does not
-- reach the guest because a profile is only filled where it is empty (a value
-- the profile already has otherwise, or one a later row of the same new guest
-- gives). A notice: the row is imported; the dry run counts it per field.
-- Expand-only: the issue check of import_record allows one more code.

-- migrate:up
ALTER TABLE import_record DROP CONSTRAINT import_record_issues_check;
ALTER TABLE import_record ADD CONSTRAINT import_record_issues_check
  CHECK (issues <@ ARRAY['required_field', 'invalid_value', 'unmapped_value', 'nonexistent_time', 'shared_value',
                         'ignored_value', 'too_long', 'not_filled']::text[])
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
      WHERE e->>'code' IS DISTINCT FROM 'not_filled'),
    '[]'::jsonb))
  WHERE jsonb_typeof(plan_json->'issues') = 'array' AND plan_json->'issues' @> '[{"code": "not_filled"}]';
UPDATE import_job SET counts_json = jsonb_set(counts_json, '{notices}', COALESCE(
    (SELECT jsonb_agg(e ORDER BY i) FROM jsonb_array_elements(counts_json->'notices') WITH ORDINALITY AS t(e, i)
      WHERE e->>'code' IS DISTINCT FROM 'not_filled'),
    '[]'::jsonb))
  WHERE jsonb_typeof(counts_json->'notices') = 'array' AND counts_json->'notices' @> '[{"code": "not_filled"}]';
UPDATE import_record SET issues = array_remove(issues, 'not_filled') WHERE 'not_filled' = ANY (issues);
ALTER TABLE import_record ADD CONSTRAINT import_record_issues_check
  CHECK (issues <@ ARRAY['required_field', 'invalid_value', 'unmapped_value', 'nonexistent_time', 'shared_value',
                         'ignored_value', 'too_long']::text[]);

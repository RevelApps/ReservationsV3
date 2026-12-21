-- DR-189 (review 2026-12-19): the import notice `tag_limit`. A guest holds at
-- most 50 tags (guest_tags_check): past the limit the import keeps the first
-- tags of the row and leaves the rest out; the row is imported with the
-- notice. Expand-only: the issue check of import_record allows one more code.

-- migrate:up
ALTER TABLE import_record DROP CONSTRAINT import_record_issues_check;
ALTER TABLE import_record ADD CONSTRAINT import_record_issues_check
  CHECK (issues <@ ARRAY['required_field', 'invalid_value', 'unmapped_value', 'nonexistent_time', 'shared_value',
                         'ignored_value', 'too_long', 'not_filled', 'computed_value', 'tag_limit']::text[])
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
      WHERE e->>'code' IS DISTINCT FROM 'tag_limit'),
    '[]'::jsonb))
  WHERE jsonb_typeof(plan_json->'issues') = 'array' AND plan_json->'issues' @> '[{"code": "tag_limit"}]';
UPDATE import_job SET counts_json = jsonb_set(counts_json, '{notices}', COALESCE(
    (SELECT jsonb_agg(e ORDER BY i) FROM jsonb_array_elements(counts_json->'notices') WITH ORDINALITY AS t(e, i)
      WHERE e->>'code' IS DISTINCT FROM 'tag_limit'),
    '[]'::jsonb))
  WHERE jsonb_typeof(counts_json->'notices') = 'array' AND counts_json->'notices' @> '[{"code": "tag_limit"}]';
UPDATE import_record SET issues = array_remove(issues, 'tag_limit') WHERE 'tag_limit' = ANY (issues);
ALTER TABLE import_record ADD CONSTRAINT import_record_issues_check
  CHECK (issues <@ ARRAY['required_field', 'invalid_value', 'unmapped_value', 'nonexistent_time', 'shared_value',
                         'ignored_value', 'too_long', 'not_filled', 'computed_value']::text[]);

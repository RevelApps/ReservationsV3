-- DR-189 (Zenchef guest export, part 1): a row issue that does not stop the
-- row. `shared_value` marks a second (professional) email or phone that was
-- left out because another row of the file or a live profile of the
-- organisation has it: a shared address never joins rows or matches a guest.
-- The row itself is imported without that value. Expand-only: the list of
-- allowed issue codes grows by one.

-- migrate:up
ALTER TABLE import_record DROP CONSTRAINT import_record_issues_check;
ALTER TABLE import_record ADD CONSTRAINT import_record_issues_check
  CHECK (issues <@ ARRAY['required_field', 'invalid_value', 'unmapped_value', 'nonexistent_time', 'shared_value']::text[])
  NOT VALID;
ALTER TABLE import_record VALIDATE CONSTRAINT import_record_issues_check;

-- migrate:down
-- Reason (MIGRATION-STANDARD): the old check has no `shared_value`. The code is taken out of the stored issue lists
-- (a notice, never a reason the row was skipped). Final Codex review of 190009de, point 4: it also leaves the
-- stored plans (plan_json.issues) and the jobs' notice counts (counts_json.notices), so the previous version
-- reads no code it does not know; the next dry run computes it again.
ALTER TABLE import_record DROP CONSTRAINT import_record_issues_check;
UPDATE import_record SET issues = array_remove(issues, 'shared_value') WHERE 'shared_value' = ANY (issues);
UPDATE import_record SET plan_json = jsonb_set(plan_json, '{issues}', COALESCE(
    (SELECT jsonb_agg(e ORDER BY i) FROM jsonb_array_elements(plan_json->'issues') WITH ORDINALITY AS t(e, i)
      WHERE e->>'code' IS DISTINCT FROM 'shared_value'),
    '[]'::jsonb))
  WHERE jsonb_typeof(plan_json->'issues') = 'array' AND plan_json->'issues' @> '[{"code": "shared_value"}]';
UPDATE import_job SET counts_json = jsonb_set(counts_json, '{notices}', COALESCE(
    (SELECT jsonb_agg(e ORDER BY i) FROM jsonb_array_elements(counts_json->'notices') WITH ORDINALITY AS t(e, i)
      WHERE e->>'code' IS DISTINCT FROM 'shared_value'),
    '[]'::jsonb))
  WHERE jsonb_typeof(counts_json->'notices') = 'array' AND counts_json->'notices' @> '[{"code": "shared_value"}]';
ALTER TABLE import_record ADD CONSTRAINT import_record_issues_check
  CHECK (issues <@ ARRAY['required_field', 'invalid_value', 'unmapped_value', 'nonexistent_time']::text[]);

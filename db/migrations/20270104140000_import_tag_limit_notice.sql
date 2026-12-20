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
-- Reason (MIGRATION-STANDARD): the notice leaves the stored issue lists (the plan keeps it in plan_json).
ALTER TABLE import_record DROP CONSTRAINT import_record_issues_check;
UPDATE import_record SET issues = array_remove(issues, 'tag_limit') WHERE 'tag_limit' = ANY (issues);
ALTER TABLE import_record ADD CONSTRAINT import_record_issues_check
  CHECK (issues <@ ARRAY['required_field', 'invalid_value', 'unmapped_value', 'nonexistent_time', 'shared_value',
                         'ignored_value', 'too_long', 'not_filled', 'computed_value']::text[]);

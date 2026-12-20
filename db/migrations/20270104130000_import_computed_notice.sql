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
-- Reason (MIGRATION-STANDARD): the notice leaves the stored issue lists (the plan keeps it in plan_json).
ALTER TABLE import_record DROP CONSTRAINT import_record_issues_check;
UPDATE import_record SET issues = array_remove(issues, 'computed_value') WHERE 'computed_value' = ANY (issues);
ALTER TABLE import_record ADD CONSTRAINT import_record_issues_check
  CHECK (issues <@ ARRAY['required_field', 'invalid_value', 'unmapped_value', 'nonexistent_time', 'shared_value',
                         'ignored_value', 'too_long', 'not_filled']::text[]);

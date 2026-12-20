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
-- Reason (MIGRATION-STANDARD): the notice leaves the stored issue lists (the plan keeps it in plan_json).
ALTER TABLE import_record DROP CONSTRAINT import_record_issues_check;
UPDATE import_record SET issues = array_remove(issues, 'not_filled') WHERE 'not_filled' = ANY (issues);
ALTER TABLE import_record ADD CONSTRAINT import_record_issues_check
  CHECK (issues <@ ARRAY['required_field', 'invalid_value', 'unmapped_value', 'nonexistent_time', 'shared_value',
                         'ignored_value', 'too_long']::text[]);

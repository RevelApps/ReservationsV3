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
-- (a notice, never a reason the row was skipped); the row's plan keeps its full issue list in plan_json.
ALTER TABLE import_record DROP CONSTRAINT import_record_issues_check;
UPDATE import_record SET issues = array_remove(issues, 'shared_value') WHERE 'shared_value' = ANY (issues);
ALTER TABLE import_record ADD CONSTRAINT import_record_issues_check
  CHECK (issues <@ ARRAY['required_field', 'invalid_value', 'unmapped_value', 'nonexistent_time']::text[]);

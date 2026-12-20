-- DR-187 / DR-189 (register; lead decision 2026-12-19): a consent yes in the
-- file for a profile that existed is never recorded (only a profile the import
-- creates gets the file's consent, so an import never overrides an opt-out).
-- The row is imported and carries the exception cause `consent_not_recorded`
-- (imported, with a notice). Expand-only: the cause check of import_record
-- allows one more code.

-- migrate:up
ALTER TABLE import_record DROP CONSTRAINT import_record_causes_check;
ALTER TABLE import_record ADD CONSTRAINT import_record_causes_check CHECK (causes <@ ARRAY[
    'identity_conflict', 'identity_ambiguous', 'ambiguous_time', 'invalid', 'duplicate', 'occupancy_clash',
    'table_not_found', 'service_time_conflict', 'dietary_skipped', 'consent_date_unreadable',
    'consent_other_contact', 'consent_not_recorded']::text[])
  NOT VALID;
ALTER TABLE import_record VALIDATE CONSTRAINT import_record_causes_check;

-- migrate:down
-- Reason (MIGRATION-STANDARD): the cause leaves the stored cause lists. It is a notice only, never a reason a
-- row was skipped, and the next dry run computes it again.
ALTER TABLE import_record DROP CONSTRAINT import_record_causes_check;
UPDATE import_record SET causes = array_remove(causes, 'consent_not_recorded')
  WHERE 'consent_not_recorded' = ANY (causes);
ALTER TABLE import_record ADD CONSTRAINT import_record_causes_check CHECK (causes <@ ARRAY[
    'identity_conflict', 'identity_ambiguous', 'ambiguous_time', 'invalid', 'duplicate', 'occupancy_clash',
    'table_not_found', 'service_time_conflict', 'dietary_skipped', 'consent_date_unreadable',
    'consent_other_contact']::text[]);

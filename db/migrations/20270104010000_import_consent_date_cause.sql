-- DR-187 (review 2026-12-19): an unreadable consent date no longer stops the
-- row. The consent of a new profile is then dated by the moment of the import,
-- and the row carries the exception cause `consent_date_unreadable` (imported,
-- with a notice). Expand-only: the cause check of import_record allows one more code.

-- migrate:up
ALTER TABLE import_record DROP CONSTRAINT import_record_causes_check;
ALTER TABLE import_record ADD CONSTRAINT import_record_causes_check CHECK (causes <@ ARRAY[
    'identity_conflict', 'identity_ambiguous', 'ambiguous_time', 'invalid', 'duplicate', 'occupancy_clash',
    'table_not_found', 'service_time_conflict', 'dietary_skipped', 'consent_date_unreadable']::text[])
  NOT VALID;
ALTER TABLE import_record VALIDATE CONSTRAINT import_record_causes_check;

-- migrate:down
-- Reason (MIGRATION-STANDARD): the cause leaves the stored cause lists. It is a notice only, never a reason a
-- row was skipped, and the next dry run computes it again.
ALTER TABLE import_record DROP CONSTRAINT import_record_causes_check;
UPDATE import_record SET causes = array_remove(causes, 'consent_date_unreadable')
  WHERE 'consent_date_unreadable' = ANY (causes);
ALTER TABLE import_record ADD CONSTRAINT import_record_causes_check CHECK (causes <@ ARRAY[
    'identity_conflict', 'identity_ambiguous', 'ambiguous_time', 'invalid', 'duplicate', 'occupancy_clash',
    'table_not_found', 'service_time_conflict', 'dietary_skipped']::text[]);

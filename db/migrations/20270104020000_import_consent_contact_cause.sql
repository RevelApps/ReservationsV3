-- DR-187 (review 2026-12-19): a consent yes counts only from a row that
-- supplies the email its new profile ends up with. Rows of one guest are
-- grouped (a shared phone joins a row without an email), so a yes from a row
-- without that email may belong to someone else: it is not recorded, and the
-- row carries the exception cause `consent_other_contact` (imported, with a
-- notice). Expand-only: the cause check of import_record allows one more code.

-- migrate:up
ALTER TABLE import_record DROP CONSTRAINT import_record_causes_check;
ALTER TABLE import_record ADD CONSTRAINT import_record_causes_check CHECK (causes <@ ARRAY[
    'identity_conflict', 'identity_ambiguous', 'ambiguous_time', 'invalid', 'duplicate', 'occupancy_clash',
    'table_not_found', 'service_time_conflict', 'dietary_skipped', 'consent_date_unreadable',
    'consent_other_contact']::text[])
  NOT VALID;
ALTER TABLE import_record VALIDATE CONSTRAINT import_record_causes_check;

-- migrate:down
-- Reason (MIGRATION-STANDARD): the cause leaves the stored cause lists. It is a notice only, never a reason a
-- row was skipped, and the next dry run computes it again.
ALTER TABLE import_record DROP CONSTRAINT import_record_causes_check;
UPDATE import_record SET causes = array_remove(causes, 'consent_other_contact')
  WHERE 'consent_other_contact' = ANY (causes);
ALTER TABLE import_record ADD CONSTRAINT import_record_causes_check CHECK (causes <@ ARRAY[
    'identity_conflict', 'identity_ambiguous', 'ambiguous_time', 'invalid', 'duplicate', 'occupancy_clash',
    'table_not_found', 'service_time_conflict', 'dietary_skipped', 'consent_date_unreadable']::text[]);

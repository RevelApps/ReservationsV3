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
-- Codex round 2 on import-complete, point 4: the cause also leaves the jobs' cause counts (counts_json.causes).
UPDATE import_job SET counts_json = jsonb_set(counts_json, '{causes}', COALESCE(
    (SELECT jsonb_agg(e ORDER BY i) FROM jsonb_array_elements(counts_json->'causes') WITH ORDINALITY AS t(e, i)
      WHERE e->>'cause' IS DISTINCT FROM 'consent_not_recorded'),
    '[]'::jsonb))
  WHERE jsonb_typeof(counts_json->'causes') = 'array' AND counts_json->'causes' @> '[{"cause": "consent_not_recorded"}]';
UPDATE import_record SET causes = array_remove(causes, 'consent_not_recorded')
  WHERE 'consent_not_recorded' = ANY (causes);
ALTER TABLE import_record ADD CONSTRAINT import_record_causes_check CHECK (causes <@ ARRAY[
    'identity_conflict', 'identity_ambiguous', 'ambiguous_time', 'invalid', 'duplicate', 'occupancy_clash',
    'table_not_found', 'service_time_conflict', 'dietary_skipped', 'consent_date_unreadable',
    'consent_other_contact']::text[]);

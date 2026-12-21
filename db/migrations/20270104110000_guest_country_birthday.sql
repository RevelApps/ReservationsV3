-- DR-189 (Zenchef guest export, part 2): the guest's country and birthday.
-- Expand-only: three nullable columns and two more row notices of the import.
--   - guest.country: ISO 3166-1 alpha-2 in capitals; with an import, also the
--     country a phone without a country code is read in.
--   - guest.birth_month and guest.birth_day: the birthday as day and month
--     only. The year is never stored (no age anywhere): both or neither, and a
--     day that exists in that month (29 February allowed).
--   - import_record.issues gains `ignored_value` (a country, birthday or
--     address that could not be read, left out) and `too_long` (note lines
--     over the notes limit, left out, never cut); notices, the row imports.

-- migrate:up
ALTER TABLE guest
  ADD COLUMN country text,
  ADD COLUMN birth_month smallint,
  ADD COLUMN birth_day smallint,
  ADD CONSTRAINT guest_country_check CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT guest_birthday_check CHECK (
    (birth_month IS NULL AND birth_day IS NULL)
    -- IS NOT NULL spelled out: a CHECK that evaluates to NULL passes.
    OR (birth_month IS NOT NULL AND birth_day IS NOT NULL AND birth_month BETWEEN 1 AND 12 AND birth_day BETWEEN 1 AND
        CASE WHEN birth_month = 2 THEN 29 WHEN birth_month IN (4, 6, 9, 11) THEN 30 ELSE 31 END)
  );
COMMENT ON COLUMN guest.country IS 'ISO 3166-1 alpha-2 (DR-189).';
COMMENT ON COLUMN guest.birth_month IS 'Birthday month 1-12, with birth_day; never a year (DR-189).';
COMMENT ON COLUMN guest.birth_day IS 'Birthday day of the month, with birth_month; 29 February allowed (DR-189).';

ALTER TABLE import_record DROP CONSTRAINT import_record_issues_check;
ALTER TABLE import_record ADD CONSTRAINT import_record_issues_check
  CHECK (issues <@ ARRAY['required_field', 'invalid_value', 'unmapped_value', 'nonexistent_time', 'shared_value',
                         'ignored_value', 'too_long']::text[])
  NOT VALID;
ALTER TABLE import_record VALIDATE CONSTRAINT import_record_issues_check;

-- migrate:down
-- Reason (MIGRATION-STANDARD): the columns did not exist before; their values (a country, a birthday) go with
-- them, as data entered after this migration. The two notices leave the stored issue lists, and (final Codex
-- review of 190009de, point 4) the stored plans (plan_json.issues) and the jobs' notice counts
-- (counts_json.notices); the next dry run computes them again.
ALTER TABLE import_record DROP CONSTRAINT import_record_issues_check;
UPDATE import_record SET issues = array_remove(array_remove(issues, 'ignored_value'), 'too_long')
  WHERE issues && ARRAY['ignored_value', 'too_long']::text[];
UPDATE import_record SET plan_json = jsonb_set(plan_json, '{issues}', COALESCE(
    (SELECT jsonb_agg(e ORDER BY i) FROM jsonb_array_elements(plan_json->'issues') WITH ORDINALITY AS t(e, i)
      WHERE COALESCE(e->>'code', '') <> ALL (ARRAY['ignored_value', 'too_long']::text[])),
    '[]'::jsonb))
  WHERE jsonb_typeof(plan_json->'issues') = 'array'
    AND (plan_json->'issues' @> '[{"code": "ignored_value"}]' OR plan_json->'issues' @> '[{"code": "too_long"}]');
UPDATE import_job SET counts_json = jsonb_set(counts_json, '{notices}', COALESCE(
    (SELECT jsonb_agg(e ORDER BY i) FROM jsonb_array_elements(counts_json->'notices') WITH ORDINALITY AS t(e, i)
      WHERE COALESCE(e->>'code', '') <> ALL (ARRAY['ignored_value', 'too_long']::text[])),
    '[]'::jsonb))
  WHERE jsonb_typeof(counts_json->'notices') = 'array'
    AND (counts_json->'notices' @> '[{"code": "ignored_value"}]' OR counts_json->'notices' @> '[{"code": "too_long"}]');
ALTER TABLE import_record ADD CONSTRAINT import_record_issues_check
  CHECK (issues <@ ARRAY['required_field', 'invalid_value', 'unmapped_value', 'nonexistent_time', 'shared_value']::text[]);

ALTER TABLE guest
  DROP CONSTRAINT guest_birthday_check,
  DROP CONSTRAINT guest_country_check,
  DROP COLUMN birth_day,
  DROP COLUMN birth_month,
  DROP COLUMN country;

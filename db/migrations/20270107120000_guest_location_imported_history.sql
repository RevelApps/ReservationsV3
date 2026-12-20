-- DR-194: the history a guest export brings for one location, kept apart from
-- our own counts. `imported_bookings` is the source's own number of bookings
-- at the location (Zenchef "Bookings number <location>"), stored exactly as
-- given and never added to `visits`; `imported_no_show` is the source's flag
-- that the guest ever did not turn up (Zenchef "Has no show"), never one of
-- our `no_shows`. `imported_source` names the system and `imported_job_id` the
-- import (its rollback clears the values). Expand-only: four nullable columns.

-- migrate:up
ALTER TABLE guest_location_data
  ADD COLUMN imported_bookings integer,
  ADD COLUMN imported_no_show boolean,
  ADD COLUMN imported_source text,
  ADD COLUMN imported_job_id uuid,
  ADD CONSTRAINT guest_location_data_imported_bookings_check CHECK (imported_bookings IS NULL OR imported_bookings >= 0),
  ADD CONSTRAINT guest_location_data_imported_source_check
    CHECK (imported_source IS NULL OR (imported_source = btrim(imported_source) AND length(imported_source) BETWEEN 1 AND 40)),
  ADD CONSTRAINT guest_location_data_imported_job_fkey FOREIGN KEY (imported_job_id) REFERENCES import_job (id)
    ON DELETE SET NULL;
CREATE INDEX guest_location_data_imported_job_idx ON guest_location_data (imported_job_id)
  WHERE imported_job_id IS NOT NULL;
COMMENT ON COLUMN guest_location_data.imported_bookings IS
  'The source system''s own booking count at this location, as given (DR-194); never part of visits.';
COMMENT ON COLUMN guest_location_data.imported_no_show IS
  'The source system''s flag that the guest ever did not turn up (DR-194); never part of no_shows.';

-- migrate:down
-- Reason (MIGRATION-STANDARD): the columns did not exist before; the imported history goes with them.
DROP INDEX guest_location_data_imported_job_idx;
ALTER TABLE guest_location_data
  DROP CONSTRAINT guest_location_data_imported_job_fkey,
  DROP CONSTRAINT guest_location_data_imported_source_check,
  DROP CONSTRAINT guest_location_data_imported_bookings_check,
  DROP COLUMN imported_job_id,
  DROP COLUMN imported_source,
  DROP COLUMN imported_no_show,
  DROP COLUMN imported_bookings;

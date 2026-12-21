-- migrate:up
-- DR-191 (2): the opening hours a location shows its guests. Display only:
-- they never allow or refuse a booking (availability comes from the services
-- alone), and closing days stay in service_exception.
--
-- One row per block: a block starts on `weekday` (ISO 1 = Monday … 7 =
-- Sunday, as service.weekday) at `opens` and ends at `closes` in the
-- location's time zone; it runs past midnight exactly when `closes` is at or
-- before `opens`, and `closes_next_day` says so (00:00–00:00 is a whole day).
-- Several blocks per day are allowed (a lunch and a dinner, or a late block
-- for separate night events). That blocks do not overlap — within a day and
-- across midnight — is checked by the application, which replaces the
-- week's blocks at once under the location's version.
--
-- Expand only: a new table, empty for every existing location (no opening
-- hours shown, as before). The application changes the set by delete and
-- insert, so DELETE stays granted (as for arrival_window); every change is
-- audited on the location (`location.updated`). Row-level security as for
-- the other location tables. The migration may run before the code; down
-- drops the table and with it the entered hours.
CREATE TABLE location_opening_hours (
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  weekday smallint NOT NULL,
  opens time NOT NULL,
  closes time NOT NULL,
  closes_next_day boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT location_opening_hours_pkey PRIMARY KEY (location_id, weekday, opens),
  CONSTRAINT location_opening_hours_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT location_opening_hours_weekday_check CHECK (weekday BETWEEN 1 AND 7),
  CONSTRAINT location_opening_hours_minutes_check CHECK (
    extract(second FROM opens) = 0 AND extract(second FROM closes) = 0
  ),
  CONSTRAINT location_opening_hours_next_day_check CHECK (closes_next_day = (closes <= opens))
);
COMMENT ON TABLE location_opening_hours IS
  'DR-191 (2): opening hours shown to guests only; never used for availability. Scope: organisation_id, location_id.';
CREATE INDEX location_opening_hours_organisation_idx ON location_opening_hours (organisation_id);
ALTER TABLE location_opening_hours ENABLE ROW LEVEL SECURITY;
CREATE POLICY location_opening_hours_tenant_isolation ON location_opening_hours
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

-- migrate:down
DROP TABLE location_opening_hours;

-- migrate:up
-- FEAT-020 — reservation type availability: zones, weekdays and arrival times
-- (handover-003 FEAT-010; register DR-139, DR-151).
--
-- Expand only; nothing existing is rewritten. No rows = no restriction, so
-- every existing type keeps behaving exactly as before.
--   reservation_type_zone — the zones a type may sit in; none = every zone.
--   reservation_type_day  — the weekdays a type may arrive on (ISO 1–7,
--     Monday = 1, the convention of service.weekday), each with an optional
--     arrival window (both ends inclusive); none = every day; a day without a
--     window follows that day's services.
-- Both follow their type: deleting a type (only while no reservation carries
-- it, DR-78 c) deletes its rules. A zone is archived, never deleted, so a
-- rule naming it stays; the RESTRICT is the second lock.
--
-- Editing a rule never touches a reservation (PRODUCT-DECISIONS § 6): the
-- rules are read only when a reservation is created or changed.
-- Backward compatibility: the previous application version never reads the
-- new tables. Locking: new tables only. Deployment order: migration first.

CREATE TABLE reservation_type_zone (
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  reservation_type_id uuid NOT NULL,
  zone_id uuid NOT NULL,
  CONSTRAINT reservation_type_zone_pkey PRIMARY KEY (reservation_type_id, zone_id),
  CONSTRAINT reservation_type_zone_type_fkey FOREIGN KEY (location_id, reservation_type_id)
    REFERENCES reservation_type (location_id, id) ON DELETE CASCADE,
  CONSTRAINT reservation_type_zone_zone_fkey FOREIGN KEY (location_id, zone_id)
    REFERENCES zone (location_id, id) ON DELETE RESTRICT,
  CONSTRAINT reservation_type_zone_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT
);
COMMENT ON TABLE reservation_type_zone IS 'FEAT-020: the zones a reservation type may sit in; no rows = every zone. Scope: organisation_id + location_id.';
CREATE INDEX reservation_type_zone_zone_idx ON reservation_type_zone (location_id, zone_id);
ALTER TABLE reservation_type_zone ENABLE ROW LEVEL SECURITY;
CREATE POLICY reservation_type_zone_tenant_isolation ON reservation_type_zone
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

CREATE TABLE reservation_type_day (
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  reservation_type_id uuid NOT NULL,
  weekday smallint NOT NULL,
  arrival_from time,
  arrival_until time,
  CONSTRAINT reservation_type_day_pkey PRIMARY KEY (reservation_type_id, weekday),
  CONSTRAINT reservation_type_day_type_fkey FOREIGN KEY (location_id, reservation_type_id)
    REFERENCES reservation_type (location_id, id) ON DELETE CASCADE,
  CONSTRAINT reservation_type_day_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_type_day_weekday_check CHECK (weekday BETWEEN 1 AND 7),
  CONSTRAINT reservation_type_day_window_check
    CHECK (arrival_from IS NULL OR arrival_until IS NULL OR arrival_from < arrival_until)
);
COMMENT ON TABLE reservation_type_day IS 'FEAT-020: the weekdays (ISO 1–7, Monday = 1) a reservation type may arrive on, each with an optional arrival window (both ends inclusive; null = the day''s services); no rows = every day. Scope: organisation_id + location_id.';
ALTER TABLE reservation_type_day ENABLE ROW LEVEL SECURITY;
CREATE POLICY reservation_type_day_tenant_isolation ON reservation_type_day
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

COMMENT ON COLUMN reservation.reservation_type_id IS 'The reservation type (decision B13; block B29): one of the location''s types, or null (no type). Since FEAT-020 its zones, weekdays and arrival windows limit new and changed reservations (DR-139); it never changes capacity or duration.';

-- migrate:down
COMMENT ON COLUMN reservation.reservation_type_id IS 'The reservation type (decision B13; block B29): one of the location''s types, or null (no type). Never changes capacity, duration or the table (FEAT-003 P9).';
DROP TABLE IF EXISTS reservation_type_day;
DROP TABLE IF EXISTS reservation_type_zone;

-- migrate:up
-- ZC item 4: reminder_min_days may be 0 ("always"): only the hours window (reminder_hours) counts,
-- so a booking made today for tonight also gets a reminder when it is made before that window.
-- The default (2) is unchanged. The CHECK goes on NOT VALID first and is validated separately, so the
-- full-table check does not run under the ALTER's ACCESS EXCLUSIVE lock (VALIDATE takes SHARE UPDATE EXCLUSIVE).
ALTER TABLE location_reservation_settings
  DROP CONSTRAINT location_reservation_settings_reminder_days_check;
ALTER TABLE location_reservation_settings
  ADD CONSTRAINT location_reservation_settings_reminder_days_check CHECK (reminder_min_days IN (0, 1, 2, 3, 7)) NOT VALID;
ALTER TABLE location_reservation_settings
  VALIDATE CONSTRAINT location_reservation_settings_reminder_days_check;
COMMENT ON COLUMN location_reservation_settings.reminder_min_days IS
  'A reminder goes reminder_hours before arrival only for a booking made at least this many days ahead (DR-74 e); 0 = always, only the hours window counts (ZC item 4).';

-- migrate:down
-- A location on 0 goes back to 1, the nearest rule that existed before.
UPDATE location_reservation_settings SET reminder_min_days = 1 WHERE reminder_min_days = 0;
ALTER TABLE location_reservation_settings
  DROP CONSTRAINT location_reservation_settings_reminder_days_check;
ALTER TABLE location_reservation_settings
  ADD CONSTRAINT location_reservation_settings_reminder_days_check CHECK (reminder_min_days IN (1, 2, 3, 7)) NOT VALID;
ALTER TABLE location_reservation_settings
  VALIDATE CONSTRAINT location_reservation_settings_reminder_days_check;
COMMENT ON COLUMN location_reservation_settings.reminder_min_days IS
  'A reminder goes 24 hours before arrival only for a booking made at least this many days ahead (DR-74 e).';

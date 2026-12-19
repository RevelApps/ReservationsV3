-- migrate:up
-- ZC item 4 (Zenchef: "reminder 4 hours before"): the reminder's lead in hours, next to
-- reminder_min_days. 24 (the default) keeps today's behaviour.
ALTER TABLE location_reservation_settings
  ADD COLUMN reminder_hours integer NOT NULL DEFAULT 24,
  ADD CONSTRAINT location_reservation_settings_reminder_hours_check CHECK (reminder_hours BETWEEN 1 AND 168);
COMMENT ON COLUMN location_reservation_settings.reminder_hours IS
  'The reminder goes this many hours before arrival (ZC item 4; 1-168, default 24), for bookings made reminder_min_days ahead.';

-- migrate:down
ALTER TABLE location_reservation_settings
  DROP CONSTRAINT IF EXISTS location_reservation_settings_reminder_hours_check,
  DROP COLUMN IF EXISTS reminder_hours;

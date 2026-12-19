-- migrate:up
-- ZC item 3 (Zenchef: "change online until 1 hour before"): the guest's online change gets a window of
-- its own, apart from the free-cancellation window. Null = the same as cancel_hours, so nothing changes
-- until a location sets it.
ALTER TABLE location_reservation_settings
  ADD COLUMN change_hours integer,
  ADD CONSTRAINT location_reservation_settings_change_hours_check CHECK (change_hours BETWEEN 0 AND 720);
COMMENT ON COLUMN location_reservation_settings.change_hours IS
  'Guests change online up to and including exactly this many hours before arrival (ZC item 3); null = cancel_hours.';

-- migrate:down
ALTER TABLE location_reservation_settings
  DROP CONSTRAINT IF EXISTS location_reservation_settings_change_hours_check,
  DROP COLUMN IF EXISTS change_hours;

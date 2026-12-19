-- migrate:up
-- ZC item 1 (late cancellation, as Zenchef's "always allow online cancellation"): a location may let
-- guests cancel online after the free-cancellation deadline (cancel_hours). Such a cancellation is
-- marked, never blocked and never charged (decision B19). Off by default: nothing changes until a
-- location switches it on.

ALTER TABLE location_reservation_settings
  ADD COLUMN late_cancel_online boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN location_reservation_settings.late_cancel_online IS
  'Guests may still cancel online after cancel_hours; such a cancellation is marked reservation.cancelled_late. Off by default.';

ALTER TABLE reservation
  ADD COLUMN cancelled_late boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT reservation_cancelled_late_check CHECK (NOT cancelled_late OR booking_status = 'cancelled');
COMMENT ON COLUMN reservation.cancelled_late IS
  'The guest cancelled online after the free-cancellation deadline (late cancellation). Only on a cancelled reservation; cleared when it is restored.';

-- Every path that takes a reservation out of "cancelled" (restore, import, a later status change)
-- clears the mark, so no code path can leave it behind and trip the check.
CREATE FUNCTION app_reservation_clear_cancelled_late() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.booking_status <> 'cancelled' THEN
    NEW.cancelled_late := false;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER reservation_clear_cancelled_late
  BEFORE UPDATE OF booking_status ON reservation
  FOR EACH ROW EXECUTE FUNCTION app_reservation_clear_cancelled_late();

-- migrate:down
DROP TRIGGER IF EXISTS reservation_clear_cancelled_late ON reservation;
DROP FUNCTION IF EXISTS app_reservation_clear_cancelled_late();
ALTER TABLE reservation
  DROP CONSTRAINT IF EXISTS reservation_cancelled_late_check,
  DROP COLUMN IF EXISTS cancelled_late;
ALTER TABLE location_reservation_settings
  DROP COLUMN IF EXISTS late_cancel_online;

-- migrate:up
-- ZC item 1 (late cancellation, as Zenchef's "always allow online cancellation"): a location may let
-- guests cancel online after the free-cancellation deadline (cancel_hours). Such a cancellation is
-- marked, never blocked and never charged (decision B19). Off by default: nothing changes until a
-- location switches it on.
-- Locking: the new columns have a constant default (no table rewrite). The two CHECK constraints are
-- added NOT VALID (no scan while adding) and validated in a separate statement, which itself takes
-- only SHARE UPDATE EXCLUSIVE (the form of 20261124090000). Run in one transaction, the ACCESS
-- EXCLUSIVE lock of the ALTERs is still held until commit, including the validating scan.
-- Deployment order: migration first, then the application.

ALTER TABLE location_reservation_settings
  ADD COLUMN late_cancel_online boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN location_reservation_settings.late_cancel_online IS
  'Guests may still cancel online after cancel_hours; such a cancellation is marked reservation.cancelled_late. Off by default.';

ALTER TABLE reservation
  ADD COLUMN cancelled_late boolean NOT NULL DEFAULT false;
ALTER TABLE reservation
  ADD CONSTRAINT reservation_cancelled_late_check CHECK (NOT cancelled_late OR booking_status = 'cancelled') NOT VALID;
ALTER TABLE reservation VALIDATE CONSTRAINT reservation_cancelled_late_check;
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

-- The guest's late cancellations per location, next to no_shows (staff only; never on a guest page).
-- Kept by a trigger on the mark itself, so every path (guest, staff, restore, import) counts the same,
-- and never below zero.
ALTER TABLE guest_location_data
  ADD COLUMN late_cancellations integer NOT NULL DEFAULT 0;
ALTER TABLE guest_location_data
  ADD CONSTRAINT guest_location_data_late_cancellations_check CHECK (late_cancellations >= 0) NOT VALID;
ALTER TABLE guest_location_data VALIDATE CONSTRAINT guest_location_data_late_cancellations_check;
COMMENT ON COLUMN guest_location_data.late_cancellations IS
  'How often this guest cancelled late at this location (ZC item 1). Staff only.';

CREATE FUNCTION app_reservation_count_cancelled_late() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.cancelled_late AND NEW.guest_id IS NOT NULL THEN
    INSERT INTO public.guest_location_data (guest_id, organisation_id, location_id, late_cancellations)
    VALUES (NEW.guest_id, NEW.organisation_id, NEW.location_id, 1)
    ON CONFLICT (guest_id, location_id)
      DO UPDATE SET late_cancellations = public.guest_location_data.late_cancellations + 1;
  ELSIF NOT NEW.cancelled_late AND OLD.guest_id IS NOT NULL THEN
    UPDATE public.guest_location_data
       SET late_cancellations = GREATEST(late_cancellations - 1, 0)
     WHERE guest_id = OLD.guest_id AND location_id = OLD.location_id;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER reservation_count_cancelled_late
  AFTER UPDATE ON reservation
  FOR EACH ROW WHEN (OLD.cancelled_late IS DISTINCT FROM NEW.cancelled_late)
  EXECUTE FUNCTION app_reservation_count_cancelled_late();

-- migrate:down
DROP TRIGGER IF EXISTS reservation_count_cancelled_late ON reservation;
DROP FUNCTION IF EXISTS app_reservation_count_cancelled_late();
ALTER TABLE guest_location_data
  DROP CONSTRAINT IF EXISTS guest_location_data_late_cancellations_check,
  DROP COLUMN IF EXISTS late_cancellations;
DROP TRIGGER IF EXISTS reservation_clear_cancelled_late ON reservation;
DROP FUNCTION IF EXISTS app_reservation_clear_cancelled_late();
ALTER TABLE reservation
  DROP CONSTRAINT IF EXISTS reservation_cancelled_late_check,
  DROP COLUMN IF EXISTS cancelled_late;
ALTER TABLE location_reservation_settings
  DROP COLUMN IF EXISTS late_cancel_online;

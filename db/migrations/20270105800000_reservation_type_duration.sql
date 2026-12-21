-- migrate:up
-- ZC item 8 — a fixed stay per reservation type (as Zenchef's duration per
-- booking type).
--
-- Expand only.
--   reservation_type.duration_minutes — the stay of a booking with this type
--     when the booking names no length of its own; null = the location's
--     usual stay rule, so every existing type keeps today's behaviour.
--     Existing reservations are never changed.

ALTER TABLE reservation_type
  ADD COLUMN duration_minutes integer;

ALTER TABLE reservation_type
  ADD CONSTRAINT reservation_type_duration_minutes_check
    CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 15 AND 720) NOT VALID;
ALTER TABLE reservation_type
  VALIDATE CONSTRAINT reservation_type_duration_minutes_check;

COMMENT ON COLUMN reservation_type.duration_minutes IS
  'Stay in minutes of a booking with this type when it names none; null = the usual stay rule (ZC item 8).';

-- migrate:down
ALTER TABLE reservation_type
  DROP CONSTRAINT IF EXISTS reservation_type_duration_minutes_check,
  DROP COLUMN IF EXISTS duration_minutes;

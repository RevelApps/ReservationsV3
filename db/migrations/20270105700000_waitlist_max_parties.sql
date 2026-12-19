-- migrate:up
-- ZC item 7 — a limit on the waitlist (as Zenchef's waitlist limit).
--
-- Expand only.
--   location_reservation_settings.waitlist_max_parties — the most open
--     waitlist entries (waiting or offered) one business date may hold; a
--     new entry beyond it is refused (409 WAITLIST_FULL). Null = no limit,
--     so every existing location keeps today's behaviour.

ALTER TABLE location_reservation_settings
  ADD COLUMN waitlist_max_parties integer;

ALTER TABLE location_reservation_settings
  ADD CONSTRAINT location_reservation_settings_waitlist_max_parties_check
    CHECK (waitlist_max_parties IS NULL OR waitlist_max_parties BETWEEN 1 AND 500) NOT VALID;
ALTER TABLE location_reservation_settings
  VALIDATE CONSTRAINT location_reservation_settings_waitlist_max_parties_check;

COMMENT ON COLUMN location_reservation_settings.waitlist_max_parties IS
  'Most open waitlist entries (waiting or offered) per business date; null = no limit (ZC item 7).';

-- migrate:down
ALTER TABLE location_reservation_settings
  DROP CONSTRAINT IF EXISTS location_reservation_settings_waitlist_max_parties_check,
  DROP COLUMN IF EXISTS waitlist_max_parties;

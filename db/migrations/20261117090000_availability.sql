-- migrate:up
-- Block B14 — availability service (CAP-006, the availability part of RES-002;
-- decision T11; register DR-65).
--
-- Expand only.
--   location_reservation_settings — the online booking window (SET-001 in
--     part): the minimum notice before an online arrival (lead time, default
--     60 minutes) and how many days ahead online booking is open (horizon,
--     default 90 days), as in the prototype. Both apply to online bookings
--     only; staff at the counter are not limited (register DR-65). Block B22
--     adds the route and screen.
--   reservation — a read index for the availability cache fingerprint (the
--     latest change per location).

ALTER TABLE location_reservation_settings
  ADD COLUMN lead_minutes integer NOT NULL DEFAULT 60,
  ADD COLUMN horizon_days integer NOT NULL DEFAULT 90,
  ADD CONSTRAINT location_reservation_settings_lead_check CHECK (lead_minutes BETWEEN 0 AND 10080),
  ADD CONSTRAINT location_reservation_settings_horizon_check CHECK (horizon_days BETWEEN 0 AND 730);

COMMENT ON COLUMN location_reservation_settings.lead_minutes IS 'Online only: the minimum minutes between now and the arrival (prototype rules.leadMin; register DR-65).';
COMMENT ON COLUMN location_reservation_settings.horizon_days IS 'Online only: how many days after the location''s today online booking is open (prototype rules.horizon; register DR-65).';

CREATE INDEX reservation_location_updated_idx ON reservation (location_id, updated_at);

-- migrate:down
DROP INDEX IF EXISTS reservation_location_updated_idx;
ALTER TABLE location_reservation_settings
  DROP CONSTRAINT IF EXISTS location_reservation_settings_horizon_check,
  DROP CONSTRAINT IF EXISTS location_reservation_settings_lead_check,
  DROP COLUMN IF EXISTS horizon_days,
  DROP COLUMN IF EXISTS lead_minutes;

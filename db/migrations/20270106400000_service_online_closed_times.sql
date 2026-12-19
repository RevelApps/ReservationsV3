-- migrate:up
-- ZC item 14 (Zenchef "close a slot online"): a week service can close single arrival times for the online
-- channel, every week. Availability leaves those times out of what the booking page offers; the counter, the
-- capacity engine and existing reservations are unchanged. Wall-clock HH:MM, stored sorted without duplicates.
ALTER TABLE service ADD COLUMN online_closed_times text[] NOT NULL DEFAULT '{}';
ALTER TABLE service ADD CONSTRAINT service_online_closed_times_check CHECK (
  cardinality(online_closed_times) <= 96
  AND array_position(online_closed_times, NULL) IS NULL
  AND array_to_string(online_closed_times, ',') ~ '^(([01][0-9]|2[0-3]):[0-5][0-9](,([01][0-9]|2[0-3]):[0-5][0-9])*)?$'
) NOT VALID;
ALTER TABLE service VALIDATE CONSTRAINT service_online_closed_times_check;
COMMENT ON COLUMN service.online_closed_times IS
  'ZC item 14: arrival times (HH:MM, wall clock) the online channel does not offer in this service, every week. Empty = none.';

-- migrate:down
ALTER TABLE service DROP CONSTRAINT IF EXISTS service_online_closed_times_check;
ALTER TABLE service DROP COLUMN IF EXISTS online_closed_times;

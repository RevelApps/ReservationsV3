-- migrate:up
-- DR-191 (B): how a guest books a zone online. `instant` (default): a free
-- table is booked at once, as before. `request`: an online booking whose only
-- possible zones are request zones arrives as a request without a table
-- (whatever the location's group-request switch), which the team confirms
-- onto a table with the full check; a table there is never held, chosen by
-- the server or shown as free online. Staff bookings in a request zone are
-- confirmed at once (staff are the approver).
--
-- Expand only: a new column with a default, so every existing zone stays
-- `instant` and nothing changes. Backward compatibility: the previous
-- application version never reads it. Locking: a metadata-only ADD COLUMN
-- with a constant default. Deployment order: migration first. Down drops
-- the column and with it the request zones (they become instant again).
ALTER TABLE zone ADD COLUMN booking_mode text NOT NULL DEFAULT 'instant';
ALTER TABLE zone ADD CONSTRAINT zone_booking_mode_check CHECK (booking_mode IN ('instant', 'request'));
COMMENT ON COLUMN zone.booking_mode IS
  'DR-191 (B): instant = online books a free table at once; request = online bookings arrive as requests without a table; staff bookings are confirmed at once.';

-- migrate:down
ALTER TABLE zone DROP CONSTRAINT zone_booking_mode_check;
ALTER TABLE zone DROP COLUMN booking_mode;

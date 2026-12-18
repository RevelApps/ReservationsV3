-- migrate:up
-- DR-191 (NM): a booking staff re-enter from another system (the guest already
-- has its confirmation there) is created without planning anything for the
-- guest: no confirmation, request_received or reminder. `transferred` keeps
-- that choice on the reservation, so the detail can say no confirmation was
-- sent and staff can resend it on purpose. Later changes and cancellations
-- follow the normal rules.
--
-- Expand only: a column with a constant default (metadata-only ADD COLUMN in
-- PostgreSQL 11+); every existing reservation is `false`, as before. The
-- previous application version never reads it. Deployment order: migration
-- first. Down drops the column (the mark is lost; nothing else changes).
ALTER TABLE reservation ADD COLUMN transferred boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN reservation.transferred IS 'DR-191 (NM): created by staff with notifyGuest=false; no confirmation or reminder was planned at creation.';

-- migrate:down
ALTER TABLE reservation DROP COLUMN transferred;

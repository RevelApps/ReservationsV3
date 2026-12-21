-- migrate:up
-- ZC item 3 (Codex): with a change window shorter than the free-cancellation window, a guest could move
-- the booking after the cancellation deadline had passed and then cancel for free, because the deadline
-- was counted again from the new arrival. The deadline that had already passed at a guest's move is kept
-- here; the guest's online cancellation deadline never goes past it. Null = cancel_hours before arrival.
ALTER TABLE reservation
  ADD COLUMN guest_cancel_until timestamptz;
COMMENT ON COLUMN reservation.guest_cancel_until IS
  'The free-cancellation deadline that had passed when the guest moved the booking online (ZC item 3); the online cancellation deadline never goes past it. Null = cancel_hours before arrival.';

-- migrate:down
ALTER TABLE reservation
  DROP COLUMN IF EXISTS guest_cancel_until;

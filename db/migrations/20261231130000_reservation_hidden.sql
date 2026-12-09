-- migrate:up
-- FEAT-024 P5 (register DR-161 e): "Delete" in the reservation editor cancels
-- the reservation and hides it from the planner and the day lists; the
-- reservation, its history and its audit records stay (nothing is deleted).
-- Expand only: one nullable column, no rewrite; old rows are visible.

ALTER TABLE reservation ADD COLUMN hidden_at timestamptz;
COMMENT ON COLUMN reservation.hidden_at IS 'FEAT-024 P5: set by "Delete" (always cancelled first); null = shown in the day lists.';

-- migrate:down
ALTER TABLE reservation DROP COLUMN hidden_at;

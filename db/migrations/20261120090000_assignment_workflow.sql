-- migrate:up
-- Block B18 — the table assignment workflow (TABLE-004..007, RES-008;
-- ADR 0004; register DR-71).
--
-- Expand only.
--   table_assignment — who locked an assignment and when. The lock flag, the
--     state (provisional|final), the origin (the build plan's "assigned_by")
--     and the history rows (created_at / deactivated_at as valid_from /
--     valid_to) exist since block B12 (DR-71 interpretation 1). A locked
--     assignment is final; staff unlock it before moving it.
--   location_reservation_settings — walk-ins on or off (prototype
--     rules.walkins; default on). The screen arrives in block B22.

ALTER TABLE table_assignment
  ADD COLUMN locked_by uuid,
  ADD COLUMN locked_at timestamptz,
  ADD CONSTRAINT table_assignment_locked_check CHECK (locked = (locked_at IS NOT NULL)),
  ADD CONSTRAINT table_assignment_locked_final_check CHECK (NOT locked OR state = 'final');

COMMENT ON COLUMN table_assignment.locked_by IS 'Staff member who locked the assignment (block B18); null when unlocked.';
COMMENT ON COLUMN table_assignment.locked_at IS 'When the assignment was locked (block B18); filled exactly when locked.';

ALTER TABLE location_reservation_settings
  ADD COLUMN walkins_enabled boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN location_reservation_settings.walkins_enabled IS 'Walk-ins can be registered (prototype rules.walkins; block B18).';

-- migrate:down
ALTER TABLE location_reservation_settings
  DROP COLUMN IF EXISTS walkins_enabled;
ALTER TABLE table_assignment
  DROP CONSTRAINT IF EXISTS table_assignment_locked_final_check,
  DROP CONSTRAINT IF EXISTS table_assignment_locked_check,
  DROP COLUMN IF EXISTS locked_at,
  DROP COLUMN IF EXISTS locked_by;

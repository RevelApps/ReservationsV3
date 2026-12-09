-- FEAT-024 P11 (prototype v48 `staffToggle`; register DR-161 ah): a staff
-- member's access at a location can be switched off and on again. A
-- suspended membership grants nothing (every access check reads
-- status = 'active'), its sessions end, and the history stays. Revoking
-- (Delete) is unchanged.
--
-- Reversible: down refuses while a membership is suspended (turning it back
-- into 'active' would give access back without anyone deciding so), then
-- restores the original status check and drops the columns.

-- migrate:up
ALTER TABLE membership
  ADD COLUMN suspended_at timestamptz,
  ADD COLUMN suspended_by uuid,
  ADD CONSTRAINT membership_suspended_by_fkey FOREIGN KEY (suspended_by) REFERENCES user_ (id) ON DELETE RESTRICT;
CREATE INDEX membership_suspended_by_idx ON membership (suspended_by) WHERE suspended_by IS NOT NULL;
ALTER TABLE membership DROP CONSTRAINT membership_status_check;
ALTER TABLE membership ADD CONSTRAINT membership_status_check CHECK (
  (status = 'invited' AND invited_at IS NOT NULL AND accepted_at IS NULL AND revoked_at IS NULL AND suspended_at IS NULL)
  OR (status = 'active' AND accepted_at IS NOT NULL AND revoked_at IS NULL AND suspended_at IS NULL)
  OR (status = 'suspended' AND accepted_at IS NOT NULL AND revoked_at IS NULL AND suspended_at IS NOT NULL)
  OR (status = 'revoked' AND revoked_at IS NOT NULL));
COMMENT ON COLUMN membership.suspended_at IS
  'FEAT-024 P11: when access was switched off (status suspended); cleared when it is switched on again (DR-161 ah).';

-- migrate:down
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM membership WHERE status = 'suspended') THEN
    RAISE EXCEPTION 'suspended memberships exist; switch them on or revoke them before rolling back';
  END IF;
END $$;
ALTER TABLE membership DROP CONSTRAINT membership_status_check;
UPDATE membership SET suspended_at = NULL, suspended_by = NULL WHERE suspended_at IS NOT NULL;
ALTER TABLE membership ADD CONSTRAINT membership_status_check CHECK (
  (status = 'invited' AND invited_at IS NOT NULL AND accepted_at IS NULL AND revoked_at IS NULL)
  OR (status = 'active' AND accepted_at IS NOT NULL AND revoked_at IS NULL)
  OR (status = 'revoked' AND revoked_at IS NOT NULL));
DROP INDEX IF EXISTS membership_suspended_by_idx;
ALTER TABLE membership DROP COLUMN suspended_by, DROP COLUMN suspended_at;

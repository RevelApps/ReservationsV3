-- DR-187 (review 2026-12-19): the rollback of an import whose profile stays
-- live (changed meanwhile, or another reservation points at it) withdraws the
-- consent that import recorded: a new consent event, granted = false, with the
-- source `import_rollback`. Expand-only: the source check allows one more value.

-- migrate:up
ALTER TABLE consent_event DROP CONSTRAINT consent_event_source_check;
ALTER TABLE consent_event ADD CONSTRAINT consent_event_source_check
  CHECK (source IN ('staff', 'booking', 'import', 'guest', 'unsubscribe', 'import_rollback')) NOT VALID;
ALTER TABLE consent_event VALIDATE CONSTRAINT consent_event_source_check;

-- migrate:down
-- Reason (MIGRATION-STANDARD): the old check has no `import_rollback`; the withdrawal stays (granted = false) and is
-- relabelled `import`, the process that made it. Nothing is deleted from the consent history.
ALTER TABLE consent_event DROP CONSTRAINT consent_event_source_check;
UPDATE consent_event SET source = 'import' WHERE source = 'import_rollback';
ALTER TABLE consent_event ADD CONSTRAINT consent_event_source_check
  CHECK (source IN ('staff', 'booking', 'import', 'guest', 'unsubscribe'));

-- DR-194 (j), Codex round 2 on import-complete, point 2 (the lead, 2026-12-20):
-- a consent is given for a contact. When staff change a guest's email address
-- or phone number, the marketing consent of that channel that is in force is
-- withdrawn in the same transaction: a new event with the source
-- `contact_changed` (`marketing` for an email, `marketing_sms` for a phone).
-- No new column. Expand-only: the source check of consent_event allows one
-- more value.

-- migrate:up
ALTER TABLE consent_event DROP CONSTRAINT consent_event_source_check;
ALTER TABLE consent_event ADD CONSTRAINT consent_event_source_check
  CHECK (source IN ('staff', 'booking', 'import', 'guest', 'unsubscribe', 'import_rollback', 'contact_changed'))
  NOT VALID;
ALTER TABLE consent_event VALIDATE CONSTRAINT consent_event_source_check;

-- migrate:down
-- Reason (MIGRATION-STANDARD): the old check has no `contact_changed`; the withdrawal stays (granted = false) and is
-- labelled `staff`, the person whose change made it.
ALTER TABLE consent_event DROP CONSTRAINT consent_event_source_check;
UPDATE consent_event SET source = 'staff' WHERE source = 'contact_changed';
ALTER TABLE consent_event ADD CONSTRAINT consent_event_source_check
  CHECK (source IN ('staff', 'booking', 'import', 'guest', 'unsubscribe', 'import_rollback'));

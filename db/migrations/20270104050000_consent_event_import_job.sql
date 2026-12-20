-- DR-187 (review 2026-12-19): an import's consent event names the import job
-- that wrote it. The rollback of an import withdraws only the consent of its
-- own job (import_job_id = the job), never a consent that staff recorded with
-- the source `import` through the consent route, nor one of another import.
-- The rollback's withdrawal (source `import_rollback`) names the job as well.
-- Until now the job was named in the event's audit record only (it still is).
-- Expand-only: a nullable column, empty for every existing row and for every
-- event that is not an import's; no foreign key, so an import job never needs
-- the consent history to change (consent events are never changed).

-- migrate:up
ALTER TABLE consent_event ADD COLUMN import_job_id uuid;
ALTER TABLE consent_event ADD CONSTRAINT consent_event_import_job_check
  CHECK (import_job_id IS NULL OR source IN ('import', 'import_rollback')) NOT VALID;
ALTER TABLE consent_event VALIDATE CONSTRAINT consent_event_import_job_check;
COMMENT ON COLUMN consent_event.import_job_id IS
  'DR-187: the import job that wrote this event (source import or import_rollback); null for every other event.';

-- migrate:down
-- Reason (MIGRATION-STANDARD): the column goes; each import event keeps the job id in its audit record
-- (guest.consent_granted, guest.consent_withdrawn). The consent events themselves stay.
ALTER TABLE consent_event DROP CONSTRAINT consent_event_import_job_check;
ALTER TABLE consent_event DROP COLUMN import_job_id;

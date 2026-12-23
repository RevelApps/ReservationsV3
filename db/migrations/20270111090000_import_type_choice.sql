-- FEAT-039 (DR-199): a printed service list does not say which reservation type
-- a booking has. Staff choose it for the whole list before the dry run; the
-- commit gives it to every reservation it creates, so a rollback still finds
-- them unchanged. Expand-only: one nullable column; the previous application
-- version ignores it.

-- migrate:up
ALTER TABLE import_job ADD COLUMN type_choice_json jsonb;
ALTER TABLE import_job ADD CONSTRAINT import_job_type_choice_check
  CHECK (type_choice_json IS NULL OR jsonb_typeof(type_choice_json) = 'object');
COMMENT ON COLUMN import_job.type_choice_json IS
  'FEAT-039: the reservation types for arrivals before and from a time (splitAt, beforeTypeId, fromTypeId); null = none.';

-- migrate:down
-- Reason (MIGRATION-STANDARD): the choice did not exist before; imported reservations keep their type.
ALTER TABLE import_job DROP COLUMN type_choice_json;

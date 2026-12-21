-- DR-194, Codex delta on cf2ee44a, points 1 to 3: anonymising a guest erases
-- the values of its import rows (eraseGuestTraces). The job keeps its source
-- file, so a new analysis or dry run would read the guest again. The job is
-- marked erased when one of its rows is redacted: every later analysis, dry
-- run, decision, commit and resume of it is refused (409 IMPORT_SOURCE_ERASED);
-- a new upload is allowed. Expand-only: one nullable column; the previous
-- application version ignores it.

-- migrate:up
ALTER TABLE import_job ADD COLUMN erased_at timestamptz;
COMMENT ON COLUMN import_job.erased_at IS
  'DR-194: when anonymising a guest erased rows of this job; the job then reads its source never again.';

-- migrate:down
-- Reason (MIGRATION-STANDARD): the marker did not exist before; the erased rows stay erased.
ALTER TABLE import_job DROP COLUMN erased_at;

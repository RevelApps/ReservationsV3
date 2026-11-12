-- Block B01 — dbmate bootstrap (docs/engineering/MIGRATION-STANDARD.md).
-- Forward: no schema change. Applying it makes dbmate create its own
--   schema_migrations table, so every later migration has a baseline.
-- Backward compatibility: nothing exists before it. Rollback: reverting
--   removes only this entry from schema_migrations. Data volume, locking,
--   indexes, constraints: none. Deployment order: first migration ever.
-- Recoverability: idempotent; safe to re-run.

-- migrate:up
SELECT 1;

-- migrate:down
SELECT 1;

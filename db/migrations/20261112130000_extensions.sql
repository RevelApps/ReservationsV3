-- Block B03 — extensions (docs/engineering/MIGRATION-STANDARD.md).
-- Forward: btree_gist (exclusion constraints on table occupancy,
--   docs/architecture/CONCURRENCY-AND-TIME.md) and citext (case-insensitive
--   email, docs/database/DATA-MODEL.md). Both are trusted extensions: the
--   database owner (the migration role) may create them without superuser.
-- Backward compatibility: additive; nothing uses them yet.
-- Rollback: dropped again; fails visibly if any object still depends on them.
-- Data volume, locking: none. Indexes, constraints: none yet.
-- Deployment order: before every migration that uses gist or citext.
-- Recoverability: IF NOT EXISTS / IF EXISTS — safe to re-run.

-- migrate:up
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;

-- migrate:down
DROP EXTENSION IF EXISTS citext;
DROP EXTENSION IF EXISTS btree_gist;

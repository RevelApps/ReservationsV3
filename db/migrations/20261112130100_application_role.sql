-- Block B03 — the application role (docs/engineering/MIGRATION-STANDARD.md § Tooling).
-- Forward: two roles. The MIGRATION role is the login that runs dbmate
--   (DATABASE_MIGRATION_URL); it owns every object and is the only role with
--   DDL. The APPLICATION role `guestit_app` is a NOLOGIN group role with data
--   access only: no DDL, no TRUNCATE, no superuser, no RLS bypass. Login roles
--   for api and worker (DATABASE_URL) are created by operations and granted
--   membership: GRANT guestit_app TO <login>. Because the application never
--   owns a table, row-level security always applies to it.
--   Tables, sequences and functions created later BY THE MIGRATION ROLE get
--   their privileges automatically (default privileges); audit tables revoke
--   UPDATE and DELETE again in their own migration (block B07).
-- Backward compatibility: additive; the running application does not depend on it.
-- Rollback: privileges revoked; the role is dropped unless another database in
--   the same cluster still uses it (roles are cluster-wide), which is reported
--   as a NOTICE and leaves the role in place.
-- Data volume, locking: none. Indexes, constraints: none.
-- Deployment order: before any table migration.
-- Recoverability: idempotent; an existing role with dangerous attributes makes
--   the migration fail visibly instead of being changed silently.

-- migrate:up
DO $$
DECLARE
  existing pg_roles%ROWTYPE;
BEGIN
  SELECT * INTO existing FROM pg_roles WHERE rolname = 'guestit_app';
  IF NOT FOUND THEN
    BEGIN
      CREATE ROLE guestit_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    EXCEPTION WHEN duplicate_object OR unique_violation THEN
      -- Created at the same moment by a migration of another database in this cluster.
      SELECT * INTO existing FROM pg_roles WHERE rolname = 'guestit_app';
    END;
  END IF;
  IF existing.rolname IS NOT NULL AND (existing.rolsuper OR existing.rolcreatedb OR existing.rolcreaterole
        OR existing.rolreplication OR existing.rolbypassrls OR existing.rolcanlogin) THEN
    RAISE EXCEPTION 'role guestit_app exists with privileged attributes or LOGIN; fix it by hand before migrating';
  END IF;
END
$$;

-- Database: only members of guestit_app (and the owner) may connect; no
-- temporary tables for the application (they are DDL).
DO $$
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO guestit_app', current_database());
END
$$;

-- Schema: use, never create. (PostgreSQL 15+ already denies CREATE to PUBLIC;
-- stated explicitly so the rule does not depend on the server default.)
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO guestit_app;

-- Objects the migration role creates from now on.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO guestit_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO guestit_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO guestit_app;

-- dbmate's bookkeeping is never application data.
REVOKE ALL ON TABLE schema_migrations FROM guestit_app;

-- migrate:down
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM guestit_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE USAGE, SELECT ON SEQUENCES FROM guestit_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM guestit_app;
REVOKE USAGE ON SCHEMA public FROM guestit_app;

DO $$
BEGIN
  EXECUTE format('REVOKE CONNECT ON DATABASE %I FROM guestit_app', current_database());
  -- Restore PostgreSQL's defaults for PUBLIC.
  EXECUTE format('GRANT CONNECT, TEMPORARY ON DATABASE %I TO PUBLIC', current_database());
END
$$;

DO $$
BEGIN
  DROP ROLE guestit_app;
EXCEPTION WHEN dependent_objects_still_exist THEN
  RAISE NOTICE 'role guestit_app is still used by another database in this cluster; left in place';
END
$$;

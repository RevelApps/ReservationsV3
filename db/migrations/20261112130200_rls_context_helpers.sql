-- Block B03 — row-level-security context helpers
-- (docs/multistore/MULTI-TENANT-ARCHITECTURE.md § Enforcing isolation, lock 3).
-- Forward: two functions that read the request scope the API sets per
--   transaction with SET LOCAL semantics (apps/api/src/database/tenant-context.ts):
--   app.organisation_id and app.location_id. Unset or empty → NULL, so a
--   policy such as `organisation_id = app_current_organisation_id()` matches
--   no row: a missing context fails closed. A value that is not a UUID raises
--   an error instead of matching anything. Policies arrive with the tenant
--   tables (block B04).
-- Backward compatibility: additive. Rollback: functions dropped; fails visibly
--   if a policy still uses them.
-- Data volume, locking, indexes, constraints: none.
-- Deployment order: before the first table with a tenant policy.
-- Recoverability: CREATE OR REPLACE / DROP IF EXISTS — safe to re-run.

-- migrate:up
CREATE OR REPLACE FUNCTION app_current_organisation_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('app.organisation_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app_current_location_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('app.location_id', true), '')::uuid $$;

COMMENT ON FUNCTION app_current_organisation_id() IS
  'Organisation of the current transaction (app.organisation_id), NULL when unset. Used by RLS policies.';
COMMENT ON FUNCTION app_current_location_id() IS
  'Location of the current transaction (app.location_id), NULL when unset. Used by RLS policies.';

REVOKE ALL ON FUNCTION app_current_organisation_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_current_location_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_current_organisation_id() TO guestit_app;
GRANT EXECUTE ON FUNCTION app_current_location_id() TO guestit_app;

-- migrate:down
DROP FUNCTION IF EXISTS app_current_location_id();
DROP FUNCTION IF EXISTS app_current_organisation_id();

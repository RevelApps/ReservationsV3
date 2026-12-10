-- FEAT-024 P10 (prototype v48 `SCR.setup`; register DR-161 ad): the five
-- setup steps of a location, kept on the server instead of in one browser.
--
-- Three steps are worked out from the location's own data (tables, opening
-- hours, staff); this table holds the marks for the two steps that only the
-- restaurant can judge — the booking widget placed on its site and the
-- e-mails checked — as the prototype's "Mark as done". A mark is never
-- removed (the prototype has no undo either).
--
-- Reversible: down drops the table.

-- migrate:up
CREATE TABLE location_setup_step (
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  step text NOT NULL,
  done_at timestamptz NOT NULL,
  done_by uuid,
  CONSTRAINT location_setup_step_pkey PRIMARY KEY (location_id, step),
  CONSTRAINT location_setup_step_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT location_setup_step_done_by_fkey FOREIGN KEY (done_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT location_setup_step_step_check CHECK (step IN ('widget', 'emails'))
);
COMMENT ON TABLE location_setup_step IS
  'FEAT-024 P10: the setup steps a restaurant marked as done by hand (DR-161 ad). Scope: organisation_id, location_id.';
CREATE INDEX location_setup_step_organisation_idx ON location_setup_step (organisation_id);
CREATE INDEX location_setup_step_done_by_idx ON location_setup_step (done_by) WHERE done_by IS NOT NULL;
ALTER TABLE location_setup_step ENABLE ROW LEVEL SECURITY;
CREATE POLICY location_setup_step_tenant_isolation ON location_setup_step
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON location_setup_step FROM guestit_app;

-- migrate:down
DROP TABLE IF EXISTS location_setup_step;

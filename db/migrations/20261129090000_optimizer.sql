-- migrate:up
-- Block B19 — optimizer: scoring and atomic plan (OPT-002, OPT-003, OPT-004,
-- OPT-011; decision B11 advice only; ADR 0005; register DR-85).
--
-- Expand only; existing rows keep their meaning.
--   organisation_optimizer_config — the organisation's defaults (HQ): the
--     score weights and the cutoff (DR-85 a, b). One row per organisation,
--     created on the first change; without a row the built-in defaults apply.
--   location_optimizer_config — a location's explicit overrides: weights as
--     one set and the cutoff, each null = from HQ (the B22a inheritance
--     pattern; never copied values).
--   reservation.required_attributes / preferred_attributes — the table
--     attributes a reservation asked for (DATA-MODEL § optimizer): the hard
--     ones (wheelchair) restrict every later re-validation, the soft ones
--     (window, quiet) are a preference in the score. Existing rows: none.
--   table_assignment.plan_id / optimizer_version — an assignment written by
--     applying an optimizer plan names the plan and the optimizer version it
--     came from (origin `optimizer`, and only then).
-- Backward compatibility: the previous application version never reads the
-- new columns; their defaults keep its inserts valid. Locking: reservation
-- and table_assignment take a brief ACCESS EXCLUSIVE lock to add columns with
-- constant defaults (no rewrite). Reversible: down drops the new objects.

CREATE TABLE organisation_optimizer_config (
  organisation_id uuid NOT NULL,
  weights jsonb NOT NULL,
  cutoff_minutes integer NOT NULL DEFAULT 120,
  version integer NOT NULL DEFAULT 1,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organisation_optimizer_config_pkey PRIMARY KEY (organisation_id),
  CONSTRAINT organisation_optimizer_config_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT organisation_optimizer_config_weights_check CHECK (jsonb_typeof(weights) = 'object'),
  CONSTRAINT organisation_optimizer_config_cutoff_check CHECK (cutoff_minutes BETWEEN 0 AND 1440),
  CONSTRAINT organisation_optimizer_config_version_check CHECK (version >= 1)
);
COMMENT ON TABLE organisation_optimizer_config IS 'The organisation''s optimizer defaults (HQ; OPT-011; block B19; DR-85): score weights per component and the cutoff in minutes before the service starts. Advice only (decision B11). Scope: organisation_id.';
CREATE TRIGGER organisation_optimizer_config_set_updated_at BEFORE UPDATE ON organisation_optimizer_config
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE organisation_optimizer_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY organisation_optimizer_config_tenant_isolation ON organisation_optimizer_config
  USING (organisation_id = app_current_organisation_id())
  WITH CHECK (organisation_id = app_current_organisation_id());
REVOKE DELETE ON organisation_optimizer_config FROM guestit_app;

CREATE TABLE location_optimizer_config (
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  weights jsonb,
  cutoff_minutes integer,
  version integer NOT NULL DEFAULT 1,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT location_optimizer_config_pkey PRIMARY KEY (location_id),
  CONSTRAINT location_optimizer_config_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT location_optimizer_config_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT location_optimizer_config_weights_check CHECK (weights IS NULL OR jsonb_typeof(weights) = 'object'),
  CONSTRAINT location_optimizer_config_cutoff_check CHECK (cutoff_minutes IS NULL OR cutoff_minutes BETWEEN 0 AND 1440),
  CONSTRAINT location_optimizer_config_version_check CHECK (version >= 1)
);
COMMENT ON TABLE location_optimizer_config IS 'A location''s optimizer overrides (OPT-011; block B19; DR-85): weights as one set and the cutoff, each null = from HQ. Scope: organisation_id + location_id.';
CREATE TRIGGER location_optimizer_config_set_updated_at BEFORE UPDATE ON location_optimizer_config
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE location_optimizer_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY location_optimizer_config_tenant_isolation ON location_optimizer_config
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON location_optimizer_config FROM guestit_app;

ALTER TABLE reservation
  ADD COLUMN required_attributes text[] NOT NULL DEFAULT '{}',
  ADD COLUMN preferred_attributes text[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT reservation_required_attributes_check
    CHECK (required_attributes <@ ARRAY['window', 'wheelchair', 'quiet']::text[]),
  ADD CONSTRAINT reservation_preferred_attributes_check
    CHECK (preferred_attributes <@ ARRAY['window', 'wheelchair', 'quiet']::text[]);
COMMENT ON COLUMN reservation.required_attributes IS 'Table attributes the reservation requires (block B19): the hard ones (wheelchair) restrict every re-validation, including an optimizer plan.';
COMMENT ON COLUMN reservation.preferred_attributes IS 'Table attributes the guest would like (block B19): a preference in the optimizer score (guestPreference), never a restriction.';

ALTER TABLE table_assignment
  ADD COLUMN plan_id uuid,
  ADD COLUMN optimizer_version text,
  ADD CONSTRAINT table_assignment_plan_check
    CHECK ((origin = 'optimizer') = (plan_id IS NOT NULL AND optimizer_version IS NOT NULL));
COMMENT ON COLUMN table_assignment.plan_id IS 'The optimizer plan a staff member applied to write this assignment (block B19); set exactly when origin is optimizer.';
COMMENT ON COLUMN table_assignment.optimizer_version IS 'The optimizer version that computed the plan (block B19; acceptance 1: same input and version, same plan).';

-- migrate:down
ALTER TABLE table_assignment
  DROP CONSTRAINT IF EXISTS table_assignment_plan_check,
  DROP COLUMN IF EXISTS optimizer_version,
  DROP COLUMN IF EXISTS plan_id;
ALTER TABLE reservation
  DROP CONSTRAINT IF EXISTS reservation_preferred_attributes_check,
  DROP CONSTRAINT IF EXISTS reservation_required_attributes_check,
  DROP COLUMN IF EXISTS preferred_attributes,
  DROP COLUMN IF EXISTS required_attributes;
DROP TABLE IF EXISTS location_optimizer_config;
DROP TABLE IF EXISTS organisation_optimizer_config;

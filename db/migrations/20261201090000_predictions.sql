-- migrate:up
-- Block B21b — optimizer KPIs and predictions (OPT-010, PRED-001..005;
-- TABLE-OPTIMIZATION-ARCHITECTURE § 3, § 9; registers DR-21, DR-88 c, DR-89).
--
-- Expand only; existing rows keep their meaning.
--   prediction — the advisory predictions recorded for a reservation (stay,
--     no-show, cancellation) when it is booked or its party or time changes,
--     so they can later be compared with what happened (PRED-005
--     calibration). Append-only: the application inserts and never updates
--     or deletes. Holds ids and numbers only, no personal data. The
--     reservation id is not a foreign key (like the decision log), so the row
--     outlives an anonymised guest. `source` is model, baseline or default;
--     every row names its model version.
--   availability_demand — per location, business date and party size: how
--     many online availability requests there were and how many found no
--     time (rejected demand, DR-88 c). Counters only; no guest data.
-- Backward compatibility: new tables only; the previous application version
-- never reads them. Locking: none on existing tables. Reversible: down drops them.

CREATE TABLE prediction (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  kind text NOT NULL,
  subject_type text NOT NULL DEFAULT 'reservation',
  subject_id uuid NOT NULL,
  -- The inputs the prediction was made for, so a later change records a new one.
  party_size integer NOT NULL,
  start_at timestamptz NOT NULL,
  -- Minutes from the prediction to the arrival.
  horizon_minutes integer NOT NULL,
  value numeric(10, 4) NOT NULL,
  interval_low numeric(10, 4),
  interval_high numeric(10, 4),
  samples integer NOT NULL DEFAULT 0,
  model_version text NOT NULL,
  source text NOT NULL,
  created_at timestamptz NOT NULL,
  CONSTRAINT prediction_pkey PRIMARY KEY (id),
  CONSTRAINT prediction_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT prediction_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT prediction_kind_check CHECK (kind IN ('duration', 'demand', 'no_show', 'cancellation')),
  CONSTRAINT prediction_subject_type_check CHECK (subject_type = 'reservation'),
  CONSTRAINT prediction_source_check CHECK (source IN ('model', 'baseline', 'default')),
  CONSTRAINT prediction_value_check CHECK (
    (kind IN ('no_show', 'cancellation') AND value BETWEEN 0 AND 1)
    OR (kind = 'duration' AND value > 0 AND value <= 1440)
    OR (kind = 'demand' AND value >= 0)
  ),
  CONSTRAINT prediction_interval_check CHECK (
    (interval_low IS NULL AND interval_high IS NULL)
    OR (interval_low IS NOT NULL AND interval_high IS NOT NULL AND interval_low <= value AND value <= interval_high)
  ),
  CONSTRAINT prediction_party_size_check CHECK (party_size BETWEEN 1 AND 500),
  CONSTRAINT prediction_samples_check CHECK (samples >= 0),
  CONSTRAINT prediction_model_version_check CHECK (length(model_version) BETWEEN 1 AND 40)
);
COMMENT ON TABLE prediction IS 'Advisory predictions recorded per reservation (stay, no-show, cancellation; PRED-001..005; block B21b; DR-89): never a hard block, never changes a booking. Append-only; ids and numbers only. Scope: organisation_id + location_id.';
CREATE INDEX prediction_subject_idx ON prediction (subject_id, kind, created_at);
CREATE INDEX prediction_location_start_idx ON prediction (location_id, start_at);
ALTER TABLE prediction ENABLE ROW LEVEL SECURITY;
CREATE POLICY prediction_tenant_isolation ON prediction
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE UPDATE, DELETE ON prediction FROM guestit_app;

CREATE TABLE availability_demand (
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  business_date date NOT NULL,
  party_size integer NOT NULL,
  requests integer NOT NULL DEFAULT 0,
  rejected integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL,
  CONSTRAINT availability_demand_pkey PRIMARY KEY (location_id, business_date, party_size),
  CONSTRAINT availability_demand_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT availability_demand_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT availability_demand_party_size_check CHECK (party_size BETWEEN 1 AND 500),
  CONSTRAINT availability_demand_counts_check CHECK (requests >= 0 AND rejected BETWEEN 0 AND requests)
);
COMMENT ON TABLE availability_demand IS 'Online availability requests and the ones that found no time, per location, business date and party size (rejected demand, OPT-010; block B21b; DR-88 c). Counters only. Scope: organisation_id + location_id.';
ALTER TABLE availability_demand ENABLE ROW LEVEL SECURITY;
CREATE POLICY availability_demand_tenant_isolation ON availability_demand
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON availability_demand FROM guestit_app;

-- migrate:down
DROP TABLE IF EXISTS availability_demand;
DROP TABLE IF EXISTS prediction;

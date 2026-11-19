-- migrate:up
-- Block B33 — Google Reservations, phase 1 (GGL-001; FEAT-009 § 6.4 with its
-- v2.0 update; decisions B14, B17; registers DR-05, DR-96, DR-97; ADR 0011).
--
-- Expand only; nothing existing is dropped or rewritten, and no row is
-- backfilled.
--   google_integration — 0..1 per location, created on the first save from
--     the Google page. No row means Google is active with nothing recorded.
--     The status is derived when read (P3), never stored. The partner columns
--     of FEAT-009 § 6.4 (opt-in, match status) are phase 2 and not added
--     (DR-97 b). `last_check_*` records only when the owner last ran the link
--     check (DR-97 a: an internal check, no outgoing call).
--   reservation.source_detail is unchanged: a Google-link booking stores
--     `link` (DR-96); rows from block B37 with `google` are read as `link`.
--   reservation_google_link_idx — the evidence and the channel report read
--     the location's Google bookings.
--
-- 1. Tenant scope: organisation_id + location_id, row-level security as every
--    tenant table; the API scopes first (three locks).
-- 2. Personal data: the restaurant's own public listing data only (name,
--    address, phone of the business); no guest data.
-- 3. Reversible: the down section drops the table and the index.
-- 4. Deployment order: migration before the code that uses it.
CREATE TABLE google_integration (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'active',
  link_added_at timestamptz,
  link_added_by uuid,
  place_id text,
  maps_url text,
  match_name text,
  match_street text,
  match_postcode text,
  match_locality text,
  match_phone text,
  last_check_at timestamptz,
  last_check_ok boolean,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT google_integration_pkey PRIMARY KEY (id),
  CONSTRAINT google_integration_location_key UNIQUE (location_id),
  CONSTRAINT google_integration_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT google_integration_organisation_fkey FOREIGN KEY (organisation_id)
    REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT google_integration_link_added_by_fkey FOREIGN KEY (link_added_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT google_integration_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT google_integration_state_check CHECK (state IN ('active', 'paused', 'off')),
  CONSTRAINT google_integration_place_id_check CHECK (place_id IS NULL
    OR (place_id ~ '^[A-Za-z0-9_-]+$' AND length(place_id) BETWEEN 10 AND 300)),
  CONSTRAINT google_integration_maps_url_check CHECK (maps_url IS NULL OR (maps_url ~ '^https://' AND length(maps_url) <= 500)),
  CONSTRAINT google_integration_match_check CHECK (
    (match_name IS NULL OR length(match_name) <= 200)
    AND (match_street IS NULL OR length(match_street) <= 200)
    AND (match_postcode IS NULL OR length(match_postcode) <= 20)
    AND (match_locality IS NULL OR length(match_locality) <= 100)
    AND (match_phone IS NULL OR length(match_phone) <= 32)),
  CONSTRAINT google_integration_check_check CHECK ((last_check_at IS NULL) = (last_check_ok IS NULL)),
  CONSTRAINT google_integration_version_check CHECK (version >= 1)
);
COMMENT ON TABLE google_integration IS 'Google Reservations per location (FEAT-009 phase 1; block B33; ADR 0011): the owner''s choice (active, paused, off), "I added the link", and the listing data for the owner''s own check. The status is derived when read, never stored (P3). No row = active, nothing recorded. Scope: organisation_id + location_id.';
COMMENT ON COLUMN google_integration.state IS 'paused and off both stop Google-tagged bookings server-side and show the phone number to Google visitors (P4); the plain booking link keeps working.';
COMMENT ON COLUMN google_integration.last_check_ok IS 'Result of the last link check the owner ran (DR-97 a): an internal check of slug, booking page and online bookability; no outgoing call.';
CREATE TRIGGER google_integration_set_updated_at BEFORE UPDATE ON google_integration
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE google_integration ENABLE ROW LEVEL SECURITY;
CREATE POLICY google_integration_tenant_isolation ON google_integration
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON google_integration FROM guestit_app;

CREATE INDEX reservation_google_link_idx ON reservation (location_id, business_date)
  WHERE source = 'google';

-- migrate:down
DROP INDEX IF EXISTS reservation_google_link_idx;
DROP TABLE IF EXISTS google_integration;

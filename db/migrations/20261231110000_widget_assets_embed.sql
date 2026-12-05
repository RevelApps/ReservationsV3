-- FEAT-021 part (b): the booking widget's images and the sites that may embed
-- it (handover-003; register DR-146, DR-158).
--
-- widget_asset: an image a restaurant uploaded for its widget (logo, top photo,
-- package photo). Like a reservation attachment (block B30) it lands in the
-- private quarantine area and is scanned by the worker; only a `clean` image
-- that the location's published design uses is ever delivered publicly
-- (DR-146: the one exception to ADR 0018). The same bytes are stored once per
-- location (sha256). Rows are never deleted by the application.
--
-- widget_embed: the allowed-domain list of a location (DR-146, replacing
-- DR-108 a for listed domains): only pages on these hosts may frame the
-- booking widget (Content-Security-Policy frame-ancestors on /embed/<slug>).
-- Not part of the draft: a change applies at once.
-- Reversible: down drops both tables.

-- migrate:up
CREATE TABLE widget_asset (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  content_type text NOT NULL,
  size_bytes integer NOT NULL,
  sha256 text NOT NULL,
  storage_key text NOT NULL,
  scan_status text NOT NULL DEFAULT 'quarantined',
  scan_detail text,
  scanned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  CONSTRAINT widget_asset_pkey PRIMARY KEY (id),
  CONSTRAINT widget_asset_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT widget_asset_created_by_fkey FOREIGN KEY (created_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT widget_asset_location_sha_key UNIQUE (location_id, sha256),
  CONSTRAINT widget_asset_type_check CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT widget_asset_size_check CHECK (size_bytes > 0),
  CONSTRAINT widget_asset_scan_check CHECK (scan_status IN ('quarantined', 'clean', 'infected', 'failed'))
);
COMMENT ON TABLE widget_asset IS
  'FEAT-021: images of the booking widget design, scanned before use (DR-146, DR-158). Scope: organisation_id, location_id.';
CREATE INDEX widget_asset_organisation_idx ON widget_asset (organisation_id);
CREATE INDEX widget_asset_created_by_idx ON widget_asset (created_by) WHERE created_by IS NOT NULL;
ALTER TABLE widget_asset ENABLE ROW LEVEL SECURITY;
CREATE POLICY widget_asset_tenant_isolation ON widget_asset
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON widget_asset FROM guestit_app;

CREATE TABLE widget_embed (
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  domains text[] NOT NULL DEFAULT '{}',
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT widget_embed_pkey PRIMARY KEY (location_id),
  CONSTRAINT widget_embed_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT widget_embed_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT widget_embed_domains_check CHECK (cardinality(domains) <= 20),
  CONSTRAINT widget_embed_version_check CHECK (version >= 1)
);
COMMENT ON TABLE widget_embed IS
  'FEAT-021: the hosts that may embed the booking widget of a location (DR-146, DR-158). Scope: organisation_id, location_id.';
CREATE INDEX widget_embed_organisation_idx ON widget_embed (organisation_id);
CREATE INDEX widget_embed_updated_by_idx ON widget_embed (updated_by) WHERE updated_by IS NOT NULL;
ALTER TABLE widget_embed ENABLE ROW LEVEL SECURITY;
CREATE POLICY widget_embed_tenant_isolation ON widget_embed
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON widget_embed FROM guestit_app;

-- migrate:down
DROP TABLE widget_embed;
DROP TABLE widget_asset;

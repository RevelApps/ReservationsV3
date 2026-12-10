-- FEAT-024 P9 (prototype v48 `SCR.menus`; register DR-161 ab): the restaurant's
-- menu cards as PDF files, shown as buttons on the booking page.
--
-- location_menu: one card — a title, an optional line, its place in the list,
-- published or hidden, and at most one PDF. Like a widget image (FEAT-021,
-- DR-158) the file lands in the private quarantine area and is scanned by the
-- worker (`menu.scan`); guests only ever get a `clean` file of a published,
-- not removed card. Removing a card sets removed_at (the row and its file
-- stay; nothing is deleted by the application).
--
-- location_menu_view: how often guests opened a card's file, per calendar
-- month of the location (the prototype's "viewed this month").
--
-- Reversible: down drops both tables.

-- migrate:up
CREATE TABLE location_menu (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  name text NOT NULL,
  description text,
  position integer NOT NULL DEFAULT 0,
  published boolean NOT NULL DEFAULT false,
  file_name text,
  content_type text,
  size_bytes integer,
  sha256 text,
  storage_key text,
  scan_status text,
  scan_detail text,
  scanned_at timestamptz,
  file_uploaded_at timestamptz,
  removed_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT location_menu_pkey PRIMARY KEY (id),
  CONSTRAINT location_menu_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT location_menu_created_by_fkey FOREIGN KEY (created_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT location_menu_name_check CHECK (char_length(name) BETWEEN 1 AND 80),
  CONSTRAINT location_menu_description_check CHECK (description IS NULL OR char_length(description) <= 200),
  CONSTRAINT location_menu_file_name_check CHECK (file_name IS NULL OR char_length(file_name) BETWEEN 1 AND 200),
  CONSTRAINT location_menu_type_check CHECK (content_type IS NULL OR content_type = 'application/pdf'),
  CONSTRAINT location_menu_size_check CHECK (size_bytes IS NULL OR size_bytes > 0),
  CONSTRAINT location_menu_scan_check CHECK (scan_status IS NULL OR scan_status IN ('quarantined', 'clean', 'infected', 'failed')),
  CONSTRAINT location_menu_file_check CHECK (
    (storage_key IS NULL AND scan_status IS NULL AND file_name IS NULL)
    OR (storage_key IS NOT NULL AND scan_status IS NOT NULL AND file_name IS NOT NULL AND size_bytes IS NOT NULL)
  ),
  -- Published only with a clean file (the prototype: never publish without a valid file).
  CONSTRAINT location_menu_published_check CHECK (NOT published OR scan_status = 'clean'),
  CONSTRAINT location_menu_version_check CHECK (version >= 1)
);
COMMENT ON TABLE location_menu IS
  'FEAT-024 P9: menu cards (PDF) of a location, scanned before guests see them (DR-161 ab). Scope: organisation_id, location_id.';
CREATE INDEX location_menu_location_idx ON location_menu (location_id, position) WHERE removed_at IS NULL;
CREATE INDEX location_menu_organisation_idx ON location_menu (organisation_id);
CREATE INDEX location_menu_created_by_idx ON location_menu (created_by) WHERE created_by IS NOT NULL;
ALTER TABLE location_menu ENABLE ROW LEVEL SECURITY;
CREATE POLICY location_menu_tenant_isolation ON location_menu
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON location_menu FROM guestit_app;

CREATE TABLE location_menu_view (
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  menu_id uuid NOT NULL,
  month date NOT NULL,
  views integer NOT NULL DEFAULT 0,
  CONSTRAINT location_menu_view_pkey PRIMARY KEY (menu_id, month),
  CONSTRAINT location_menu_view_menu_fkey FOREIGN KEY (menu_id) REFERENCES location_menu (id) ON DELETE RESTRICT,
  CONSTRAINT location_menu_view_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT location_menu_view_month_check CHECK (extract(day FROM month) = 1),
  CONSTRAINT location_menu_view_views_check CHECK (views >= 0)
);
COMMENT ON TABLE location_menu_view IS
  'FEAT-024 P9: guest opens of a menu card per month of the location (DR-161 ab). Scope: organisation_id, location_id.';
CREATE INDEX location_menu_view_organisation_idx ON location_menu_view (organisation_id);
CREATE INDEX location_menu_view_location_idx ON location_menu_view (location_id);
ALTER TABLE location_menu_view ENABLE ROW LEVEL SECURITY;
CREATE POLICY location_menu_view_tenant_isolation ON location_menu_view
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
REVOKE DELETE ON location_menu_view FROM guestit_app;

-- migrate:down
DROP TABLE location_menu_view;
DROP TABLE location_menu;

-- FEAT-021 part (a): the booking widget's design per location, as a draft and
-- a published version (handover-003; register DR-146, DR-157).
--
-- widget_design holds at most two rows per location: status 'draft', which the
-- widget editor saves automatically, and status 'published', which guests see.
-- Publish copies the draft to the published row; Restore copies the published
-- row back to the draft. A location without a published row shows the default
-- design derived from its widget look settings (location_widget_settings with
-- the organisation's defaults), so nothing changes for guests until the first
-- Publish. `design` is the WidgetDesign document of packages/contracts
-- (validated by the API); images follow in part (b). `version` guards the
-- draft against two editors (409 STALE_VERSION).
-- Reversible: down drops the table.

-- migrate:up
CREATE TABLE widget_design (
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  status text NOT NULL,
  design jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  published_at timestamptz,
  published_by uuid,
  CONSTRAINT widget_design_pkey PRIMARY KEY (location_id, status),
  CONSTRAINT widget_design_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT widget_design_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT widget_design_published_by_fkey FOREIGN KEY (published_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT widget_design_status_check CHECK (status IN ('draft', 'published')),
  CONSTRAINT widget_design_object_check CHECK (jsonb_typeof(design) = 'object'),
  CONSTRAINT widget_design_version_check CHECK (version >= 1),
  CONSTRAINT widget_design_published_check CHECK (status <> 'published' OR published_at IS NOT NULL)
);
COMMENT ON TABLE widget_design IS
  'FEAT-021: the booking widget design of a location — one draft and one published row (DR-146, DR-157). Scope: organisation_id, location_id.';
CREATE INDEX widget_design_organisation_idx ON widget_design (organisation_id);
CREATE INDEX widget_design_updated_by_idx ON widget_design (updated_by) WHERE updated_by IS NOT NULL;
CREATE INDEX widget_design_published_by_idx ON widget_design (published_by) WHERE published_by IS NOT NULL;
ALTER TABLE widget_design ENABLE ROW LEVEL SECURITY;
CREATE POLICY widget_design_tenant_isolation ON widget_design
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));
-- Rows are only replaced, never deleted by the application.
REVOKE DELETE ON widget_design FROM guestit_app;

-- migrate:down
DROP TABLE widget_design;

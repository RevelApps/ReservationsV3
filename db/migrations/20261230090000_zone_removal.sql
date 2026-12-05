-- FEAT-013: removing a zone with relocation, and its undo (handover-003;
-- register DR-137, DR-140, DR-153).
--
-- zone_removal keeps what one removal changed, so it can be undone within the
-- undo period: the zone, its tables and combinations that the removal
-- archived, and per relocated reservation its seat and zone before and after
-- (snapshot). Removal archives, it never deletes (DR-56, DR-57): reservations
-- keep pointing at the archived zone in history and reports.
-- Reversible: down drops the table (the removals stay done; only their undo
-- record goes).

-- migrate:up
CREATE TABLE zone_removal (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  zone_id uuid NOT NULL,
  snapshot jsonb NOT NULL,
  removed_by uuid,
  removed_at timestamptz NOT NULL,
  undo_until timestamptz NOT NULL,
  undone_at timestamptz,
  undone_by uuid,
  CONSTRAINT zone_removal_pkey PRIMARY KEY (id),
  CONSTRAINT zone_removal_location_id_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT zone_removal_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES zone (id) ON DELETE RESTRICT,
  CONSTRAINT zone_removal_removed_by_fkey FOREIGN KEY (removed_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT zone_removal_undone_by_fkey FOREIGN KEY (undone_by) REFERENCES user_ (id) ON DELETE RESTRICT,
  CONSTRAINT zone_removal_snapshot_check CHECK (jsonb_typeof(snapshot) = 'object'),
  CONSTRAINT zone_removal_window_check CHECK (undo_until > removed_at)
);
COMMENT ON TABLE zone_removal IS
  'FEAT-013: one zone removal — what it archived and relocated — kept for its undo (DR-140). Scope: organisation_id, location_id.';
CREATE INDEX zone_removal_location_idx ON zone_removal (location_id, removed_at DESC);
CREATE INDEX zone_removal_zone_id_idx ON zone_removal (zone_id);
ALTER TABLE zone_removal ENABLE ROW LEVEL SECURITY;
CREATE POLICY zone_removal_tenant_isolation ON zone_removal
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

-- migrate:down
DROP TABLE zone_removal;

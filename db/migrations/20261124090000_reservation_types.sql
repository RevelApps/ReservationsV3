-- migrate:up
-- Block B29 — reservation types and colours (RES-015; FEAT-003; decision B13;
-- register DR-78).
--
-- Expand only; nothing is dropped or rewritten, and no row is backfilled
-- (FEAT-003 P8: historic occasions are not mapped to types).
--   reservation_type — a location's own list (FEAT-003 O2: per location):
--     name, a colour only the team sees, an on/off switch and an order. A type
--     that was never used may be deleted; a used one is switched off
--     (DR-78 c), which the foreign key below enforces as well.
--   reservation.reservation_type_id — the column exists since block B13
--     (always null until now); it gains its foreign key to the location's
--     types. Added NOT VALID and validated in a second step, so the check of
--     existing rows (all null) does not hold the strong lock.
--   location_widget_settings.reservation_types_enabled — "Select reservation
--     type" in the booking widget (FEAT-003 C1, P2); off by default, so every
--     existing booking page stays as it is (C7).
--
-- Backward compatibility: the previous application version never writes a
-- type (it refuses every value) and never reads the new column or table.
-- Locking: a short ACCESS EXCLUSIVE lock on reservation for the NOT VALID
-- constraint; VALIDATE takes SHARE UPDATE EXCLUSIVE and does not block writes.
-- Deployment order: migration first, then the application.

CREATE TABLE reservation_type (
  id uuid NOT NULL DEFAULT app_uuid_v7(),
  organisation_id uuid NOT NULL,
  location_id uuid NOT NULL,
  name text NOT NULL,
  colour text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  position integer NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reservation_type_pkey PRIMARY KEY (id),
  CONSTRAINT reservation_type_location_id_id_key UNIQUE (location_id, id),
  CONSTRAINT reservation_type_location_fkey FOREIGN KEY (location_id) REFERENCES location (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_type_organisation_fkey FOREIGN KEY (organisation_id) REFERENCES organisation (id) ON DELETE RESTRICT,
  CONSTRAINT reservation_type_name_check CHECK (length(name) BETWEEN 1 AND 60),
  CONSTRAINT reservation_type_colour_check CHECK (colour ~ '^#[0-9A-F]{6}$'),
  CONSTRAINT reservation_type_position_check CHECK (position >= 0),
  CONSTRAINT reservation_type_version_check CHECK (version >= 1)
);
COMMENT ON TABLE reservation_type IS 'A location''s reservation types (RES-015; FEAT-003; block B29): what the guest comes for, one per reservation. The colour is for the team only and never reaches a guest (C6). Deleted only while no reservation uses it; otherwise switched off (DR-78 c). Scope: organisation_id + location_id.';
COMMENT ON COLUMN reservation_type.colour IS 'Upper-case #RRGGBB; shown to staff only, never in a public payload or a guest message (decision B13).';
CREATE UNIQUE INDEX reservation_type_name_key ON reservation_type (location_id, lower(name));
CREATE TRIGGER reservation_type_set_updated_at BEFORE UPDATE ON reservation_type
  FOR EACH ROW EXECUTE FUNCTION app_set_updated_at();
ALTER TABLE reservation_type ENABLE ROW LEVEL SECURITY;
CREATE POLICY reservation_type_tenant_isolation ON reservation_type
  USING (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()))
  WITH CHECK (organisation_id = app_current_organisation_id()
         AND (app_current_location_id() IS NULL OR location_id = app_current_location_id()));

ALTER TABLE reservation
  ADD CONSTRAINT reservation_type_fkey FOREIGN KEY (location_id, reservation_type_id)
    REFERENCES reservation_type (location_id, id) ON DELETE RESTRICT NOT VALID;
ALTER TABLE reservation VALIDATE CONSTRAINT reservation_type_fkey;
COMMENT ON COLUMN reservation.reservation_type_id IS 'The reservation type (decision B13; block B29): one of the location''s types, or null (no type). Never changes capacity, duration or the table (FEAT-003 P9).';
CREATE INDEX reservation_type_idx ON reservation (reservation_type_id) WHERE reservation_type_id IS NOT NULL;

ALTER TABLE location_widget_settings ADD COLUMN reservation_types_enabled boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN location_widget_settings.reservation_types_enabled IS 'Select reservation type in the booking widget (FEAT-003 C1, P2): when on and the location has an active type, the guest must choose one. Off by default.';

-- migrate:down
ALTER TABLE location_widget_settings DROP COLUMN IF EXISTS reservation_types_enabled;
DROP INDEX IF EXISTS reservation_type_idx;
ALTER TABLE reservation DROP CONSTRAINT IF EXISTS reservation_type_fkey;
-- The types go with their table: the column (block B13) returns to its state before this block, always null.
UPDATE reservation SET reservation_type_id = NULL WHERE reservation_type_id IS NOT NULL;
COMMENT ON COLUMN reservation.reservation_type_id IS 'The reservation type (decision B13); its table and foreign key arrive in block B29.';
DROP TABLE IF EXISTS reservation_type;
